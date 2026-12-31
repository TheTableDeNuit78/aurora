import {
    ChangeDetectionStrategy,
    Component,
    input,
    output,
    signal,
} from '@angular/core';
import type { SeasonEpisodeDownloadAdapter } from '@iptvnator/portal/shared/data-access';

/** Stand-ins for the heavy children of the series-details page in specs. */

@Component({
    selector: 'app-season-container',
    standalone: true,
    changeDetection: ChangeDetectionStrategy.Eager,
    // The real container projects the page's buttons under its seasons.
    template:
        '<div data-testid="season-container"></div><ng-content select="[season-actions]" />',
})
export class StubSeasonContainerComponent {
    readonly seasons = input<unknown>(null);
    readonly seriesId = input<number | string | null>(null);
    readonly playlistId = input('');
    readonly seriesTitle = input<string | undefined>(undefined);
    readonly playbackPositions = input<unknown>(null);
    readonly positionsRead = input(true);
    readonly downloadAdapter = input<SeasonEpisodeDownloadAdapter | null>(null);
    readonly downloadsEnabled = input(true);
    readonly playingEpisodeId = input<number | null>(null);
    /** 3R-EPISODE-ROND-DEMARRAGE-F4: the row that spins while it starts. */
    readonly startingEpisodeId = input<number | null>(null);
    readonly pictureAwaited = input(false);
    readonly seasonDescriptions = input<unknown>(null);
    readonly seriesDescription = input<unknown>(null);
    readonly seasonPosters = input<unknown>(null);
    readonly seriesPosterUrl = input<unknown>(null);
    readonly metadataLoading = input(false);
    readonly selectedSeason = signal<string | undefined>(undefined);
    readonly seasonWatchBatchRunning = input(false);
    readonly castAvailable = input(false);
    readonly episodeClicked = output<unknown>();
    readonly episodeRestartRequested = output<unknown>();
    readonly episodeCastRequested = output<unknown>();
    readonly playbackToggleRequested = output<unknown>();
    readonly seasonPlaybackToggleRequested = output<unknown>();
    readonly seasonPrefetch = output<string>();
}

@Component({
    selector: 'app-portal-inline-player',
    standalone: true,
    changeDetection: ChangeDetectionStrategy.Eager,
    template: '',
})
export class StubPortalInlinePlayerComponent {
    readonly playbackSessionKey = input.required<string>();
    readonly playback = input<unknown>(null);
    readonly episodeMetadata = input<unknown>(null);
    readonly seriesTitle = input<string | null>(null);
    readonly seriesProviderName = input<string | null>(null);
    readonly seriesNavigation = input<unknown>(null);
    readonly upNextEpisodes = input<unknown>(null);
    readonly seriesEpisodes = input<unknown>(null);
    readonly seasonPosters = input<unknown>(null);
    readonly episodePlaybackPositions = input<unknown>(null);
    readonly seasonLoadStates = input<unknown>(null);
    readonly hearTime = input<
        ((event: { currentTime: number; duration: number }) => void) | null
    >(null);
    /** 3R-EPISODE-ROND-DEMARRAGE-F4: its first picture, and a failure. */
    readonly playbackStarted = output<unknown>();
    readonly playbackFailed = output<unknown>();
    readonly filmCut = output<void>();
    readonly closed = output<void>();
    readonly streamUrlCopied = output<void>();
    readonly playbackEnded = output<void>();
    readonly previousEpisodeRequested = output<void>();
    readonly nextEpisodeRequested = output<void>();
    readonly upNextEpisodeSelected = output<unknown>();
    readonly episodePanelSeasonSelected = output<string>();
    readonly episodePanelSeasonPrefetch = output<string>();
    // « Sur la télé » in the player (Hugo, 1 Dec. 2026 at 14:09).
    readonly castAvailable = input(false);
    readonly castBusy = input(false);
    readonly providerSilent = input(false);
    readonly anotherVersion = input<(() => boolean) | null>(null);
    readonly castRequested = output<void>();
}

@Component({
    selector: 'mat-icon',
    standalone: true,
    changeDetection: ChangeDetectionStrategy.Eager,
    template: '<ng-content />',
})
export class StubMatIconComponent {}
