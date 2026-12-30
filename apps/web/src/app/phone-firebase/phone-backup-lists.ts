/**
 * The lists of an M3U or Stalker account — favourites, channels watched,
 * groups hidden — on the phone and in Firebase, made one (the mobile app,
 * 4.2). They have no date and no trace of what was taken off: each is
 * compared with what the last reading said of it (`seen`), so an item taken
 * off on one side stays off, and one added on either side stays on. At the
 * first reading, both sides are kept whole.
 */
import { textHash } from '@iptvnator/services/playlist-backup';
import type { SeenPlaces } from './phone-backup-union';
import { timeOf } from './phone-dates';

export type PhoneListName = 'favorites' | 'recently_viewed' | 'hidden_groups';

/** An item may be a channel's address, with a password in it: hashed. */
export const listSeenKey = (name: PhoneListName, key: string): string =>
    `list/${name}/${textHash(key)}`;

/** `remote` undefined: Firebase says nothing of this list, the phone's stays. */
export function unitedList<T>(
    name: PhoneListName,
    local: readonly T[],
    remote: readonly T[] | undefined,
    seen: SeenPlaces,
    keyOf: (item: T) => string
): T[] {
    if (remote === undefined) return [...local];
    const theirs = new Set(remote.map(keyOf));
    const wasThere = (key: string): boolean => listSeenKey(name, key) in seen;
    const kept = local.filter((item) => {
        const key = keyOf(item);
        return theirs.has(key) || !wasThere(key);
    });
    const here = new Set(local.map(keyOf));
    const added = remote.filter((item) => {
        const key = keyOf(item);
        if (here.has(key) || wasThere(key)) return false;
        here.add(key);
        return true;
    });
    return [...kept, ...added];
}

/** `unitedList` for what was watched: one item seen on both sides is the latest one. */
export function unitedWatched<T extends { added_at?: string | number }>(
    local: readonly T[],
    remote: readonly T[] | undefined,
    seen: SeenPlaces,
    keyOf: (item: T) => string
): T[] {
    const theirs = new Map((remote ?? []).map((item) => [keyOf(item), item]));
    const all = unitedList('recently_viewed', local, remote, seen, keyOf);
    const latest = all.map((item) => {
        const other = theirs.get(keyOf(item));
        return other !== undefined && dateOf(other) > dateOf(item)
            ? other
            : item;
    });
    const same =
        latest.length === local.length &&
        latest.every((item, i) => item === local[i]);
    return same ? latest : latest.sort((a, b) => dateOf(b) - dateOf(a));
}

const dateOf = (item: { added_at?: string | number }): number =>
    timeOf(item.added_at) ?? 0;

/** What this reading said of a list, for the next one. */
export function seenList<T>(
    name: PhoneListName,
    remote: readonly T[] | undefined,
    at: number,
    before: SeenPlaces,
    keyOf: (item: T) => string
): SeenPlaces {
    const seen: Record<string, number> = {};
    if (remote === undefined) {
        // Not said this time (a damaged place): what was known stays known.
        for (const key of Object.keys(before))
            if (key.startsWith(`list/${name}/`)) seen[key] = before[key];
        return seen;
    }
    for (const item of remote) seen[listSeenKey(name, keyOf(item))] = at;
    return seen;
}
