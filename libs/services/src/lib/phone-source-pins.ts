import type {
    VodSourcePin,
    XtreamBackupSourcePin,
    XtreamPlaylistBackupEntry,
} from '@iptvnator/shared/interfaces';
import { createBrowserUserDataStorage } from './user-data-storage';
import { hiddenPhoneCategories } from './xtream-phone-categories';

/**
 * The copy of a film he prefers (« Épingler »), kept in the phone app itself
 * (the mobile app, 4.34), as his categories are (`xtream-phone-categories.ts`):
 * what his backup says of them comes here, nothing goes to Firebase.
 *
 * One key of the page, by the account the pin points at, then by the film's
 * key. An account is there once its pins were said, even none: a backup file
 * made here then says them too; else it says nothing of them.
 */
export const PHONE_SOURCE_PINS_KEY = 'vod-source-pins';

/** The PC's calls to the pins of its database (`VodSourcePinService`). */
export type SourcePinCalls = Pick<
    NonNullable<Window['electron']>,
    | 'dbGetVodSourcePin'
    | 'dbListVodSourcePins'
    | 'dbSetVodSourcePin'
    | 'dbReplaceVodSourcePins'
    | 'dbClearVodSourcePin'
>;

type PinsStorage = Pick<Storage, 'getItem' | 'setItem'>;
type AccountPins = Record<
    string,
    Pick<VodSourcePin, 'contentId' | 'updatedAt'>
>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && !Array.isArray(value);

/** Damaged: nothing left to save in it, read as nothing pinned. */
function readAll(storage: PinsStorage): Record<string, AccountPins> {
    const all: Record<string, AccountPins> = {};
    let raw: unknown;
    try {
        raw = JSON.parse(storage.getItem(PHONE_SOURCE_PINS_KEY) ?? 'null');
    } catch {
        return all;
    }
    if (!isRecord(raw)) return all;
    for (const playlistId of Object.keys(raw)) {
        const kept = raw[playlistId];
        if (!isRecord(kept)) continue;
        const pins: AccountPins = {};
        for (const matchKey of Object.keys(kept)) {
            const pin = kept[matchKey];
            if (!isRecord(pin) || !Number.isInteger(pin['contentId'])) continue;
            pins[matchKey] = {
                contentId: pin['contentId'] as number,
                ...(typeof pin['updatedAt'] === 'string'
                    ? { updatedAt: pin['updatedAt'] }
                    : {}),
            };
        }
        all[playlistId] = pins;
    }
    return all;
}

const writeAll = (
    storage: PinsStorage,
    all: Record<string, AccountPins>
): void => storage.setItem(PHONE_SOURCE_PINS_KEY, JSON.stringify(all));

function without(
    all: Record<string, AccountPins>,
    matchKeys: readonly string[]
): void {
    for (const pins of Object.values(all))
        for (const matchKey of matchKeys) delete pins[matchKey];
}

/** The keys come most trusted first. */
export function phoneSourcePin(
    storage: PinsStorage,
    matchKeys: readonly string[]
): VodSourcePin | null {
    const all = readAll(storage);
    for (const matchKey of matchKeys)
        for (const playlistId of Object.keys(all)) {
            const pin = all[playlistId][matchKey];
            if (pin)
                return { matchKey, playlistId, portalType: 'xtream', ...pin };
        }
    return null;
}

/** An account's, for a backup; `null`: never said on this phone. */
export function phoneSourcePinsOf(
    storage: PinsStorage,
    playlistId: string
): XtreamBackupSourcePin[] | null {
    const pins = readAll(storage)[playlistId];
    return pins
        ? Object.keys(pins).map((matchKey) => ({ matchKey, ...pins[matchKey] }))
        : null;
}

/** Under each of `matchKeys`, the film's; `retired` name it no more. */
export function keepPhoneSourcePin(
    storage: PinsStorage,
    { playlistId, contentId }: VodSourcePin,
    matchKeys: readonly string[],
    retired: readonly string[]
): void {
    const all = readAll(storage);
    without(all, [...matchKeys, ...retired]);
    const pins = (all[playlistId] ??= {});
    const updatedAt = new Date().toISOString();
    for (const matchKey of matchKeys) pins[matchKey] = { contentId, updatedAt };
    writeAll(storage, all);
}

export function clearPhoneSourcePins(
    storage: PinsStorage,
    matchKeys: readonly string[]
): void {
    const all = readAll(storage);
    without(all, matchKeys);
    writeAll(storage, all);
}

/** What he chose on this phone, for a backup: only what was said here. */
export function phoneChoices(
    storage: PinsStorage,
    playlistId: string
): Partial<XtreamPlaylistBackupEntry['userState']> {
    const hiddenCategories = hiddenPhoneCategories(storage, playlistId);
    const sourcePins = phoneSourcePinsOf(storage, playlistId);
    return {
        ...(hiddenCategories ? { hiddenCategories } : {}),
        ...(sourcePins ? { sourcePins } : {}),
    };
}

/**
 * What a backup says of an account's, in place of what was kept; absent (an
 * older backup), it has no opinion of them.
 */
export function restorePhoneSourcePins(
    storage: PinsStorage,
    playlistId: string,
    pins: readonly XtreamBackupSourcePin[] | undefined
): void {
    if (!pins) return;
    const all = readAll(storage);
    without(
        all,
        pins.map(({ matchKey }) => matchKey)
    );
    all[playlistId] = {};
    for (const { matchKey, contentId, updatedAt } of pins)
        all[playlistId][matchKey] = {
            contentId,
            ...(updatedAt ? { updatedAt } : {}),
        };
    writeAll(storage, all);
}

/** An account that leaves takes its pins with it; never throws. */
export function forgetPhoneSourcePins(
    storage: PinsStorage,
    playlistId: string
): void {
    try {
        const { [playlistId]: gone, ...others } = readAll(storage);
        if (gone) writeAll(storage, others);
    } catch {
        // A few bytes stay, under an account nobody reads.
    }
}

/** The PC's calls, answered by this page. */
export function phoneSourcePinCalls(): SourcePinCalls {
    const storage = createBrowserUserDataStorage();
    const done = { success: true };
    return {
        dbGetVodSourcePin: async (matchKeys) =>
            phoneSourcePin(storage, matchKeys),
        dbListVodSourcePins: async (playlistId) =>
            (phoneSourcePinsOf(storage, playlistId) ?? []).map((pin) => ({
                ...pin,
                playlistId,
                portalType: 'xtream',
            })),
        dbSetVodSourcePin: async (pin, retireKeys = [], aliasKeys = []) => {
            const keys = [pin.matchKey, ...aliasKeys];
            keepPhoneSourcePin(storage, pin, keys, retireKeys);
            return done;
        },
        dbReplaceVodSourcePins: async (playlistId, pins) => {
            restorePhoneSourcePins(storage, playlistId, pins);
            return done;
        },
        dbClearVodSourcePin: async (matchKeys) => {
            clearPhoneSourcePins(storage, matchKeys);
            return done;
        },
    };
}
