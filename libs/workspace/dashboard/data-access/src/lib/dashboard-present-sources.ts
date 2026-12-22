/**
 * 3B-SUPPR-COMPTE-RAILS (Hugo, 3 Dec 2026 at 21:36: « fait le truc pas
 * fait » — with two accounts, deleting one left its titles on the home page).
 * The home page reads its rows from the database for every account at once:
 * the history, the favorites, the newest titles and the TMDB rails' catalog
 * matches. A row shows only while its account is one the home page shows.
 * Deleting an account takes its titles off every rail at « Supprimer », while
 * the database still holds them; keeps them off once it is gone — the page
 * left open, or a read begun before that lands after —; and Undo, or a backup
 * that brings the account back under its id, shows them again.
 */

/** The ids of the accounts the home page shows; null before they are known. */
export type PresentSources = ReadonlySet<string> | null;

/** The same accounts: the rails do not filter again for a renamed one. */
export function samePresentSources(
    a: PresentSources,
    b: PresentSources
): boolean {
    if (a === b) return true;
    if (!a || !b || a.size !== b.size) return false;
    let same = true;
    a.forEach((id) => {
        if (!b.has(id)) same = false;
    });
    return same;
}

/**
 * Whether a row of this account may show. Before the accounts are known,
 * and for a row that names none, nothing is held back.
 */
export function isPresentSource(
    present: PresentSources,
    playlistId: string | null | undefined
): boolean {
    return !present || !playlistId || present.has(playlistId);
}

/** The rows of the accounts the home page shows; the same list if all are. */
export function keepPresentSources<
    T extends { readonly playlist_id?: string | null },
>(items: T[], present: PresentSources): T[] {
    if (
        !present ||
        items.every((item) => isPresentSource(present, item.playlist_id))
    ) {
        return items;
    }
    return items.filter((item) => isPresentSource(present, item.playlist_id));
}
