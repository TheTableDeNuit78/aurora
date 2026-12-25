import { inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, type ParamMap } from '@angular/router';
import {
    distinctUntilChanged,
    fromEvent,
    map,
    merge,
    type Observable,
} from 'rxjs';

type DownloadsTab = 'disk' | 'active' | 'files' | 'downloads';

function tabOf(params: ParamMap): DownloadsTab {
    const view = params.get('view');
    // `library`, the gone Library page's address, opens « Sur le disque ».
    if (view === 'disk' || view === 'library') return 'disk';
    if (view === 'active' || view === 'files') return view;
    return 'downloads';
}

/**
 * When the downloads page re-reads its list. « En cours » (?view=active) and
 * « Sur le disque » (?view=disk; C205 b, C215 a, 29 Nov 2026) are one page: a
 * tab change only changes the query, so it re-reads — a file deleted
 * meanwhile reads « introuvable » —, as does the window coming back (deleted
 * in the Explorer). Without `?view` the page picks its tab itself: the first
 * click on one re-reads too. A search (?q=) or a chip — the gone
 * « Enregistrements » one's `?filter=recording` included (C125) — keeps the
 * list it has.
 */
export function downloadsListRefreshes(
    route: Pick<ActivatedRoute, 'queryParamMap'>,
    target: EventTarget = window
): Observable<unknown> {
    return merge(
        route.queryParamMap.pipe(map(tabOf), distinctUntilChanged()),
        fromEvent(target, 'focus')
    );
}

/**
 * Re-reads the downloads on each of those, for as long as the page lives
 * (call it from its constructor: it reads the page's route). The service
 * skips when it is unavailable.
 */
export function reloadListsOnTabOrFocus(downloads: {
    loadDownloads(): Promise<void>;
}): void {
    downloadsListRefreshes(inject(ActivatedRoute))
        .pipe(takeUntilDestroyed())
        .subscribe(() => void downloads.loadDownloads());
}
