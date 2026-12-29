import { inject } from '@angular/core';
import { ResolveFn } from '@angular/router';
import { XtreamKeptSheets } from '@iptvnator/portal/xtream/data-access';
import { SheetPrefetchWait } from '@iptvnator/ui/components';

/**
 * H26 4-9, C156 b (Hugo, 27 Nov 2026 at 12:45: « Le choix 156 B »; his case:
 * « Films, puis Séries › garde la souris 1 s sur un titre jamais ouvert, puis
 * clique-le » → the whole sheet at once). How long a click on a series asked
 * ahead (its card hovered, `sheet-prefetch.directive.ts`) keeps the grid on
 * screen for the answer already on its way: past it, the sheet opens with its
 * head first, as before.
 */
export const XTREAM_SERIES_OPENING_WAIT_MS = 150;

/**
 * The route of a series' sheet resolves once the series asked ahead can be
 * drawn whole — its answer, then its TMDB merge, what the opening waits for —
 * or after `XTREAM_SERIES_OPENING_WAIT_MS`: the router keeps the grid on
 * screen meanwhile. Nothing on its way, a series asked only by the press of
 * its card (not hovered), or one that cannot come by then, as the account's
 * last ones tell: it resolves at once.
 */
export const serialOpeningWaitResolver: ResolveFn<boolean> = (route) => {
    const serialId = route.paramMap.get('serialId');
    const playlistId = [...route.pathFromRoot]
        .reverse()
        .map((step) => step.paramMap.get('id'))
        .find((id): id is string => !!id);
    if (!serialId || !playlistId) return true;
    const waiting = inject(XtreamKeptSheets).askedAheadWait(
        'series',
        playlistId,
        serialId,
        inject(SheetPrefetchWait).lastPress(),
        XTREAM_SERIES_OPENING_WAIT_MS
    );
    if (!waiting) return true;
    return Promise.race([
        waiting.then(
            () => true,
            () => true
        ),
        new Promise<boolean>((done) =>
            setTimeout(() => done(true), XTREAM_SERIES_OPENING_WAIT_MS)
        ),
    ]);
};
