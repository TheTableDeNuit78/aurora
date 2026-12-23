import { Component, input, output } from '@angular/core';
import type { PlaybackDiagnostic } from '@iptvnator/playback/util';
import type { PlayerTimeUpdate } from '../playback-history/player-time-update';

/**
 * Player stand-ins for WebPlayerViewComponent specs. They mirror the real
 * component inputs so a spec can assert what the host hands each engine
 * without pulling in hls.js or the Electron bridge.
 */

@Component({
    selector: 'app-html-video-player',
    template: '<div data-test-id="stub-html-player"></div>',
})
export class StubHtmlVideoPlayerComponent {
    readonly channel = input<unknown>();
    /** C329 a: the sound the provider announces. */
    readonly audioCodec = input<string | null>(null);
    /** 3R-DBZ-NAL-3-OCTETS: the picture's NAL length size the scan states. */
    readonly videoNalLengthSize = input<number | null>(null);
    /** 3R-REPRISE-BANDEAU-ABSENT: the length known from a viewing before. */
    readonly knownDurationSeconds = input<number | null>(null);
    readonly fullscreenTarget = input<HTMLElement | null>(null);
    readonly mediaTitle = input<unknown>(null);
    readonly upNext = input<unknown>(null);
    readonly timelineSegments = input<unknown>(null);
    readonly volume = input(1);
    readonly showCaptions = input(false);
    readonly isLive = input(true);
    readonly interactionEnabled = input(true);
    readonly startTime = input(0);
    readonly seriesNavigation = input<unknown>(null);
    readonly timeUpdate = output<PlayerTimeUpdate>();
    readonly playbackIssue = output<PlaybackDiagnostic | null>();
    readonly playbackStarted = output<void>();
    readonly playbackReconnecting = output<void>();
    readonly playbackEnded = output<void>();
    readonly previousEpisodeRequested = output<void>();
    readonly nextEpisodeRequested = output<void>();

    /** 3R-LECTEUR-REPREND-LA-PLACE-SEUL-F1: a paused film's does nothing. */
    letGoOfCutFilm(): void {
        return undefined;
    }
}

@Component({
    selector: 'app-fullscreen-channel-panel',
    template: '<div data-test-id="stub-fullscreen-channel-panel"></div>',
})
export class StubFullscreenChannelPanelComponent {
    readonly stage = input<HTMLElement | null>(null);
}
