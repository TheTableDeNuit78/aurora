import type { MutedTitleKind } from '../stores/features/with-muted-titles.feature';

/** One list per account and screen: `aurora-muted-titles-<playlistId>-<kind>`. */
export const MUTED_TITLES_STORAGE_PREFIX = 'aurora-muted-titles-';
/** A list past this drops its oldest entries (ids are a few bytes each). */
export const MAX_MUTED_TITLES = 5000;

export const mutedTitlesStorageKey = (
    playlistId: string,
    kind: MutedTitleKind
) => `${MUTED_TITLES_STORAGE_PREFIX}${playlistId}-${kind}`;

/**
 * An account's list for one screen, as kept: its titles' ids, oldest first.
 * Unreadable or foreign entries are left out.
 */
export function readMutedTitleIds(
    playlistId: string,
    kind: MutedTitleKind
): Set<number> {
    try {
        const saved = JSON.parse(
            localStorage.getItem(mutedTitlesStorageKey(playlistId, kind)) ??
                '[]'
        ) as unknown;
        return new Set(
            Array.isArray(saved)
                ? saved.filter(
                      (id): id is number =>
                          Number.isSafeInteger(id) && Number(id) > 0
                  )
                : []
        );
    } catch {
        return new Set();
    }
}

function writeMutedTitleIds(
    playlistId: string,
    kind: MutedTitleKind,
    ids: ReadonlySet<number>
): void {
    try {
        localStorage.setItem(
            mutedTitlesStorageKey(playlistId, kind),
            JSON.stringify([...ids])
        );
    } catch {
        // A storage that refuses keeps the list for the session only.
    }
}

/**
 * Keeps one verdict in the account's list for a screen — a muted title in
 * (its oldest neighbours out past `MAX_MUTED_TITLES`), an answering one out —
 * and gives the list as it now stands. Written only when it changed. Shared
 * by Direct, Films and Series (`XtreamMutedTitlesService`) and the home
 * page's channels (R4), so both read and write the very same list.
 */
export function keepMutedVerdict(
    playlistId: string,
    kind: MutedTitleKind,
    titleId: number,
    muted: boolean
): Set<number> {
    const ids = readMutedTitleIds(playlistId, kind);
    if (!Number.isSafeInteger(titleId) || titleId <= 0) return ids;
    if (ids.has(titleId) === muted) return ids;
    if (muted) {
        ids.add(titleId);
        for (const oldest of ids) {
            if (ids.size <= MAX_MUTED_TITLES) break;
            ids.delete(oldest);
        }
    } else {
        ids.delete(titleId);
    }
    writeMutedTitleIds(playlistId, kind, ids);
    return ids;
}
