import { inject, Injectable } from '@angular/core';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import {
    checkNewEpisodes,
    checkWaitedSearches,
    type FollowedSeries,
    NewEpisodesService,
    type WaitedSearch,
    WaitedSearchesService,
} from '@iptvnator/portal/shared/data-access';
import {
    type KeptListsReader,
    type PhoneNews,
    PWA_CATALOG_RELOAD_GATE,
    XTREAM_DATA_SOURCE,
    XtreamApiService,
    XtreamHiddenTitlesService,
} from '@iptvnator/portal/xtream/data-access';
import { LazySnackBar } from '@iptvnator/services';
import { phoneApp } from '@iptvnator/shared/interfaces';
import { firstValueFrom } from 'rxjs';
import {
    newEpisodesSource,
    nightEpisodesNotice,
    queueNewEpisodes,
} from './xtream-new-episodes';
import {
    nightArrivalNotice,
    queueWaitedArrivals,
    waitedSearchRun,
} from './xtream-waited-arrivals';

/**
 * The mobile app, 4.47: what the PC does after each update of an account
 * (`updateArrivals`), for the lists the phone updates itself. The searches he
 * waits for and the series he started are looked at first, every account, then
 * said, one message after the other: closed in the middle, the app has them
 * written, and says them at its next opening.
 *
 * They are looked for in the lists the phone keeps, read once for all: the
 * page's own search and lookup only see what this session has opened, nothing
 * on the Home alone.
 *
 * At night (6.2) nobody looks: what came then is told to Android, nothing is
 * marked as said or seen, and the app says it in the morning.
 */
@Injectable({ providedIn: 'root' })
export class PhoneArrivalsService {
    private readonly snackBar = inject(LazySnackBar);
    private readonly translate = inject(TranslateService);
    private readonly router = inject(Router);
    private readonly waited = inject(WaitedSearchesService);
    private readonly followed = inject(NewEpisodesService);
    private readonly hiddenTitles = inject(XtreamHiddenTitlesService);
    private readonly source = inject(XTREAM_DATA_SOURCE);
    private readonly api = inject(XtreamApiService);
    private readonly nothingPlays = inject(PWA_CATALOG_RELOAD_GATE);
    /** The messages of the updates before: one at a time. */
    private said: Promise<unknown> = Promise.resolve();

    async check(
        news: readonly PhoneNews[],
        kept: KeptListsReader,
        byNight = false
    ): Promise<void> {
        const arrived: WaitedSearch[] = [];
        const before = new Set(
            this.followed.unsaid().map((row) => row.arrived)
        );
        for (const account of news) {
            // One that fails lets the other go; its lists are read again.
            const found = await this.checkWaited(account, kept).catch(() => []);
            arrived.push(...found);
            await this.checkEpisodes(account, kept).catch(() => undefined);
        }
        if (!byNight) return this.say(kept);
        await this.tellAndroid(
            arrived,
            this.followed.unsaid().filter((row) => !before.has(row.arrived))
        );
    }

    /** Only what came this time: the night before said the others. */
    private async tellAndroid(
        arrived: readonly WaitedSearch[],
        episodes: readonly FollowedSeries[]
    ): Promise<void> {
        if (arrived.length + episodes.length === 0) return;
        const { translate } = this;
        // A page just opened for the night may not have its words yet.
        await firstValueFrom(translate.get('CLOSE'));
        if (arrived.length > 0) {
            const { title, body } = nightArrivalNotice(translate, arrived);
            phoneApp()?.tell('notice', 'waited', title, body);
        }
        if (episodes.length > 0) {
            const { title, body } = nightEpisodesNotice(translate, episodes);
            phoneApp()?.tell('notice', 'episodes', title, body);
        }
    }

    private async checkWaited(
        news: PhoneNews,
        kept: KeptListsReader
    ): Promise<readonly WaitedSearch[]> {
        const { playlistId } = news;
        const types: readonly string[] = news.types;
        const due = this.waited
            .searches()
            .filter(
                (search) =>
                    search.playlistId === playlistId &&
                    !search.arrived &&
                    search.types.some((type) => types.includes(type))
            );
        if (due.length === 0) return [];
        const found = await kept.search(news, due);
        return checkWaitedSearches(
            this.waited,
            playlistId,
            waitedSearchRun(
                { searchContent: async (_, term) => found.get(term) ?? [] },
                this.hiddenTitles
            )
        );
    }

    private async checkEpisodes(
        { playlistId, types }: PhoneNews,
        kept: KeptListsReader
    ): Promise<void> {
        if (!types.includes('series')) return;
        const account = await this.source.getPlaylist(playlistId);
        if (!account) return;
        const positions = await this.source.getAllPlaybackPositions(playlistId);
        const started = new Set(
            positions
                .filter(({ contentType }) => contentType === 'episode')
                .map(({ seriesXtreamId }) => Number(seriesXtreamId))
        );
        const listed =
            started.size > 0 ? await kept.series(playlistId, started) : null;
        const source = newEpisodesSource(
            { ...account, _id: playlistId },
            {
                getAllPlaybackPositions: async () => positions,
                getContentByXtreamId: async (id) => listed?.get(id) ?? null,
            },
            this.api
        );
        if (source) await checkNewEpisodes(this.followed, playlistId, source);
    }

    /** What he waited for, then the new episodes, as on the PC. */
    private say(kept: KeptListsReader): void {
        const { snackBar, translate, router, waited, followed } = this;
        const toasts = [this.said.then(() => undefined)];
        const clear = () => this.nothingInTheWay();
        queueWaitedArrivals(
            { snackBar, translate, router, waited },
            toasts,
            clear
        );
        queueNewEpisodes(
            {
                snackBar,
                translate,
                router,
                followed,
                catalog: {
                    // « Voir », whatever this session has opened.
                    getContentByXtreamId: async (id, playlistId) =>
                        (await kept.series(playlistId, new Set([id]))).get(
                            id
                        ) ?? null,
                },
            },
            toasts,
            clear
        );
        this.said = Promise.all(toasts).catch(() => undefined);
    }

    /**
     * Neither a film nor another message: « à jour » of « Préparer » stays its
     * whole time, the next one would close it.
     */
    private async nothingInTheWay(): Promise<void> {
        const bar = await this.snackBar.resolve();
        for (;;) {
            await this.nothingPlays();
            const other = bar._openedSnackBarRef;
            if (!other) return;
            await firstValueFrom(other.afterDismissed()).catch(() => undefined);
        }
    }
}
