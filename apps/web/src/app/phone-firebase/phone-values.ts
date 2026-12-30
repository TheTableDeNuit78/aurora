/**
 * What a gesture of the phone writes in Hugo's backup (the mobile app, 5.1):
 * the same columns as the PC's own rows (`backup-items.ts`,
 * `@iptvnator/shared/database`), with SQLite's raw values, so a PC takes them
 * as it takes another PC's, with nothing to translate. Read from the phone's
 * lists when it leaves: the newest value always does.
 */
import {
    XTREAM_USER_DATA_KEYS,
    type UserDataStorage,
} from '@iptvnator/services';
import { hiddenPhoneCategories } from '@iptvnator/services/xtream-phone-categories';
import type { Tree } from '@iptvnator/shared/firebase-backup';
import { pcDate, timeOf } from './phone-dates';
import type { PhoneGesture } from './phone-gestures';

/**
 * `null`: it is no longer in the phone's list. `'waits'`: a favourite whose
 * name the phone does not know yet, and a PC takes none without it.
 */
export type PhoneValue = Tree | null | 'waits';

type ListName = keyof typeof XTREAM_USER_DATA_KEYS;

const isRecord = (value: unknown): value is Tree =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const TEXTS = [
    'title',
    'original_title',
    'poster_url',
    'backdrop_url',
] as const;
const NUMBERS = ['tmdb_id', 'release_year'] as const;
/** A PC keeps no picture with a title watched. */
const PICTURES: readonly string[] = ['poster_url', 'backdrop_url'];

/** What is known of the title, by the PC's names; what is not is left out. */
function titleColumns(saved: Tree, pictures: boolean): Tree {
    const columns: Record<string, unknown> = {};
    for (const name of TEXTS) {
        const text = saved[name];
        if (typeof text !== 'string' || text === '') continue;
        if (pictures || !PICTURES.includes(name)) columns[name] = text;
    }
    for (const name of NUMBERS) {
        const number = Number(saved[name]);
        if (Number.isSafeInteger(number) && number > 0) columns[name] = number;
    }
    return columns;
}

/** Whole numbers, as in the PC's base; the others are left out. */
function wholeColumns(from: Tree, names: Readonly<Record<string, string>>) {
    const columns: Record<string, number> = {};
    for (const column of Object.keys(names)) {
        const value = from[names[column]];
        if (typeof value === 'number' && Number.isFinite(value))
            columns[column] = Math.floor(value);
    }
    return columns;
}

/** The lists as they are now, each read once: one reader for one batch. */
export function phoneValues(
    storage: Pick<UserDataStorage, 'getItem'>
): (gesture: PhoneGesture) => PhoneValue {
    const maps = new Map<ListName, Tree>();
    const ofAccount = (name: ListName, playlistId: string): unknown => {
        let map = maps.get(name);
        if (map === undefined) {
            map = readMap(storage, XTREAM_USER_DATA_KEYS[name]);
            maps.set(name, map);
        }
        return map[playlistId];
    };
    const listOf = (name: ListName, playlistId: string): readonly unknown[] => {
        const list = ofAccount(name, playlistId);
        return Array.isArray(list) ? list : [];
    };

    /** An older build's key is the bare number. */
    const names = ({ type, id }: PhoneGesture, key: unknown): boolean =>
        String(key) === `${type}:${id}` || String(key) === id;

    const savedTitle = ({ playlistId, type, id }: PhoneGesture): Tree => {
        const kept = ofAccount('collectionItems', playlistId);
        if (!isRecord(kept)) return {};
        const own = kept[`${type}:${id}`];
        if (isRecord(own)) return own;
        for (const saved of Object.values(kept))
            if (
                isRecord(saved) &&
                saved['type'] === type &&
                String(saved['xtream_id']) === id
            )
                return saved;
        return {};
    };

    return (gesture) => {
        const { kind, playlistId, type, id, changedAt } = gesture;
        if (kind === 'category') {
            const hidden = hiddenPhoneCategories(storage, playlistId) ?? [];
            const isHidden = hidden.some(
                (one) =>
                    one.categoryType === type && String(one.xtreamId) === id
            );
            return { type, xtream_id: Number(id), hidden: isHidden ? 1 : 0 };
        }
        if (kind === 'favorite') {
            const keys = listOf('favorites', playlistId);
            if (!keys.some((key) => names(gesture, key))) return null;
            const saved = savedTitle(gesture);
            const columns = titleColumns(saved, true);
            if (columns['title'] === undefined) return 'waits';
            const conflict =
                saved['catalog_missing_reason'] === 'identity_conflict';
            return {
                type,
                xtream_id: Number(id),
                ...columns,
                identity_conflict: conflict ? 1 : 0,
                added_at: pcDate(changedAt),
                position: 0,
                ...wholeColumns(saved, { position: 'position' }),
            };
        }
        if (kind === 'recent') {
            const watched = listOf('recentItems', playlistId).find(
                (item) => isRecord(item) && names(gesture, item['id'])
            );
            if (!isRecord(watched)) return null;
            const own = watched['collectionItem'];
            return {
                type,
                xtream_id: Number(id),
                ...titleColumns(
                    isRecord(own) ? own : savedTitle(gesture),
                    false
                ),
                viewed_at: pcDate(timeOf(watched['viewedAt']) ?? changedAt),
            };
        }
        const place = listOf('playbackPositions', playlistId).find(
            (item) =>
                isRecord(item) &&
                item['contentType'] === type &&
                String(item['contentXtreamId']) === id
        );
        if (!isRecord(place)) return null;
        return {
            content_type: type,
            content_xtream_id: Number(id),
            ...wholeColumns(place, {
                series_xtream_id: 'seriesXtreamId',
                season_number: 'seasonNumber',
                episode_number: 'episodeNumber',
                position_seconds: 'positionSeconds',
                duration_seconds: 'durationSeconds',
            }),
            updated_at: pcDate(timeOf(place['updatedAt']) ?? changedAt),
        };
    };
}

/** Damaged, it holds nothing: what was noted of it goes, as from the PC. */
function readMap(storage: Pick<UserDataStorage, 'getItem'>, key: string): Tree {
    try {
        const map: unknown = JSON.parse(storage.getItem(key) ?? 'null');
        return isRecord(map) ? map : {};
    } catch {
        return {};
    }
}
