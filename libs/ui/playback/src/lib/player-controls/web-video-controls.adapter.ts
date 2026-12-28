import { Injectable, type Signal, computed, signal } from '@angular/core';
import {
    createEmptyControlsState,
    DEFAULT_PLAYER_CAPABILITIES,
    DEFAULT_SPEED_PRESETS,
} from './player-controls-defaults';
import { readPictureBars } from './picture-enlarged';
import {
    applyPictureFormat,
    pictureFormatName,
    pictureRatioOf,
    supportedPictureFormats,
} from './picture-format';
import type {
    PlayerController,
    PlayerControlsCapabilities,
    PlayerControlsCommands,
    PlayerControlsState,
    PlayerDecoding,
    PlayerFilmSubtitlesState,
    PlayerSubtitleStyle,
    PlayerTrack,
} from './player-controls.model';
import {
    DEFAULT_SUBTITLE_STYLE,
    type SubtitleFrameRate,
} from './subtitle-style';
import { followPhoneUpright } from './touch-phone';
import {
    injectSubtitleFallback,
    interfaceLocale,
    nameSubtitleTracks,
} from './subtitle-track-names';
import type { SeriesPlaybackNavigation } from '../portal-inline-player/series-playback-navigation';
import {
    applyTrackSelection,
    applyVideoCurrentTime,
    applyVideoSpeed,
    applyVideoVolume,
    canJumpNowhere,
    hasSeekableRange,
    isVideoStalled,
    jumpInsideLive,
    jumpVideoTowardLive,
    mapVideoStatus,
    normalizeVideoDuration,
    readLiveHeld,
    readVideoDuration,
    readVideoIsLive,
    readVideoVolume,
    slowDryChannel,
    toggleVideoPlay,
    type WebVideoMetadataOptions,
    WEB_VIDEO_EVENTS,
} from './web-video-controls.media-helpers';
import { WebVideoPictureInPictureController } from './web-video-picture-in-picture.controller';

/**
 * Engine-agnostic accessors a web engine injects so the adapter can read/select
 * audio & subtitle tracks without importing hls.js.
 */
export interface WebVideoControlsOptions extends WebVideoMetadataOptions {
    getAudioTracks?: () => PlayerTrack[];
    setAudioTrack?: (id: number) => void | Promise<void>;
    getSubtitleTracks?: () => PlayerTrack[];
    setSubtitleTrack?: (id: number) => void | Promise<void>;
    /** Opens the engine's subtitle file picker; loads + selects the pick. */
    addExternalSubtitleFile?: () => void;
    /** The subtitles inside the film, read by the audio relay (C301). */
    getFilmSubtitles?: () => PlayerFilmSubtitlesState | null;
    loadFilmSubtitles?: () => void;
    /** 3R-TEL-SOUS-TITRES-EMBLEE-F5: the phone's lines, and their choice. */
    getFilmSubtitleLines?: () => PlayerTrack[];
    chooseFilmSubtitle?: (index: number) => void;
    /** A film Android plays, on the phone (4.19). */
    getDecoding?: () => PlayerDecoding;
    /** C416 A: ⚙ opened — the PC reads the film's sounds for the phone. */
    listFilmTracks?: () => void;
    getSubtitleDelay?: () => number;
    setSubtitleDelay?: (seconds: number) => void | Promise<void>;
    /** Runtime gate for the delay UI (e.g. only once a file is loaded). */
    canAdjustSubtitleDelay?: () => boolean;
    /** Idea 19: undefined unless a loaded file is the subtitle shown. */
    getSubtitleFrameRate?: () => SubtitleFrameRate | undefined;
    setSubtitleFrameRate?: (rate: SubtitleFrameRate) => void;
    getSubtitleStyle?: () => PlayerSubtitleStyle;
    setSubtitleStyle?: (style: PlayerSubtitleStyle) => void | Promise<void>;
    getQualityLevels?: () => PlayerTrack[];
    setQualityLevel?: (id: number) => void | Promise<void>;
    isAutoQualityEnabled?: () => boolean;
    /**
     * A source whose element clock does not start at the film's 0, and which
     * the engine moves itself: the audio relay restarts ffmpeg at the asked
     * second, so the element always counts from that jump. Null when the
     * element's own clock is the film's.
     */
    timeline?: () => WebVideoTimeline | null;
    /**
     * A channel no jump moves (Android's player, 4.24): what opens it again,
     * the only way to its present. Null: jumps move it, as in the page.
     */
    toPresent?: () => (() => void) | null;
}

export interface WebVideoTimeline {
    /** The film's second at the element's 0. */
    readonly offsetSeconds: number;
    /** The whole film; the element only knows what it was handed. */
    readonly durationSeconds: number;
    /** Where its resume really started, when not the second asked. */
    readonly resumedSeconds?: number;
    /**
     * Moves the source to an absolute second of the film; `pointed`: a place
     * chosen on the bar, not a step from here (C658 B).
     */
    seek(seconds: number, pointed?: boolean): void;
    /** The source can start nowhere else: its jumps go (C491 A). */
    readonly jumpsBlocked?: boolean;
    /** A burst of jumps holds the element empty until its last restart (C1). */
    readonly restarting?: boolean;
    /** While restarting: whether that restart plays. */
    readonly restartPlays?: boolean;
    /** While restarting: Play/Pause goes to the restart, not the empty element (C2). */
    toggleRestartPlay?(): void;
}

interface WebVideoControlsContext {
    seriesNavigation: Signal<SeriesPlaybackNavigation | null>;
}

/**
 * Can bridge any `<video>`-backed web engine onto the generic
 * {@link PlayerController} contract using only DOM/video APIs.
 */
@Injectable()
export class WebVideoControlsAdapter implements PlayerController {
    private video: HTMLVideoElement | null = null;
    private opts: WebVideoControlsOptions = {};
    private detachFn: (() => void) | null = null;
    private bindingGeneration = 0;
    /** One of `pictureFormats`; a new player starts with the whole picture. */
    private pictureFormat = 'no';
    /** The last format set or measure asked: an older measure is dropped. */
    private pictureAsk = 0;
    private readonly pictureFormats = supportedPictureFormats();
    /**
     * 3R-TEL-FORMAT-COUCHE-SEULEMENT-F1 (Hugo, 22 Dec 2026 at 23:53: « ne pas
     * le faire en vertical juste en horitontal »): held upright, a phone shows
     * the whole picture and offers no format; the one chosen comes back when
     * it lies down.
     */
    private upright = false;

    /** Bumped whenever DOM or engine-specific state must be re-read. */
    private readonly tick = signal(0);
    /** « Sous-titre N » for a nameless track (3R-ST-FILM-NOM-PISTE). */
    private readonly subtitleFallback = injectSubtitleFallback();
    private readonly pictureInPicture = new WebVideoPictureInPictureController(
        () => ({
            generation: this.bindingGeneration,
            video: this.video,
        }),
        () => this.refresh()
    );
    /**
     * Holds the host-supplied series-navigation signal reactively. Storing the
     * signal itself (rather than a one-time snapshot of its value) means updates
     * the host pushes AFTER {@link setContext} are reflected here.
     */
    private readonly seriesNavigationSource = signal<
        Signal<SeriesPlaybackNavigation | null>
    >(signal(null));
    private readonly seriesNavigation = computed(() =>
        this.seriesNavigationSource()()
    );

    readonly capabilities = computed<PlayerControlsCapabilities>(() => {
        this.tick();
        if (!this.video) {
            return DEFAULT_PLAYER_CAPABILITIES;
        }

        const hasAudioTracks =
            typeof this.opts.setAudioTrack === 'function' &&
            (this.opts.getAudioTracks?.().length ?? 0) > 1;
        const hasSubtitles =
            typeof this.opts.setSubtitleTrack === 'function' &&
            (this.opts.getSubtitleTracks?.().length ?? 0) > 0;
        // Manifest-driven: a single-rendition source advertises no selector.
        const hasQualityLevels =
            typeof this.opts.setQualityLevel === 'function' &&
            (this.opts.getQualityLevels?.().length ?? 0) > 1;
        const isLive = readVideoIsLive(this.video, this.opts);
        const pictureInPicture = this.pictureInPicture.snapshot();
        return {
            ...DEFAULT_PLAYER_CAPABILITIES,
            seek: !isLive,
            liveBack:
                isLive && !this.opts.timeline?.() && !this.opts.toPresent?.(),
            volume: true,
            playbackSpeed: true,
            fullscreen: true,
            audioTracks: hasAudioTracks,
            subtitles: hasSubtitles,
            externalSubtitles:
                typeof this.opts.addExternalSubtitleFile === 'function',
            subtitleDelay:
                typeof this.opts.setSubtitleDelay === 'function' &&
                (this.opts.canAdjustSubtitleDelay?.() ?? true),
            subtitleStyle: typeof this.opts.setSubtitleStyle === 'function',
            qualityLevels: hasQualityLevels,
            aspectRatio: !this.upright,
            pictureInPicture: pictureInPicture.supported,
            seriesNavigation: !isLive && this.seriesNavigation() !== null,
        };
    });

    readonly state = computed<PlayerControlsState>(() => {
        this.tick();
        const video = this.video;
        if (!video) {
            return createEmptyControlsState();
        }

        const isLive = readVideoIsLive(video, this.opts);
        const timeline = this.opts.timeline?.() ?? null;
        const duration = normalizeVideoDuration(
            timeline
                ? timeline.durationSeconds
                : readVideoDuration(video, this.opts),
            isLive
        );
        const seriesNav = this.seriesNavigation();
        const seriesNavCapable = !isLive && seriesNav !== null;

        const audioTracks = this.opts.getAudioTracks?.() ?? [];
        const subtitleTracks = nameSubtitleTracks(
            this.opts.getSubtitleTracks?.() ?? [],
            { locale: interfaceLocale(video), fallback: this.subtitleFallback }
        );
        const qualityLevels = this.opts.getQualityLevels?.() ?? [];
        const filmSubtitleLines = this.opts.getFilmSubtitleLines?.() ?? [];
        const pictureInPicture = this.pictureInPicture.snapshot();
        const pictureRatio = pictureRatioOf(video);
        // A timeline seeks by restarting its source, not in the element.
        const canSeek =
            !isLive &&
            (duration ?? 0) > 0 &&
            (timeline !== null || hasSeekableRange(video));
        // C491 A: a film its server lets jump nowhere would land each jump on
        // 0. Its timeline stays a timeline (time left, end time); its jumps go.
        const jumpsBlocked =
            canSeek &&
            (timeline ? !!timeline.jumpsBlocked : canJumpNowhere(video));
        const liveHeld =
            isLive && timeline === null && !this.opts.toPresent?.()
                ? readLiveHeld(video)
                : null;

        return {
            // C1, C2: a burst of jumps holds the element empty until its
            // last restart; that restart, not the element, tells.
            status:
                timeline?.restarting === true
                    ? timeline.restartPlays === true
                        ? 'loading'
                        : 'paused'
                    : mapVideoStatus(video),
            statusMessage: '',
            stalled: isVideoStalled(video),
            positionSeconds: Math.max(
                0,
                (timeline?.offsetSeconds ?? 0) + (video?.currentTime ?? 0)
            ),
            durationSeconds: duration,
            isLive,
            canSeek,
            ...(jumpsBlocked ? { jumpsBlocked } : {}),
            ...(timeline?.resumedSeconds === undefined
                ? {}
                : { resumedSeconds: timeline.resumedSeconds }),
            ...(liveHeld ? { liveHeld } : {}),
            ...this.opts.getDecoding?.(),
            volume: readVideoVolume(video),
            audioTracks,
            subtitleTracks,
            subtitlesEnabled: subtitleTracks.some((track) => track.selected),
            subtitleDelaySeconds: this.opts.getSubtitleDelay?.() ?? 0,
            subtitleFrameRate: this.opts.getSubtitleFrameRate?.(),
            subtitleStyle:
                this.opts.getSubtitleStyle?.() ?? DEFAULT_SUBTITLE_STYLE,
            filmSubtitles: this.opts.getFilmSubtitles?.() ?? null,
            ...(filmSubtitleLines.length ? { filmSubtitleLines } : {}),
            qualityLevels,
            qualityAutoEnabled: this.opts.isAutoQualityEnabled?.() ?? true,
            playbackSpeed: video?.playbackRate ?? 1,
            speedPresets: DEFAULT_SPEED_PRESETS,
            aspectRatio: pictureFormatName(this.pictureFormat),
            aspectPresets: this.pictureFormats,
            ...(pictureRatio ? { pictureRatio } : {}),
            pictureInPictureActive: pictureInPicture.active,
            canPictureInPicture: pictureInPicture.canToggle,
            canPreviousEpisode:
                seriesNavCapable && seriesNav?.canPrevious === true,
            canNextEpisode: seriesNavCapable && seriesNav?.canNext === true,
        };
    });

    readonly commands: PlayerControlsCommands = {
        togglePlay: () => {
            const timeline = this.opts.timeline?.() ?? null;
            if (timeline?.restarting === true && timeline.toggleRestartPlay) {
                timeline.toggleRestartPlay();
                this.refresh();
                return;
            }
            toggleVideoPlay(this.video);
        },
        seekTo: (seconds) => {
            const timeline = this.opts.timeline?.() ?? null;
            if (timeline) {
                if (Number.isFinite(seconds)) timeline.seek(seconds, true);
                return;
            }
            applyVideoCurrentTime(this.video, seconds, () =>
                readVideoDuration(this.video, this.opts)
            );
        },
        seekBy: (delta) => {
            const timeline = this.opts.timeline?.() ?? null;
            if (timeline) {
                if (Number.isFinite(delta)) {
                    timeline.seek(
                        timeline.offsetSeconds +
                            (this.video?.currentTime ?? 0) +
                            delta
                    );
                }
                return;
            }
            if (
                Number.isFinite(delta) &&
                readVideoIsLive(this.video, this.opts)
            ) {
                jumpInsideLive(this.video, delta);
                // The place is read at once: the delay follows it.
                this.refresh();
                return;
            }
            applyVideoCurrentTime(
                this.video,
                (this.video?.currentTime ?? 0) + delta,
                () => readVideoDuration(this.video, this.opts)
            );
        },
        setVolume: (value) => applyVideoVolume(this.video, value),
        setAudioTrack: (id) =>
            applyTrackSelection(this.opts.setAudioTrack, id, () =>
                this.refresh()
            ),
        setSubtitleTrack: (id) =>
            applyTrackSelection(this.opts.setSubtitleTrack, id, () =>
                this.refresh()
            ),
        addExternalSubtitleFile: () => {
            try {
                // The picker refreshes through its own callback once the
                // asynchronous file read lands.
                this.opts.addExternalSubtitleFile?.();
            } catch {
                // A failed picker leaves the current tracks untouched.
            }
        },
        loadFilmSubtitles: () => {
            this.opts.loadFilmSubtitles?.();
            this.refresh();
        },
        chooseFilmSubtitle: (index) => {
            this.opts.chooseFilmSubtitle?.(index);
            this.refresh();
        },
        listFilmTracks: () => this.opts.listFilmTracks?.(),
        setSubtitleDelay: (seconds) =>
            applyTrackSelection(this.opts.setSubtitleDelay, seconds, () =>
                this.refresh()
            ),
        setSubtitleFrameRate: (rate) => {
            this.opts.setSubtitleFrameRate?.(rate);
            this.refresh();
        },
        setSubtitleStyle: (style) =>
            applyTrackSelection(this.opts.setSubtitleStyle, style, () =>
                this.refresh()
            ),
        setQualityLevel: (id) =>
            applyTrackSelection(this.opts.setQualityLevel, id, () =>
                this.refresh()
            ),
        setPlaybackSpeed: (speed) => applyVideoSpeed(this.video, speed),
        setAspectRatio: (value) => {
            const name = pictureFormatName(value);
            if (
                !this.video ||
                !this.pictureFormats.some((format) => format.value === name)
            ) {
                return;
            }
            this.pictureAsk += 1;
            this.pictureFormat = value;
            this.drawPicture(this.video);
            this.refresh();
        },
        measurePictureBars: async () => {
            const ask = (this.pictureAsk += 1);
            const bars = this.video
                ? await readPictureBars(this.video)
                : 'keep';
            return ask === this.pictureAsk ? bars : 'keep';
        },
        togglePictureInPicture: () => this.pictureInPicture.toggle(),
        goToLive: (behindSeconds) => {
            if (!this.video || !readVideoIsLive(this.video, this.opts)) return;
            const toPresent = this.opts.toPresent?.();
            if (toPresent) toPresent();
            else jumpVideoTowardLive(this.video, behindSeconds);
        },
    };

    /** Binds to a `<video>` element and starts maintaining the state signal. */
    attach(video: HTMLVideoElement, opts: WebVideoControlsOptions = {}): void {
        this.detach();
        const generation = this.bindingGeneration;
        this.video = video;
        this.opts = opts;

        const onEvent = (event?: Event) => {
            if (this.video === video && this.bindingGeneration === generation) {
                slowDryChannel(video, event, opts);
                this.drawPicture(video);
                this.refresh();
            }
        };
        for (const eventName of WEB_VIDEO_EVENTS) {
            video.addEventListener(eventName, onEvent);
        }
        // Says it at once, which primes the initial snapshot.
        const stopFollowing = followPhoneUpright((upright) => {
            this.upright = upright;
            onEvent();
        });
        this.detachFn = () => {
            stopFollowing();
            for (const eventName of WEB_VIDEO_EVENTS) {
                video.removeEventListener(eventName, onEvent);
            }
        };
    }

    private drawPicture(video: HTMLVideoElement): void {
        applyPictureFormat(video, this.upright ? 'no' : this.pictureFormat);
    }

    /**
     * Invalidates cached state/capabilities after an engine-specific getter
     * changes without emitting a native media event (for example tracks,
     * corrected duration, or live/VOD classification).
     */
    refresh(): void {
        this.tick.update((value) => value + 1);
    }

    /** Removes listeners and clears the bound element. Idempotent. */
    detach(): void {
        const previousVideo = this.video;
        this.bindingGeneration += 1;
        this.detachFn?.();
        this.detachFn = null;
        this.pictureFormat = 'no';
        this.pictureAsk += 1;
        if (previousVideo) {
            applyPictureFormat(previousVideo, 'no');
        }
        this.video = null;
        this.opts = {};
        this.pictureInPicture.release(previousVideo);
        this.refresh();
    }

    /** Pushes reactive context (series navigation) used for capability gating. */
    setContext(context: WebVideoControlsContext): void {
        this.seriesNavigationSource.set(context.seriesNavigation);
    }
}
