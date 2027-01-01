import { createDevLogger, isLocalFilmUrl } from '@iptvnator/shared/interfaces';
import {
    InlinePlaybackPlayer,
    PlaybackPhase,
    type PlaybackDiagnostic,
    type PlaybackMoment,
    classifyNativePlaybackIssue,
    classifyNativePlaybackStall,
    createPlaybackSourceMetadata,
} from '@iptvnator/playback/util';
import type { PlayerTimeUpdate } from '../playback-history/player-time-update';
import { FILM_WANTED, type FilmWanted } from '../player-controls/film-wanted';
import { takeHeldPictureInPicture } from '../player-controls/web-video-picture-in-picture-lifecycle';
import { clearNativeVideoSources } from '../web-video-support/web-video-native-source.util';
import { heldRanges, HtmlVideoCutWatch } from './html-video-cut-watch';
import { HtmlVideoOpeningWatch } from './html-video-opening-watch';
import { rememberReadSource, wasSourceRead } from './html-video-read-sources';
import { HtmlVideoRest } from './html-video-rest';

const debugHtmlPlayer = createDevLogger('HtmlVideoPlayer');

export interface HtmlVideoElementSessionConfig {
    video: HTMLVideoElement;
    getChannelUrl: () => string | undefined;
    getStartTime: () => number;
    emitPlaybackIssue: (issue: PlaybackDiagnostic | null) => void;
    emitTimeUpdate: (value: PlayerTimeUpdate) => void;
    emitPlaybackEnded: () => void;
    emitPlaybackStarted?: () => void;
    /**
     * Set while the audio relay plays: the element counts from the relay's
     * start, the film from 0. The relay already starts at the resume point.
     */
    timeline?: () => {
        readonly offsetSeconds: number;
        readonly durationSeconds: number;
        readonly audioCodec?: string;
    } | null;
    /**
     * 3R-TEL-REPRISE-1MIN-F4: at `ended`, true when the audio relay's stream
     * was cut short of the film and restarts where it was — not the end.
     */
    restartCutStream?: () => boolean;
    /**
     * 3R-VERSIONS-CHAINE-VIDE-TS-F4: the source's server answered and closed
     * without a picture (`HtmlVideoMpegTs.answeredEmpty`).
     */
    sourceAnsweredEmpty?: () => boolean;
    /** A film or an episode: Direct is never let go of (`HtmlVideoCutWatch`). */
    isFilm?: () => boolean;
    /** A film Android plays: its connection is not one the page hears of. */
    closedLongAgo?: () => boolean;
    /** Another copy may follow a film that sends nothing: left sooner. */
    anotherVersion?: () => boolean;
}

/**
 * What a failed `<source>` tells: nothing but its failure. The element's own
 * `error` said MEDIA_ERR_SRC_NOT_SUPPORTED (4) for a file set on `src`.
 */
const SOURCE_FAILURE = { code: 4 } as const;

/** What Chromium says of a cut film: MEDIA_ERR_NETWORK (2). */
const CUT_FAILURE = { code: 2 } as const;

/** `HTMLMediaElement.HAVE_NOTHING`: no metadata read yet. */
const HAVE_NOTHING = 0;

/** `HTMLMediaElement.HAVE_FUTURE_DATA`: enough to move on from here. */
const HAVE_FUTURE_DATA = 3;

/**
 * 3R-SAUT-BLOQUE-SANS-MESSAGE-F4: how long a film that played may wait,
 * stuck, without a single byte arriving, before the player says why.
 * Measured on 10 Dec 2026 (`notes/fenetre-4-travail/nuit-10dec/lecteur-mkv/
 * mesure-chromium`): at Hugo's provider, twelve jumps from 10 s to 10 min
 * played again 0.15 to 0.52 s later; Chromium itself calls a load stalled
 * after 3 s without data, and gives up after 31 s of cut connections — never
 * for a refused one. A slow provider still sends: each byte starts again.
 */
export const STALL_NOTICE_SECONDS = 10;

export class HtmlVideoElementSession {
    private attached = false;
    /**
     * 3R-DIAG-SANS-CAUSE-F5: whether this playback's film played, and a jump
     * in it is under way (`moment`). The resume point's seek comes before
     * it plays: still the loading.
     */
    private played = false;
    private jumping = false;
    /**
     * 3R-RELAIS-COUPE-RELANCE-SANS-COMPTE-F1: a cut relay restarts, no
     * picture yet. Its load() leaves one `timeupdate` behind, once play() was
     * asked: read as a film that plays, it ended « Reconnexion… » at once, and
     * its 20 s limit with it (`CUT_RESTART_OPENING_MS`).
     */
    private restarting = false;
    /**
     * 3R-SAUT-BLOQUE-SANS-MESSAGE-F4: the count of a stuck film (see
     * {@link STALL_NOTICE_SECONDS}), and whether this stop was said.
     */
    private stallTimer: ReturnType<typeof setTimeout> | null = null;
    private stallSaid = false;
    /** The film was let go of: the emptied element's 0 is not its second. */
    private emptied = false;
    /** Its cut was said while he had it paused, the element told nothing. */
    private cutInPause = false;
    private readonly cutWatch: HtmlVideoCutWatch;
    private readonly opening: HtmlVideoOpeningWatch;
    private readonly rest: HtmlVideoRest;

    /**
     * Heard in the capture phase: an `error` does not bubble, and a `<source>`
     * that cannot load raises its error on itself, never on the element, whose
     * `error` stays null (html-video-audio-relay-element.ts, its
     * `loadRelayStream`). Listening on the element alone left a file the
     * browser cannot read black at 0:00, without the notice nor MPV and VLC
     * (3 Dec 2026, C316 b: HTML5 became the default player).
     */
    private readonly handleNativePlaybackError = (event: Event): void => {
        const video = this.config.video;
        const target = event.target;
        if (
            target !== video &&
            // A replaced <source> is out of the element: its error never
            // reaches here.
            (!(target instanceof HTMLSourceElement) ||
                // The audio relay's own <source>: it tries a refused jump
                // again, or gives the film back.
                this.config.timeline?.())
        ) {
            return;
        }
        this.sayFailure(target === video ? video.error : SOURCE_FAILURE);
    };

    /** The source's failure: the element's, or one it will never say. */
    sayFailure(
        error: {
            readonly code: number;
            readonly message?: string;
        } | null = SOURCE_FAILURE
    ): void {
        this.stopCounts();
        const url = this.sourceUrl();
        this.config.emitPlaybackIssue(
            classifyNativePlaybackIssue(error, this.source(), {
                sourceReadBefore: wasSourceRead(url),
                sourceAnsweredEmpty: this.config.sourceAnsweredEmpty?.(),
            })
        );
    }

    /** The film's own address: the playlist's, else what the element plays. */
    private sourceUrl(): string {
        return this.config.getChannelUrl() ?? this.config.video.currentSrc;
    }

    /** The film, as its failures name it. */
    private source() {
        return createPlaybackSourceMetadata({
            url: this.sourceUrl(),
            player: InlinePlaybackPlayer.Html5,
        });
    }

    private readonly handlePlaying = (): void => {
        // A cut film keeps its picture ready: Chromium says « playing » at
        // his « Lecture », and nothing moves.
        if (this.config.video.error?.code === CUT_FAILURE.code) return;
        if (this.cutInPause) return;
        if (!this.played) this.cutWatch.started();
        this.played = true;
        this.jumping = false;
        this.restarting = false;
        this.stopCounts();
        this.stallSaid = false;
        this.clearPlaybackIssue();
        this.config.emitPlaybackStarted?.();
    };

    /**
     * 3R-RECOMMENCER-PAS-A-ZERO-F1: a jump is told as it is asked, as the
     * relay's is. The element says its new second once a picture is there:
     * « Recommencer » pressed while the provider refuses the connection
     * left 1 h X as the last place known, where « Réessayer » and the next
     * opening then went back. The resume's own seek comes before the film
     * plays, and is not one: told, a film that cannot reach it would lose it.
     */
    private readonly handleSeeking = (): void => {
        this.jumping = true;
        this.cutWatch.jumped();
        this.rest.jumped();
        this.startStallCount();
        if (this.played) this.reportJump();
    };

    /**
     * 3R-SAUT-BLOQUE-SANS-MESSAGE-F4 (seen measuring Hugo's jump of 10 Dec
     * 2026 at 02:01, « j'ai voulu passer 10 secondes en avant »): a jump, or
     * a film that ran out of what it held, while the provider refuses each
     * connection leaves Chromium stuck — the wheel, never an error (90 s
     * measured; one cut each time: 31 s). The count starts when the film
     * waits, again at each byte (`progress`: a slow provider still sends),
     * and stops at its first frame, a pause, the end, or a failure said.
     */
    private readonly startStallCount = (): void => {
        this.stopStallCount();
        if (!this.mayStall()) return;
        this.stallTimer = setTimeout(() => {
            this.stallTimer = null;
            if (this.mayStall()) this.sayStall();
        }, STALL_NOTICE_SECONDS * 1000);
    };

    private readonly stopCounts = (): void => {
        this.stopStallCount();
        this.opening.stop();
    };

    private readonly handleProgress = (): void => {
        this.opening.received();
        if (this.stallTimer !== null) this.startStallCount();
    };

    private readonly stopStallCount = (): void => {
        clearTimeout(this.stallTimer ?? undefined);
        this.stallTimer = null;
    };

    /**
     * A film read straight from its address — neither the audio relay nor
     * hls.js or mpegts.js (a `blob:`), which say their own failures — that
     * played, and has no failure of its own. Never a film of this PC: it holds
     * no place to lose or to ask for, and waits only for its own download
     * (idea 131), which the controls say.
     */
    private readsItself(): boolean {
        const video = this.config.video;
        return (
            this.attached &&
            this.played &&
            !video.ended &&
            !video.error &&
            !this.config.timeline?.() &&
            !video.currentSrc.startsWith('blob:') &&
            !isLocalFilmUrl(this.sourceUrl())
        );
    }

    private playsItself(): boolean {
        return this.readsItself() && !this.config.video.paused;
    }

    /** Stuck: it cannot move on from where it is, and that was not said. */
    private mayStall(): boolean {
        return (
            this.playsItself() &&
            !this.stallSaid &&
            this.config.video.readyState < HAVE_FUTURE_DATA
        );
    }

    /**
     * Its connection was cut: said as Chromium says it, where the film was
     * (`moment`, read as it is said), then nothing more is asked for. A film
     * he has paused keeps its picture: his « Lecture » opens it again. Chromium
     * says that cut only once it reads on, two seconds of film held or less.
     */
    letGoOfCutFilm(): void {
        if (!this.readsItself()) return;
        const { video } = this.config;
        this.stopStallCount();
        if (video.paused) {
            this.cutInPause = true;
            this.config.emitPlaybackIssue(this.cutIssue());
            return;
        }
        this.emptied = true;
        this.config.emitPlaybackIssue(this.cutIssue());
        clearNativeVideoSources(video);
        video.load();
    }

    private cutIssue(): PlaybackDiagnostic {
        return classifyNativePlaybackIssue(CUT_FAILURE, this.source(), {
            sourceReadBefore: true,
        });
    }

    /** Said to the view above, which asks for the place before it moves. */
    private readonly handleWanted = (event: Event): void => {
        if (!this.readsItself()) return;
        const closed =
            this.config.closedLongAgo?.() || this.cutWatch.closedLongAgo();
        if (!closed) return;
        const { detail } = event as CustomEvent<FilmWanted>;
        detail.closed = { ...this.cutIssue(), moment: this.moment() };
    };

    private sayStall(
        seconds = STALL_NOTICE_SECONDS,
        sourceReadBefore = true
    ): void {
        this.stallSaid = true;
        this.config.emitPlaybackIssue(
            classifyNativePlaybackStall(
                this.source(),
                seconds,
                sourceReadBefore
            )
        );
    }

    private readonly handleSeeked = (): void => {
        this.jumping = false;
    };

    private readonly clearPlaybackIssue = (): void => {
        this.config.emitPlaybackIssue(null);
    };

    private readonly handleVolumeChange = (): void => {
        const currentVolume = this.config.video.volume;
        debugHtmlPlayer('Volume changed to:', currentVolume);
        localStorage.setItem('volume', currentVolume.toString());
    };

    private readonly handleLoadedMetadata = (): void => {
        void takeHeldPictureInPicture(this.config.video);
        // The relay was started at the resume point (and at every jump):
        // its 0 is already there, and its stream cannot seek. Its metadata
        // are ffmpeg's stream, not the file's: they prove no container.
        if (this.config.timeline?.()) {
            return;
        }
        // Fed by hls.js or mpegts.js (a `blob:` MediaSource), the element
        // read their remuxed stream, not the source: nothing proven either.
        if (!this.config.video.currentSrc.startsWith('blob:')) {
            rememberReadSource(this.sourceUrl());
        }
        const startTime = this.config.getStartTime();
        const past = this.config.video.currentTime - startTime;
        // Asked in the click, the film is there already, or plays from there
        // (`FilmAhead`): the same jump again would load that second twice.
        if (startTime > 0 && (past < -0.01 || past > 1)) {
            this.config.video.currentTime = startTime;
        }
    };

    private readonly handleTimeUpdate = (): void => {
        if (this.emptied) return;
        const video = this.config.video;
        this.config.emitTimeUpdate(
            this.timeReport(!video.paused && !video.seeking && !this.restarting)
        );
    };

    /** The film's second and length: the relay's clock while it plays. */
    private timeReport(playing: boolean): PlayerTimeUpdate {
        const video = this.config.video;
        const timeline = this.config.timeline?.() ?? null;
        return {
            currentTime: (timeline?.offsetSeconds ?? 0) + video.currentTime,
            duration:
                timeline && timeline.durationSeconds > 0
                    ? timeline.durationSeconds
                    : video.duration,
            playing,
            ...(timeline?.audioCodec
                ? { audioCodec: timeline.audioCodec }
                : {}),
        };
    }

    private readonly handlePlaybackEnded = (): void => {
        this.stopStallCount();
        // The relay's stream ended, not the film: no next episode, no film
        // written as finished (3R-TEL-REPRISE-1MIN-F4).
        this.restarting = this.config.restartCutStream?.() ?? false;
        if (!this.restarting) this.config.emitPlaybackEnded();
    };

    private readonly handlePlay = (): void => {
        this.cutWatch.resumed();
        this.rest.woken();
    };

    private readonly handlePause = (): void => {
        this.stopStallCount();
        this.rest.paused();
    };

    private readonly listeners: ReadonlyArray<
        readonly [event: string, listener: EventListener]
    > = [
        ['volumechange', this.handleVolumeChange],
        ['loadstart', () => this.opening.started()],
        ['loadedmetadata', this.handleLoadedMetadata],
        ['timeupdate', this.handleTimeUpdate],
        ['loadeddata', this.clearPlaybackIssue],
        ['play', this.handlePlay],
        ['playing', this.handlePlaying],
        ['seeking', this.handleSeeking],
        ['seeked', this.handleSeeked],
        ['ended', this.handlePlaybackEnded],
        ['waiting', this.startStallCount],
        ['progress', this.handleProgress],
        ['pause', this.handlePause],
        ['emptied', this.stopCounts],
        [FILM_WANTED, this.handleWanted],
    ];

    constructor(private readonly config: HtmlVideoElementSessionConfig) {
        const isFilm = () => config.isFilm?.() === true;
        this.cutWatch = new HtmlVideoCutWatch({
            video: config.video,
            filmUrl: () => this.sourceUrl(),
            playsOn: () => this.playsItself() && !this.jumping && isFilm(),
            letGo: () => this.letGoOfCutFilm(),
            closedInPause: (at) => this.rest.closed(at),
        });
        this.opening = new HtmlVideoOpeningWatch({
            video: config.video,
            filmUrl: () => this.sourceUrl(),
            opens: () => this.attached && !this.played && isFilm(),
            anotherVersion: () => config.anotherVersion?.() ?? false,
            silent: (seconds, readBefore) => this.sayStall(seconds, readBefore),
        });
        // The PC alone: on the phone no download waits in this page.
        const canRest = () =>
            !!window.electron && isFilm() && this.readsItself();
        this.rest = new HtmlVideoRest({
            video: config.video,
            canRest,
            mayRest: () =>
                canRest() &&
                config.video.paused &&
                !this.cutInPause &&
                document.pictureInPictureElement !== config.video,
        });
    }

    /** IDEE-160: a download waits for this film's place ({@link HtmlVideoRest}). */
    placeAwaited(awaited: boolean): void {
        this.rest.placeAwaited(awaited);
    }

    attach(): void {
        if (this.attached) {
            return;
        }
        this.attached = true;
        for (const [event, listener] of this.listeners) {
            this.config.video.addEventListener(event, listener);
        }
        this.config.video.addEventListener(
            'error',
            this.handleNativePlaybackError,
            true
        );
        this.cutWatch.attach();
    }

    /**
     * 3R-SAUT-RELAIS-FERME-AUSSITOT: the audio relay jumped (its seek). Its
     * element, reloaded or let go at once, counts from 0 again, and its own
     * `timeupdate` may never come: the key pressed next reloads it first,
     * which drops its pending events (measured in Electron, 9 Dec 2026,
     * `notes/fenetre-4-travail/saut-relais/sonde.txt`). A film closed before
     * its new place played kept where it was before the keys. The app hears
     * the new second now, as a seek — not playing —, once the film's length
     * is known: a report without one would save an empty length.
     */
    announceJump(): void {
        if (!this.attached) return;
        this.jumping = true;
        this.reportJump();
    }

    private reportJump(): void {
        const report = this.timeReport(false);
        if (!(report.duration > 0 && Number.isFinite(report.duration))) return;
        this.config.emitTimeUpdate(report);
    }

    /** A new film or channel: nothing of it played yet. */
    newPlayback(): void {
        this.played = false;
        this.jumping = false;
        this.restarting = false;
        this.emptied = false;
        this.cutInPause = false;
        this.cutWatch.started();
        this.rest.woken();
        // Its first frame (`playing`) lets its stop be said again.
        this.stopCounts();
    }

    /**
     * 3R-DIAG-SANS-CAUSE-F5 (Hugo, 10 Dec 2026 at 02:07: his copied
     * diagnostic said neither the jump nor where): what the player was doing
     * and where, for the failure it reports. Before its metadata, the
     * element is at 0: the film was asked to start at its resume point.
     */
    moment(): PlaybackMoment {
        const video = this.config.video;
        const report = this.timeReport(false);
        const loading =
            !this.played &&
            video.readyState === HAVE_NOTHING &&
            !this.config.timeline?.();
        return {
            phase: !this.played
                ? PlaybackPhase.Load
                : this.jumping
                  ? PlaybackPhase.Seek
                  : PlaybackPhase.Play,
            positionSeconds: loading
                ? this.config.getStartTime()
                : report.currentTime,
            durationSeconds: report.duration,
            positionBuffered: heldRanges(video.buffered).some(
                ({ start, end }) =>
                    start <= video.currentTime && video.currentTime <= end
            ),
            ...(this.pausedByHand() ? { paused: true as const } : {}),
        };
    }

    /** The element is paused at its end too: nobody paused it. */
    pausedByHand(): boolean {
        const { video } = this.config;
        return this.played && video.paused && !video.ended;
    }

    play(): void {
        const playPromise = this.config.video.play();
        if (playPromise === undefined) {
            return;
        }

        // Autoplay failures are surfaced by the surrounding player UI. Caption
        // state is owned by WebVideoSourceTracks, which tracks the active
        // source engine instead of guessing once when playback starts.
        void playPromise.catch(() => undefined);
    }

    destroy(): void {
        if (!this.attached) {
            return;
        }
        this.attached = false;
        this.stopCounts();
        this.cutWatch.destroy();
        this.rest.woken();
        for (const [event, listener] of this.listeners) {
            this.config.video.removeEventListener(event, listener);
        }
        this.config.video.removeEventListener(
            'error',
            this.handleNativePlaybackError,
            true
        );
    }
}
