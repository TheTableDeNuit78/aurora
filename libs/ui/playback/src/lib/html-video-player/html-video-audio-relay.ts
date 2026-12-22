import type {
    AudioRelayOpenPayload,
    AudioRelayOpenResult,
    AudioRelaySubtitlesUpdate,
} from '@iptvnator/shared/interfaces';
import { WebVideoFilmSubtitles } from '../web-video-support/web-video-film-subtitles';
import { setNativeVideoSource } from '../web-video-support/web-video-native-source.util';

/**
 * Gives sound to a film or an episode Chromium plays mute.
 *
 * Hugo, 17 Nov 2026 at 20:33: « pour certain film/serie je n'ai psa de son
 * […] dans l'ancien projet j'avais un convertisseur pour ca et j'avais le son
 * direct quand je clique et pas quelques secondes apres ». Chromium's demuxer
 * drops an AC-3, E-AC-3 or DTS track without an error, so the picture plays
 * and the sound never comes. With Blink's `AudioVideoTracks` feature (set on
 * Aurora's window), `video.audioTracks` is empty at `loadedmetadata` — 4 ms
 * after the metadata, measured in Electron 43.8.7 — and the film moves at
 * once to the main process's relay: same picture, sound in AAC, playing in
 * about 0.2 s. Without the feature (another host), the decoded byte counters
 * tell after 3 s of picture without a single byte of sound.
 *
 * The relay's stream cannot seek: a jump restarts it at the asked second,
 * and {@link timeline} tells the controls and the progress where its 0 is.
 * Electron's <video> sees no subtitle track of an MKV or an MP4 either: the
 * relay reads them too, and {@link WebVideoFilmSubtitles} puts them in the
 * subtitle menu while it plays the film.
 */

export interface AudioRelayBridge {
    openAudioRelay(
        payload: AudioRelayOpenPayload
    ): Promise<AudioRelayOpenResult>;
    closeAudioRelay(token: string): Promise<void>;
    /** The film's subtitle lines since `after`; missing in older preloads. */
    readAudioRelaySubtitles?: (
        token: string,
        after: number
    ) => Promise<AudioRelaySubtitlesUpdate | null>;
}

/** The Electron bridge, or null on the web build and in older preloads. */
export function readAudioRelayBridge(): AudioRelayBridge | null {
    const api =
        typeof window === 'undefined'
            ? undefined
            : (window as { electron?: Partial<AudioRelayBridge> }).electron;
    const open = api?.openAudioRelay;
    const close = api?.closeAudioRelay;
    if (typeof open !== 'function' || typeof close !== 'function') {
        return null;
    }
    const bridge: AudioRelayBridge = {
        openAudioRelay: (payload) => open.call(api, payload),
        closeAudioRelay: (token) => close.call(api, token),
    };
    const read = api?.readAudioRelaySubtitles;
    if (typeof read === 'function') {
        bridge.readAudioRelaySubtitles = (token, after) =>
            read.call(api, token, after);
    }
    return bridge;
}

export interface AudioRelaySourceRequest {
    /** The URL the element was given. */
    readonly url: string;
    readonly mimeType?: string;
    readonly userAgent?: string | null;
    readonly referer?: string | null;
    readonly origin?: string | null;
}

export interface HtmlVideoAudioRelayConfig {
    readonly video: HTMLVideoElement;
    /** Resume point of the film being started. */
    readonly getStartTime: () => number;
    /** The relay took over, jumped or let go: the controls re-read. */
    readonly onChange: () => void;
    readonly play: () => void;
    readonly bridge?: () => AudioRelayBridge | null;
    readonly warn?: (...args: unknown[]) => void;
}

interface ActiveRelay {
    readonly token: string;
    readonly url: string;
    readonly bridge: AudioRelayBridge;
    readonly durationSeconds: number;
    offsetSeconds: number;
}

/** Seconds of picture without a byte of sound before the relay steps in. */
export const AUDIO_RELAY_SILENCE_SECONDS = 3;

interface DecodedByteCounters {
    readonly webkitAudioDecodedByteCount?: number;
    readonly webkitVideoDecodedByteCount?: number;
}

export class HtmlVideoAudioRelay {
    private source: AudioRelaySourceRequest | null = null;
    private active: ActiveRelay | null = null;
    /** One relay per film: a failed one leaves the film as it was. */
    private attempted = false;
    private silenceCheckFrom: number | null = null;
    private generation = 0;
    /** Each relay <source> set by {@link load}; an older one's error is stale. */
    private loadId = 0;
    private attached = false;
    /** The subtitles of the relayed film, in the element's subtitle menu. */
    private readonly filmSubtitles: WebVideoFilmSubtitles;

    private readonly listeners: ReadonlyArray<
        readonly [event: string, listener: EventListener]
    > = [
        ['loadedmetadata', () => this.handleLoadedMetadata()],
        ['timeupdate', () => this.handleTimeUpdate()],
        ['error', () => this.handleError()],
    ];

    constructor(private readonly config: HtmlVideoAudioRelayConfig) {
        this.filmSubtitles = new WebVideoFilmSubtitles({
            video: config.video,
            warn: (...args) => this.config.warn?.(...args),
        });
    }

    attach(): void {
        if (this.attached) return;
        this.attached = true;
        for (const [event, listener] of this.listeners) {
            this.config.video.addEventListener(event, listener);
        }
    }

    /** A film or an episode just went to the element as it is. */
    watch(source: AudioRelaySourceRequest): void {
        this.reset();
        this.source = source;
    }

    /** Another source, or none: closes the relay this one ran. */
    reset(): void {
        this.generation += 1;
        this.source = null;
        this.attempted = false;
        this.silenceCheckFrom = null;
        if (this.active) {
            this.closeActive();
            this.config.onChange();
        }
    }

    destroy(): void {
        this.reset();
        if (!this.attached) return;
        this.attached = false;
        for (const [event, listener] of this.listeners) {
            this.config.video.removeEventListener(event, listener);
        }
    }

    get isActive(): boolean {
        return this.active !== null;
    }

    timeline(): { offsetSeconds: number; durationSeconds: number } | null {
        const active = this.active;
        return active
            ? {
                  offsetSeconds: active.offsetSeconds,
                  durationSeconds: active.durationSeconds,
              }
            : null;
    }

    /** Restarts the relay at a second of the film; false when not relaying. */
    seek(seconds: number): boolean {
        const active = this.active;
        if (!active) return false;
        if (!Number.isFinite(seconds)) return true;
        // At the very end ffmpeg has nothing left to write.
        const last =
            active.durationSeconds > 1
                ? active.durationSeconds - 1
                : Number.POSITIVE_INFINITY;
        const target = Math.max(0, Math.min(seconds, last));
        const resume = !this.config.video.paused;
        active.offsetSeconds = target;
        this.filmSubtitles.setOffset(target);
        this.load(active, target, resume);
        this.config.onChange();
        return true;
    }

    private handleLoadedMetadata(): void {
        if (!this.source || this.active || this.attempted) return;
        const tracks = (
            this.config.video as { audioTracks?: { length?: number } }
        ).audioTracks;
        if (tracks && typeof tracks.length === 'number') {
            if (tracks.length === 0) {
                // Not played yet: the session just put it at the resume point.
                void this.takeOver(true);
            }
            return;
        }
        this.silenceCheckFrom = this.config.video.currentTime;
    }

    private handleTimeUpdate(): void {
        if (
            this.silenceCheckFrom === null ||
            !this.source ||
            this.active ||
            this.attempted
        ) {
            return;
        }
        const video = this.config.video;
        if (
            video.currentTime - this.silenceCheckFrom <
            AUDIO_RELAY_SILENCE_SECONDS
        ) {
            return;
        }
        this.silenceCheckFrom = null;
        const counters = video as DecodedByteCounters;
        if (
            counters.webkitAudioDecodedByteCount === 0 &&
            (counters.webkitVideoDecodedByteCount ?? 0) > 0
        ) {
            void this.takeOver(false);
        }
    }

    /**
     * The relay could not read the source (a header the panel wants, its
     * connection limit…) — an error on its <source> — or its stream broke
     * while playing — an error on the element: the film goes back as it was,
     * mute but playing, at the second it had reached.
     */
    private handleError(): void {
        const active = this.active;
        const source = this.source;
        if (!active || !source) return;
        const position = active.offsetSeconds + this.config.video.currentTime;
        this.config.warn?.('Audio relay failed; playing the source as is');
        this.closeActive();
        this.config.onChange();
        this.restoreSource(source, position);
    }

    private async takeOver(beforeFirstFrame: boolean): Promise<void> {
        const source = this.source;
        const bridge = (this.config.bridge ?? readAudioRelayBridge)();
        if (!source || !bridge) return;
        this.attempted = true;
        const generation = this.generation;

        let result: AudioRelayOpenResult;
        try {
            result = await bridge.openAudioRelay({
                url: source.url,
                userAgent: source.userAgent || null,
                referer: source.referer || null,
                origin: source.origin || null,
            });
        } catch (error) {
            this.config.warn?.('Audio relay could not open', error);
            return;
        }
        if (!result.ok) return;
        if (generation !== this.generation) {
            void bridge.closeAudioRelay(result.token).catch(() => undefined);
            return;
        }

        const video = this.config.video;
        const reached = Number.isFinite(video.currentTime)
            ? video.currentTime
            : 0;
        const start = beforeFirstFrame
            ? Math.max(reached, this.config.getStartTime() || 0)
            : reached;
        const active: ActiveRelay = {
            token: result.token,
            url: result.url,
            bridge,
            durationSeconds:
                Number.isFinite(video.duration) && video.duration > 0
                    ? video.duration
                    : 0,
            offsetSeconds: start,
        };
        this.active = active;
        const readSubtitles = bridge.readAudioRelaySubtitles;
        if (typeof readSubtitles === 'function') {
            this.filmSubtitles.start(result.token, start, (token, after) =>
                readSubtitles.call(bridge, token, after)
            );
        }
        this.load(active, start, true);
        this.config.onChange();
    }

    private load(active: ActiveRelay, start: number, play: boolean): void {
        const video = this.config.video;
        // load() puts the rate back to its default.
        const rate = video.playbackRate;
        setNativeVideoSource(
            video,
            `${active.url}?start=${encodeURIComponent(String(start))}`,
            'video/mp4'
        );
        // A <source> that cannot load raises its error on itself, never on
        // the element, whose `error` stays null (measured in Electron 43.8.7
        // on 17 Nov 2026, `notes/mesures-hooks/sonde-son/sonde-502.cjs`):
        // listening on the element alone left the film black at 0:00.
        const loadId = ++this.loadId;
        video.lastElementChild?.addEventListener(
            'error',
            () => {
                // A jump replaced this <source>: its failure is not the film's.
                if (loadId === this.loadId) this.handleError();
            },
            { once: true }
        );
        video.load();
        video.playbackRate = rate;
        if (play) this.config.play();
    }

    private restoreSource(
        source: AudioRelaySourceRequest,
        position: number
    ): void {
        const video = this.config.video;
        const generation = this.generation;
        const resume = () => {
            video.removeEventListener('loadedmetadata', resume);
            if (generation !== this.generation || position <= 0) return;
            try {
                video.currentTime = position;
            } catch {
                // A source changing under the write keeps its own start.
            }
        };
        video.addEventListener('loadedmetadata', resume);
        setNativeVideoSource(video, source.url, source.mimeType);
        video.load();
        this.config.play();
    }

    private closeActive(): void {
        this.filmSubtitles.stop();
        const active = this.active;
        this.active = null;
        if (!active) return;
        void active.bridge.closeAudioRelay(active.token).catch(() => undefined);
    }
}
