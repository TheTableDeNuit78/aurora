import { effect, inject, type Signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import {
    clearDownloadOnArrival,
    readDownloadOnArrival,
} from '@iptvnator/portal/shared/util';
import { DownloadsService } from '@iptvnator/services';
import type { XtreamVodDetails } from '@iptvnator/shared/interfaces';

/** What the film's page shows of its download button. */
export interface VodDetailsDownloadPage {
    /** The route's film id. */
    readonly selectedVodId: Signal<number>;
    /** The film the download button would start, or null. */
    readonly playableVodItem: Signal<XtreamVodDetails | null>;
    /** The button shows only in the desktop app… */
    readonly isElectron: Signal<boolean>;
    /** …never for a film only the provider can play… */
    readonly providerOnly: Signal<boolean>;
    /** …and reads "Download" neither once downloaded nor on its way. */
    readonly isDownloaded: Signal<boolean>;
    readonly isDownloading: Signal<boolean>;
    downloadVod(item: XtreamVodDetails | null): Promise<void>;
}

/**
 * The Films showcase's download round (the old Aurora's `.heroRond`, « Mettre
 * ce film dans la file de téléchargement »): the detail page it opens presses
 * its own download button once — when the film can be played, and once the
 * download list is known, so a film already downloaded or on its way is never
 * started twice. Only for the film the page opened on, never for one a
 * Similar card opens in its place. Called in the page's injection context.
 */
export function serveDownloadOnArrival(page: VodDetailsDownloadPage): void {
    const listKnown = inject(DownloadsService).hasAuthoritativeDownloadList;
    // Read once on arrival: from the navigation under way (a route
    // activation), or from the history entry it left (a collection opening
    // this detail afterwards) — as the showcase's "Play" is (C51 A).
    let asked = readDownloadOnArrival(
        inject(Router, { optional: true })?.currentNavigation?.()?.extras
            .state ?? window.history.state
    );
    let forVod: number | null = null;

    effect(() => {
        if (!asked) {
            return;
        }
        const vodId = page.selectedVodId();
        if (!Number.isFinite(vodId) || vodId <= 0) {
            return;
        }
        forVod ??= vodId;
        if (vodId !== forVod) {
            asked = false;
            return;
        }
        const item = page.playableVodItem();
        if (!item || !listKnown()) {
            return;
        }
        asked = false;
        clearDownloadOnArrival();
        const shown =
            page.isElectron() &&
            !page.providerOnly() &&
            !page.isDownloaded() &&
            !page.isDownloading();
        if (shown) {
            untracked(() => void page.downloadVod(item));
        }
    });
}
