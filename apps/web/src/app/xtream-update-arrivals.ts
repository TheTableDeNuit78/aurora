import { inject, Injector } from '@angular/core';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import {
    NewEpisodesService,
    WaitedSearchesService,
} from '@iptvnator/portal/shared/data-access';
import {
    XTREAM_DATA_SOURCE,
    XtreamApiService,
    XtreamHiddenTitlesService,
} from '@iptvnator/portal/xtream/data-access';
import { LazySnackBar } from '@iptvnator/services';
import type {
    PlaylistMeta,
    XtreamCatalogUpdateOutcome,
} from '@iptvnator/shared/interfaces';
import {
    checkEpisodesAfterUpdate,
    queueNewEpisodes,
    sayEpisodesAfterPrepare,
} from './xtream-new-episodes';
import {
    checkAfterUpdate,
    queueWaitedArrivals,
    sayArrivalsAfterPrepare,
} from './xtream-waited-arrivals';

/** What an account's update brought him, checked then said. */
export interface UpdateArrivals {
    /** After an account's update; never throws. */
    check(
        account: PlaylistMeta,
        outcome: XtreamCatalogUpdateOutcome
    ): Promise<void>;
    /**
     * Once the pass is over: after its « liste raccourcie » (`toasts`, which
     * theirs join), before the new titles' toast, never over a film.
     */
    queue(toasts: Promise<void>[], quiet?: () => Promise<void>): void;
}

/**
 * The daily update's (`runXtreamDailyUpdate`), in its injection context: the
 * searches he waits for (idea 15), then the new episodes of the series he
 * started (idea 76).
 */
export function updateArrivals(): UpdateArrivals {
    const snackBar = inject(LazySnackBar);
    const translate = inject(TranslateService);
    const router = inject(Router);
    const waited = inject(WaitedSearchesService);
    const followed = inject(NewEpisodesService);
    const hiddenTitles = inject(XtreamHiddenTitlesService);
    const source = inject(XTREAM_DATA_SOURCE, { optional: true });
    const injector = inject(Injector);
    // Made with the first series whose date moved, not with the update.
    const api: Pick<XtreamApiService, 'getSeriesInfo'> = {
        getSeriesInfo: (...asked) =>
            injector.get(XtreamApiService).getSeriesInfo(...asked),
    };
    return {
        check: async (account, outcome) => {
            await checkAfterUpdate(
                waited,
                source,
                account._id,
                outcome,
                hiddenTitles
            ).catch(() => undefined);
            await checkEpisodesAfterUpdate(
                followed,
                source,
                api,
                account,
                outcome
            );
        },
        queue: (toasts, quiet) => {
            queueWaitedArrivals(
                { snackBar, translate, router, waited },
                toasts,
                quiet
            );
            queueNewEpisodes(
                { snackBar, translate, router, followed, catalog: source },
                toasts,
                quiet
            );
        },
    };
}

/**
 * « Préparer » updated an account by hand (`WAITED_SEARCHES_AFTER_UPDATE`):
 * the same two, at once; the episodes' toast once the arrivals' is gone.
 */
export async function sayUpdateArrivals(
    injector: Injector,
    playlistId: string,
    outcome: XtreamCatalogUpdateOutcome,
    shown: Promise<unknown>
): Promise<void> {
    const waited = sayArrivalsAfterPrepare(
        injector,
        playlistId,
        outcome,
        shown
    );
    await sayEpisodesAfterPrepare(injector, playlistId, outcome, waited);
}
