import { Component, input, output } from '@angular/core';
import type { PlaybackDiagnostic } from '@iptvnator/playback/util';
import type { ListedSound } from '../html-video-player/html-video-list-sound';
import type {
    HearPlayerTime,
    PlayerTimeUpdate,
} from '../playback-history/player-time-update';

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
    /** 3R-FILM-COUPE-SORT-PLEIN-ECRAN-F5: a cut film's wait, or its opening. */
    readonly reconnecting = input(false);
    /** IDEE-160: a paused download waits for this film's place. */
    readonly placeAwaited = input(false);
    /** 3R-DIRECT-REPREND-PLACE-SANS-DEMANDER-F8: before the engine's tries. */
    readonly askPlace = input<(() => Promise<unknown>) | null>(null);
    /** DEFAUT-CHAINE-MUETTE-SANS-RELEVE: asked of a channel that is silent. */
    readonly anotherVersion = input<(() => boolean) | null>(null);
    /** DEFAUT-CHAINE-SON-AC3-PAR-LA-LISTE-F7: a list without its sound. */
    readonly playTs = input<((sound: ListedSound) => void) | null>(null);
    /** Handed as a function; `startTime()` is what it answers now. */
    readonly startsAt = input<() => number>(() => 0, { alias: 'startTime' });
    readonly startTime = (): number => this.startsAt()();
    readonly seriesNavigation = input<unknown>(null);
    readonly hearTime = input<HearPlayerTime | null>(null);
    /** The film's second moves on, as the player tells it. */
    readonly timeUpdate = {
        emit: (event: PlayerTimeUpdate): void => this.hearTime()?.(event),
    };
    readonly playbackIssue = output<PlaybackDiagnostic | null>();
    readonly playbackStarted = output<void>();
    readonly playbackReconnecting = output<void>();
    /** The phone app, hidden, closed the channel (3.19); or it is silent. */
    readonly connectionLetGo = output<'silent' | void>();
    readonly playbackEnded = output<void>();
    readonly previousEpisodeRequested = output<void>();
    readonly nextEpisodeRequested = output<void>();
    /** A player without a cut relay: nothing to restart in it. */
    restartCut = (): boolean => false;

    /** 3R-LECTEUR-REPREND-LA-PLACE-SEUL-F1: the test says what it does. */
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
