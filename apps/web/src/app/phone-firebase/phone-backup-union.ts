/**
 * One Xtream account of the phone and the same one read in Firebase, made
 * one (the mobile app, 4.2). The app's import REPLACES an account's
 * favourites, history and resumes with its file's
 * (`pwa-xtream-backup-storage.ts`, `restore`): the file handed to it must
 * already hold both sides, or a favourite added on the phone is lost.
 *
 * Title by title, the latest wins. A title taken off on the PC goes away here
 * only when the phone's own is older; without a date, the phone's stays. A
 * title the phone took off since the last reading stays off: Firebase still
 * says of it exactly what it said then (`seen`), and the phone writes
 * nothing there yet.
 */
import type {
    BackupChild,
    BackupChildKind,
} from '@iptvnator/shared/firebase-backup/phone';
import type {
    PlaybackPositionData,
    XtreamBackupContentType,
    XtreamBackupFavoriteItem,
    XtreamBackupHiddenCategory,
    XtreamBackupRecentlyViewedItem,
    XtreamBackupUserState,
} from '@iptvnator/shared/interfaces';
import { toXtreamBackupFavorite } from '@iptvnator/services/playlist-backup';

/** What the last reading said of each place: its key, its `at`. */
export type SeenPlaces = Readonly<Record<string, number>>;

export const seenKey = (
    place: Pick<BackupChild, 'kind' | 'type' | 'id'>
): string => `${place.kind}/${place.type}/${place.id}`;

export function seenPlaces(children: readonly BackupChild[]): SeenPlaces {
    const seen: Record<string, number> = {};
    for (const child of children) seen[seenKey(child)] = child.at;
    return seen;
}

/**
 * A date in ms. SQLite's « 2026-12-23 05:43:00 » is UTC, and says it nowhere;
 * a number is in seconds or in milliseconds.
 */
export function timeOf(value: unknown): number | null {
    if (typeof value === 'number' && value > 0)
        return value < 1e11 ? value * 1000 : value;
    if (typeof value !== 'string' || value === '') return null;
    const sqlite = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d+)?$/.test(value);
    const time = Date.parse(sqlite ? `${value.replace(' ', 'T')}Z` : value);
    return Number.isNaN(time) ? null : time;
}

const iso = (value: unknown): string | undefined => {
    const time = timeOf(value);
    return time === null ? undefined : new Date(time).toISOString();
};

/** One list of both sides. `read` gives null for a value it cannot take. */
function united<T>(
    kind: BackupChildKind,
    local: readonly T[],
    children: readonly BackupChild[],
    seen: SeenPlaces,
    keyOf: (item: T) => string,
    dateOf: (item: T) => string | undefined,
    read: (child: BackupChild) => T | null
): T[] {
    const byKey = new Map(local.map((item) => [keyOf(item), item]));
    let taken = false;
    for (const child of children) {
        if (child.kind !== kind) continue;
        const key = `${child.type}/${child.id}`;
        const mine = byKey.get(key);
        const mineAt = mine === undefined ? null : timeOf(dateOf(mine));
        if (child.value === null) {
            if (mineAt !== null && mineAt <= child.at) byKey.delete(key);
            continue;
        }
        if (mine === undefined && seen[seenKey(child)] === child.at) continue;
        const theirs = read(child);
        if (theirs === null) continue;
        const theirsAt = timeOf(dateOf(theirs)) ?? child.at;
        if (mine === undefined || (mineAt !== null && theirsAt > mineAt)) {
            byKey.set(key, theirs);
            taken = true;
        }
    }
    const all = [...byKey.values()];
    // What was taken goes to its own place in time; else, nothing moves.
    return taken ? newestFirst(all, dateOf) : all;
}

export function newestFirst<T>(
    items: readonly T[],
    dateOf: (item: T) => unknown
): T[] {
    return [...items].sort(
        (a, b) => (timeOf(dateOf(b)) ?? 0) - (timeOf(dateOf(a)) ?? 0)
    );
}

const TITLES: readonly string[] = ['live', 'movie', 'series'];
const RESUMES: readonly string[] = ['vod', 'episode'];
const CATEGORIES: readonly string[] = ['live', 'movies', 'series'];

function idOf(child: BackupChild, types: readonly string[]): number | null {
    const id = Number(child.id);
    return types.includes(child.type) && Number.isSafeInteger(id) && id > 0
        ? id
        : null;
}

export function unitedUserState(
    local: XtreamBackupUserState | undefined,
    children: readonly BackupChild[],
    seen: SeenPlaces
): XtreamBackupUserState {
    const titleKey = (item: {
        contentType: XtreamBackupContentType;
        xtreamId: number;
    }) => `${item.contentType}/${item.xtreamId}`;
    return {
        ...local,
        favorites: united<XtreamBackupFavoriteItem>(
            'favorite',
            local?.favorites ?? [],
            children,
            seen,
            titleKey,
            (item) => item.addedAt,
            (child) => {
                const id = idOf(child, TITLES);
                if (id === null) return null;
                const addedAt = iso(child.value?.['added_at']);
                return {
                    // The PC's own export of a favourite row.
                    ...toXtreamBackupFavorite({
                        ...child.value,
                        type: child.type,
                        xtream_id: id,
                        ...(child.value?.['identity_conflict']
                            ? { catalog_missing_reason: 'identity_conflict' }
                            : {}),
                    } as Parameters<typeof toXtreamBackupFavorite>[0]),
                    ...(addedAt === undefined ? {} : { addedAt }),
                };
            }
        ),
        recentlyViewed: united<XtreamBackupRecentlyViewedItem>(
            'recent',
            local?.recentlyViewed ?? [],
            children,
            seen,
            titleKey,
            (item) => item.viewedAt,
            (child) => {
                const id = idOf(child, TITLES);
                const viewedAt = iso(child.value?.['viewed_at']);
                if (id === null || viewedAt === undefined) return null;
                const contentType = child.type as XtreamBackupContentType;
                return {
                    contentType,
                    xtreamId: id,
                    viewedAt,
                    collectionItem: {
                        ...child.value,
                        id,
                        type: contentType,
                        xtream_id: id,
                    },
                };
            }
        ),
        playbackPositions: unitedPositions(
            local?.playbackPositions,
            children,
            seen
        ),
        hiddenCategories: unitedCategories(
            local?.hiddenCategories ?? [],
            children,
            seen
        ),
    };
}

export function unitedPositions(
    local: readonly PlaybackPositionData[] | undefined,
    children: readonly BackupChild[],
    seen: SeenPlaces
): PlaybackPositionData[] {
    return united<PlaybackPositionData>(
        'position',
        local ?? [],
        children,
        seen,
        (item) => `${item.contentType}/${item.contentXtreamId}`,
        (item) => item.updatedAt,
        readPosition
    );
}

function readPosition(child: BackupChild): PlaybackPositionData | null {
    const id = idOf(child, RESUMES);
    const value = child.value ?? {};
    const seconds = value['position_seconds'];
    if (id === null || typeof seconds !== 'number') return null;
    const number = (name: string, field: keyof PlaybackPositionData) =>
        typeof value[name] === 'number' ? { [field]: value[name] } : {};
    return {
        contentXtreamId: id,
        contentType: child.type as PlaybackPositionData['contentType'],
        positionSeconds: seconds,
        ...number('duration_seconds', 'durationSeconds'),
        ...number('series_xtream_id', 'seriesXtreamId'),
        ...number('season_number', 'seasonNumber'),
        ...number('episode_number', 'episodeNumber'),
        updatedAt: iso(value['updated_at']) ?? new Date(child.at).toISOString(),
    };
}

/**
 * No date on the phone's side: what a PC says anew of a category wins; what
 * it said already (`seen`) never undoes a choice made here since (4.5).
 */
function unitedCategories(
    local: readonly XtreamBackupHiddenCategory[],
    children: readonly BackupChild[],
    seen: SeenPlaces
): XtreamBackupHiddenCategory[] {
    const hidden = new Map(
        local.map((item) => [`${item.categoryType}/${item.xtreamId}`, item])
    );
    for (const child of children) {
        const xtreamId = Number(child.id);
        if (
            child.kind !== 'category' ||
            !CATEGORIES.includes(child.type) ||
            !Number.isSafeInteger(xtreamId) ||
            seen[seenKey(child)] === child.at
        )
            continue;
        const key = `${child.type}/${xtreamId}`;
        if (child.value?.['hidden'] === 1 || child.value?.['hidden'] === true)
            hidden.set(key, {
                categoryType:
                    child.type as XtreamBackupHiddenCategory['categoryType'],
                xtreamId,
            });
        else hidden.delete(key);
    }
    return [...hidden.values()];
}
