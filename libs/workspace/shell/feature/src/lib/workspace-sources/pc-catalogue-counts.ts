import { HttpClient } from '@angular/common/http';
import {
    computed,
    effect,
    untracked,
    type Injector,
    type Signal,
    type WritableSignal,
} from '@angular/core';
import {
    isSourceBackendRequest,
    sourceConnection,
} from '@iptvnator/services/source-sync/connection';
import { PwaXtreamDataSource } from '@iptvnator/portal/xtream/data-access';
import {
    AURORA_CATALOG_PATH,
    parseAuroraCatalogCounts,
    phoneApp,
    type AuroraCatalogCounts,
    type PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import { firstValueFrom, timeout } from 'rxjs';
import type { AccountCatalogue } from './account-poster.component';

/**
 * T-TEL-COMPTES-CATALOGUE (Hugo, 8 Dec 2026; C400 2 A): on the phone served by
 * the PC, the « Catalogue » box of Comptes shows the account's films, series
 * and channels as the PC counted them — each catalog it puts on its server
 * opens on its count, and the server answers the three
 * (`GET ${AURORA_CATALOG_PATH}/:account`). The PC counts in its own database
 * and never asks here. The phone app has no PC: it counts the provider's lists
 * it keeps (3.54).
 */

/** A few bytes from the PC on the Wi-Fi: past this, « — », never « … » for good. */
export const PC_CATALOGUE_TIMEOUT_MS = 15_000;

export interface CountedCatalogue {
    readonly id: string;
    readonly counts: AccountCatalogue | 'unknown';
}

/** What the page shares with the phone's count (`WorkspaceSourcesComponent`). */
export interface PcCataloguePage {
    readonly openAccount: Signal<PlaylistMeta | null>;
    /** The PC counts the account in its database itself. */
    readonly canPrepareOpen: Signal<boolean>;
    /** « Préparer » of the phone app is at work on the account (4.15). */
    readonly phonePreparing: Signal<boolean>;
}

/**
 * Where this page asks the PC for the account's counts; `null`: not an Xtream
 * account (the PC puts catalogs of those only), or no PC's server to ask (the
 * PC itself, a plain web page) — found as `PwaXtreamDataSource` finds its
 * catalogs, so the same interceptor signs it.
 */
export function pcCatalogueUrl(
    account: Pick<PlaylistMeta, '_id' | 'serverUrl'>
): string | null {
    if (!account.serverUrl) return null;
    try {
        const connection = sourceConnection();
        if (!connection) return null;
        const url = `${connection.apiUrl}${AURORA_CATALOG_PATH}/${encodeURIComponent(account._id)}`;
        return isSourceBackendRequest(url) ? url : null;
    } catch {
        return null;
    }
}

/** Counted without a database: by the PC's server, or by the phone app. */
export function isCatalogueAsked(
    account: Pick<PlaylistMeta, '_id' | 'serverUrl'>
): boolean {
    return (
        !!account.serverUrl &&
        (phoneApp() !== null || pcCatalogueUrl(account) !== null)
    );
}

/** The three counts as the box shows them; one missing: `unknown`, « — ». */
export function catalogueOfCounts(
    counts: AuroraCatalogCounts | null
): AccountCatalogue | 'unknown' {
    return counts &&
        counts.movie !== null &&
        counts.series !== null &&
        counts.live !== null
        ? { movies: counts.movie, series: counts.series, live: counts.live }
        : 'unknown';
}

/**
 * One `GET` by the app's `HttpClient`: the source server's interceptor signs
 * it as every request to the PC (`fetchAuroraCatalog`, `pwa-catalog-cache.ts`),
 * never a bare `fetch`. An outage, a `404`, a body that is not three counts,
 * or no answer in time: `unknown`, never a throw.
 */
export async function readPcCatalogue(
    http: HttpClient | null,
    url: string
): Promise<AccountCatalogue | 'unknown'> {
    if (!http) return 'unknown';
    try {
        const body = await firstValueFrom(
            http.get<unknown>(url).pipe(timeout(PC_CATALOGUE_TIMEOUT_MS))
        );
        return catalogueOfCounts(parseAuroraCatalogCounts(body));
    } catch {
        return 'unknown';
    }
}

/** Until its three lists came once, « — »: a count needs them all. */
async function readKeptCatalogue(
    injector: Injector,
    id: string
): Promise<AccountCatalogue | 'unknown'> {
    const phone = injector.get(PwaXtreamDataSource, null);
    return catalogueOfCounts((await phone?.countKeptLists(id)) ?? null);
}

/**
 * On the phone, the open account's catalogue is asked of the PC, or counted in
 * the lists the app keeps, each time the account is opened (no cache: it is a
 * few bytes), and once the phone app's « Préparer » ends; an answer for an
 * account left meanwhile is dropped. Where the PC counts it itself, nothing is
 * asked.
 */
export function keepPcCatalogueCounted(
    page: PcCataloguePage,
    counted: WritableSignal<CountedCatalogue | null>,
    injector: Injector
): void {
    // By its id: the same account read again asks nothing more.
    const asked = computed(
        () => {
            const open = page.openAccount();
            if (!open || page.canPrepareOpen() || !isCatalogueAsked(open))
                return null;
            return {
                id: open._id,
                url: pcCatalogueUrl(open),
                preparing: page.phonePreparing(),
            };
        },
        {
            equal: (a, b) =>
                a?.id === b?.id &&
                a?.url === b?.url &&
                a?.preparing === b?.preparing,
        }
    );
    effect(
        () => {
            const target = asked();
            if (!target) return;
            const { id, url } = target;
            untracked(
                () =>
                    void (
                        url
                            ? readPcCatalogue(
                                  injector.get(HttpClient, null),
                                  url
                              )
                            : readKeptCatalogue(injector, id)
                    ).then((counts) => {
                        if (page.openAccount()?._id === id)
                            counted.set({ id, counts });
                    })
            );
        },
        { injector }
    );
}
