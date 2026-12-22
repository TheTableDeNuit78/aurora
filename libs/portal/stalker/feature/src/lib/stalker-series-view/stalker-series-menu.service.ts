import { computed, inject, Injectable, Signal, signal } from '@angular/core';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import {
    VideoPlayer,
    type ExternalPlayerName,
} from '@iptvnator/shared/interfaces';
import {
    buildSeasonWatchedAction,
    buildSeriesDownloadSections,
    buildSeriesMenuSections,
    SERIES_MENU_ACTION,
    type SeasonContainerComponent,
    type VodMoreMenuSection,
} from '@iptvnator/ui/components';
import type { StalkerQuickStartButton } from './stalker-series-quick-start';

interface StalkerSeriesMenuBindings {
    readonly quickStart: Signal<StalkerQuickStartButton | null>;
    readonly seasonContainer: Signal<SeasonContainerComponent | undefined>;
    readonly hasProgress: Signal<boolean>;
    /** An episode plays or launches: its next tick would undo a reset. */
    readonly playbackActive: Signal<boolean>;
    /** A start has not published its session yet: bulk watched actions would include it. */
    readonly startPending: Signal<boolean>;
    readonly resetProgress: () => Promise<void>;
    readonly openExternal: (player: ExternalPlayerName) => Promise<void>;
}

/**
 * The "…" menu of the Stalker series page. The portal resolves stream URLs
 * on demand, so "Copy stream URL" and the category row are not offered.
 */
@Injectable()
export class StalkerSeriesMenuService {
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly settingsStore = inject(SettingsStore);
    private readonly bindings = signal<StalkerSeriesMenuBindings | null>(null);

    bind(bindings: StalkerSeriesMenuBindings): void {
        this.bindings.set(bindings);
    }

    readonly externalPlayer = computed<ExternalPlayerName>(() =>
        this.settingsStore.player() === VideoPlayer.VLC ? 'vlc' : 'mpv'
    );

    /** « ✓ Saison vue », beside « ⋯ » (H26 4-5). */
    readonly seasonWatched = computed(() => {
        const container = this.bindings()?.seasonContainer();
        const watch = container?.watchPresenter;
        return buildSeasonWatchedAction({
            seasonWatchVisible: watch?.seasonWatchToggleVisible() ?? false,
            seasonFullyWatched: watch?.selectedSeasonFullyWatched() ?? false,
            seasonEligibleCount: watch?.seasonWatchEligibleCount() ?? 0,
            seasonActionDisabled:
                (this.bindings()?.startPending() ?? false) ||
                (container?.seasonWatchBatchRunning() ?? false) ||
                (!(watch?.selectedSeasonFullyWatched() ?? false) &&
                    (watch?.seasonWatchEligibleCount() ?? 0) === 0),
        });
    });

    readonly sections = computed<VodMoreMenuSection[]>(() => {
        const container = this.bindings()?.seasonContainer();
        const watch = container?.watchPresenter;
        const quickStart = this.bindings()?.quickStart() ?? null;
        return buildSeriesMenuSections({
            seriesMenuVisible: watch?.seriesMenuVisible() ?? false,
            seriesFullyWatched: watch?.seriesFullyWatched() ?? false,
            seriesEligibleCount: watch?.seriesWatchEligibleCount() ?? 0,
            seriesCountKnown: watch?.seriesCountKnown() ?? true,
            seriesActionDisabled:
                (this.bindings()?.startPending() ?? false) ||
                (watch?.seriesActionDisabled() ?? true),
            hasProgress: this.bindings()?.hasProgress() ?? false,
            playbackActive: this.bindings()?.playbackActive() ?? false,
            startPending: this.bindings()?.startPending() ?? false,
            watchBatchRunning: container?.seasonWatchBatchRunning() ?? false,
            sourcesCount: 0,
            // A completed series keeps a disabled quick start naming the
            // last episode: nothing to launch there.
            externalPlayerHint:
                quickStart?.action &&
                !quickStart.disabled &&
                this.runtime.supportsManagedExternalPlayers
                    ? this.externalPlayer() === 'vlc'
                        ? 'VLC'
                        : 'MPV'
                    : null,
            copyUrlEpisodeCode: null,
            // The season's download has its own « Télécharger ▾ » beside
            // the « ⋯ » (`downloadSections`), as on the old series sheet.
            downloadVisible: false,
            downloadCount: 0,
            downloadDisabled: true,
            downloadBusy: false,
            categoryName: null,
            inContinueWatching: false,
        });
    });

    /** The list of « ⬇ Télécharger ▾ »; empty where downloads are not shown. */
    readonly downloadSections = computed<VodMoreMenuSection[]>(() => {
        const download = this.bindings()?.seasonContainer()?.downloadPresenter;
        return buildSeriesDownloadSections({
            downloadVisible: download?.presentationVisible() ?? false,
            downloadCount: download?.eligibleEpisodeCount() ?? 0,
            downloadDisabled: download?.seasonDisabled() ?? true,
            downloadBusy: download?.batchRunning() ?? false,
            // C262: the season's files on the disk (`?.`: fakes carry none).
            diskCount: download?.disk?.count() ?? 0,
            diskBusy: download?.disk?.running() ?? false,
        });
    });

    async run(actionId: string): Promise<void> {
        const container = this.bindings()?.seasonContainer();
        switch (actionId) {
            case SERIES_MENU_ACTION.SeasonWatched:
                container?.watchPresenter.toggleSeasonWatched();
                return;
            case SERIES_MENU_ACTION.SeriesWatched:
                container?.watchPresenter.toggleSeriesWatched();
                return;
            case SERIES_MENU_ACTION.ResetProgress:
                await this.bindings()?.resetProgress();
                return;
            case SERIES_MENU_ACTION.DownloadSeason:
                await container?.downloadPresenter.enqueueSeason();
                return;
            case SERIES_MENU_ACTION.SeasonRedownload:
            case SERIES_MENU_ACTION.SeasonRemoveFromDisk:
                await container?.downloadPresenter.disk.run(actionId);
                return;
            case SERIES_MENU_ACTION.ExternalPlayer:
                await this.bindings()?.openExternal(this.externalPlayer());
                return;
        }
    }
}
