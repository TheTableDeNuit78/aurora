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

type DownloadsTab = 'disk' | 'active' | 'recording' | 'downloads';

function tabOf(params: ParamMap): DownloadsTab {
    const view = params.get('view');
    // `library`, the gone Library page's address, opens « Sur le disque ».
    if (view === 'disk' || view === 'library') return 'disk';
    if (view === 'active') return 'active';
    return params.get('filter') === 'recording' ? 'recording' : 'downloads';
}

/**
 * When the downloads page re-reads its lists. « En cours » (?view=active),
 * « Sur le disque » (?view=disk; C205 b, C215 a, 29 Nov 2026) and
 * Enregistrements (?filter=recording) are one page: a tab change only changes
 * the query, so it re-reads — a file deleted meanwhile reads « introuvable »
 * —, as does the window coming back (deleted in the Explorer). Without
 * `?view` the page picks its tab itself: the first click on one re-reads too.
 * A search (?q=) or a Films/Séries chip keeps the list it has.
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
 * Re-reads both lists on each of those, for as long as the page lives (call
 * it from its constructor: it reads the page's route). Each service skips
 * when it is unavailable.
 */
export function reloadListsOnTabOrFocus(
    downloads: { loadDownloads(): Promise<void> },
    recordings: { loadRecordings(): Promise<void> }
): void {
    downloadsListRefreshes(inject(ActivatedRoute))
        .pipe(takeUntilDestroyed())
        .subscribe(() => {
            void downloads.loadDownloads();
            void recordings.loadRecordings();
        });
}
