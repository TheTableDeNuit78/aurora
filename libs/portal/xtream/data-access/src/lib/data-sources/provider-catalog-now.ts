import type { AuroraCatalogType } from '@iptvnator/shared/interfaces';
import type { PcCatalogOwner } from './pc-catalog-language';
import { lookForArrivals } from './provider-arrivals';
import {
    askProviderLists,
    takeUnshown,
    type ProviderListsOwner,
} from './provider-catalog-kept';
import type { PwaCatalogStore } from './pwa-catalog-cache';

/** What « Préparer » brought. */
export interface PreparedLists {
    /** Each list asked came; else the ones he had stay in its place. */
    readonly whole: boolean;
    /** Not each, yet one at least: his catalog changed all the same. */
    readonly partly?: true;
    /** One came much shorter than the one he keeps (`refuseShorter`). */
    readonly shorter?: true;
    /** The titles he had not, as his screens list them; never a channel. */
    readonly movies: number;
    readonly series: number;
}

/**
 * « Préparer » of « Comptes » in the phone app, which has no PC to do it (4.15,
 * Hugo's choice of 22 Dec 2026 at 16:29): the provider's lists asked at once,
 * whatever their day, on any network — he asks. One type after the other, as
 * the day's update does; a list that fails, or comes empty, takes nothing away.
 */
export async function prepareProviderLists(
    owner: ProviderListsOwner & PcCatalogOwner,
    store: PwaCatalogStore,
    playlistId: string,
    types: readonly AuroraCatalogType[]
): Promise<PreparedLists> {
    const added = { live: 0, movie: 0, series: 0 };
    let came = 0;
    let changed = false;
    let shorter = false;
    // « Nouveautés » joins the films and the series of this one (4.68).
    const since = Date.now();
    for (const type of types) {
        const lists = await askProviderLists(
            owner,
            store,
            playlistId,
            type,
            since
        ).catch(() => null);
        if (lists === 'shorter') shorter = true;
        if (!lists || lists === 'shorter') continue;
        came++;
        if (lists === 'same') continue;
        changed = true;
        added[type] = lists.added;
    }
    // The open screens read them again once, at once, as the PC does when he
    // asks: the day's update waits for a minute without a film, and « à jour »
    // would be said over the list he had (#3070).
    // The day's new lists that a film holds back are, to the letter, those that
    // just came: on the screen too before « à jour » is said (C729).
    const unshown = takeUnshown(owner, playlistId);
    if (changed || unshown) owner.reloadOpenCatalogs(playlistId);
    // What he waits for, and the new episodes, as on the PC (4.47).
    void lookForArrivals(owner, store, true);
    return {
        whole: came === types.length,
        ...(came > 0 && came < types.length ? { partly: true } : {}),
        ...(shorter ? { shorter } : {}),
        movies: added.movie,
        series: added.series,
    };
}
