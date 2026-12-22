import { computed, inject, resource, type Signal } from '@angular/core';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';

/** What a sheet's head takes from the title's own database row. */
export interface SheetRowExtras {
    readonly backdrop_url?: string | null;
    readonly release_year?: number | null;
    /**
     * 3B-FICHE-SANS-DETAIL-NOM: what a film's fallback sheet names and shows
     * when its provider sent nothing and its list is not loaded.
     */
    readonly title?: string | null;
    readonly poster_url?: string | null;
    readonly rating?: string | null;
    readonly added?: string | null;
}

/** The title a sheet shows, as its database row is addressed. */
export interface SheetRowAddress {
    readonly playlistId: string;
    readonly xtreamId: number;
    readonly type: 'movie' | 'series';
}

function sameAddress(
    a: SheetRowAddress | null,
    b: SheetRowAddress | null
): boolean {
    return (
        a === b ||
        (!!a &&
            !!b &&
            a.playlistId === b.playlistId &&
            a.xtreamId === b.xtreamId &&
            a.type === b.type)
    );
}

/**
 * H26 4-8 (27 Nov 2026): under Electron a list row carries neither a backdrop
 * nor a year (`selectContentFields`, kept so: a catalog read whole would carry
 * them for every row), so a sheet's head waited for the provider's detail for
 * both. Its own row, read once the sheet opens (`getContentByXtreamId`, one
 * row of the local database), brings the backdrop a series' list sent and the
 * year and backdrop a detail opened before kept. Nothing waits on it: the
 * head draws, then takes them when the row answers — never another title's
 * (the answer's address is checked). The web app's list rows already carry
 * what their provider sent: no read there.
 */
export function sheetRowExtras(
    address: () => SheetRowAddress | null
): Signal<SheetRowExtras | null> {
    const dataSource = inject(XTREAM_DATA_SOURCE, { optional: true });
    const sqlite = inject(
        RuntimeCapabilitiesService
    ).supportsXtreamSqliteDataSource;
    const wanted = computed(() => address(), { equal: sameAddress });
    const row = resource({
        params: () =>
            sqlite && dataSource ? (wanted() ?? undefined) : undefined,
        loader: async ({ params }) => {
            try {
                const found = await dataSource?.getContentByXtreamId(
                    params.xtreamId,
                    params.playlistId,
                    params.type
                );
                return {
                    address: params,
                    extras: found
                        ? {
                              backdrop_url: found.backdrop_url ?? null,
                              release_year: found.release_year ?? null,
                              title: found.title,
                              poster_url: found.poster_url,
                              rating: found.rating,
                              added: found.added,
                          }
                        : null,
                };
            } catch {
                return null;
            }
        },
        defaultValue: null,
    });
    return computed(() => {
        const answer = row.value();
        return answer && sameAddress(answer.address, wanted())
            ? answer.extras
            : null;
    });
}
