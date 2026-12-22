import type {
    WaitedSearch,
    WaitedSearchesService,
} from './waited-searches.service';

/** A title the search found: the name it shows. */
export interface WaitedSearchHit {
    readonly title?: string | null;
}

/**
 * Runs one waited search as the search page runs it — its account, its
 * types, its hidden categories kept out or not — and gives what it shows.
 */
export type WaitedSearchRun = (
    search: Pick<
        WaitedSearch,
        'playlistId' | 'term' | 'types' | 'excludeHidden'
    >
) => Promise<readonly WaitedSearchHit[]>;

/**
 * The account's waited searches that found nothing yet, run again (after its
 * catalog was updated, or when its search page opens); each one that now
 * finds a title is kept as arrived, with the first title and how many. Only
 * the same search: no tolerance to typos — a title is said arrived when the
 * page would show it. One search failing (its account gone, the database
 * busy) leaves it waiting and lets the others run.
 */
export async function checkWaitedSearches(
    service: WaitedSearchesService,
    playlistId: string,
    run: WaitedSearchRun,
    now: () => number = Date.now
): Promise<readonly WaitedSearch[]> {
    const due = service
        .searches()
        .filter(
            (search) => search.playlistId === playlistId && !search.arrived
        );
    const arrived: WaitedSearch[] = [];
    for (const search of due) {
        let hits: readonly WaitedSearchHit[];
        try {
            hits = await run(search);
        } catch {
            continue;
        }
        const named = hits.filter((hit) => !!hit.title?.trim());
        if (named.length === 0) continue;
        // « Ne plus attendre » while it ran: nothing to say.
        if (!service.find(playlistId, search.term)) continue;
        const arrival = {
            at: now(),
            title: (named[0].title ?? '').trim(),
            count: named.length,
        };
        service.arrive(playlistId, search.term, arrival);
        arrived.push({ ...search, arrived: arrival, seen: false });
    }
    return arrived;
}
