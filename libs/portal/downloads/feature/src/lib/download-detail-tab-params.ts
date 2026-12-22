import type { Params } from '@angular/router';

/** What the downloads page knows of the tab it shows. */
export interface DownloadsTabSource {
    /** `?filter=`: `recording` for « Enregistrements ». */
    routeFilter(): string | null;
}

/**
 * What a detail opened from the downloads page keeps of its address, for the
 * bar: it picks its tab from `filter` (`workspace-bar-tabs.ts`), so a detail
 * opened from « Enregistrements » (`filter=recording`) keeps the tab that
 * chose it — the bar lit « Téléchargements » on it (seen on 20 Nov 2026). The
 * other filters (Films, Séries, En cours) stay under « Téléchargements » and
 * add nothing. A detail opened from « Sur le disque » adds nothing either:
 * the Library page and its `view=library` are gone (C215 a, Hugo, 29 Nov 2026
 * at 20:48), the disk is a tab of « Téléchargements », and the way back is
 * the detail's `returnUrl`, which keeps `view=disk`.
 */
export function detailTabParams(page: DownloadsTabSource): {
    queryParams?: Params;
} {
    return page.routeFilter() === 'recording'
        ? { queryParams: { filter: 'recording' } }
        : {};
}
