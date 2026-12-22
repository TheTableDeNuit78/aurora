import type { AudioRelayOpenResult } from '@iptvnator/shared/interfaces';
import type { PlayerFilmSubtitlesState } from '../player-controls/player-controls.model';
import { WebVideoFilmSubtitles } from '../web-video-support/web-video-film-subtitles';
import { clearNativeVideoSources } from '../web-video-support/web-video-native-source.util';
import {
    type AudioRelayBridge,
    readAudioRelayBridge,
} from './html-video-audio-relay-bridge';
import {
    announcedSoundIsDropped,
    isSoundlessFilm,
    rememberSoundlessFilm,
} from './html-video-audio-relay-sound';
import * as relayElement from './html-video-audio-relay-element';
import { AudioRelayStream } from './html-video-audio-relay-jumps';
import * as noPicture from './html-video-no-picture';

// The player and its tests reach the bridge here.
export {
    type AudioRelayBridge,
    readAudioRelayBridge,
} from './html-video-audio-relay-bridge';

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
 * tell after 3 s of picture without a single byte of sound. Either way the
 * session remembers the film: its next start goes to the relay before the
 * file loads, as a film whose provider announces its sound does
 * (3R-FILM-SANS-SON-UN-DEPART).
 *
 * The relay's stream cannot seek: a jump restarts it at the asked second
 * (a burst once more, after its last jump; a refused one is tried again:
 * {@link AudioRelayStream}), and {@link timeline} tells the controls and
 * the progress where its 0 is.
 * Electron's <video> sees no subtitle track of an MKV or an MP4 either: the
 * relay reads them too, and {@link WebVideoFilmSubtitles} puts them in the
 * subtitle menu while it plays the film.
 */

export interface AudioRelaySourceRequest {
    /** The URL the element was given. */
    readonly url: string;
    readonly mimeType?: string;
    readonly userAgent?: string | null;
    readonly referer?: string | null;
    readonly origin?: string | null;
    /** The sound the provider announces (`eac3`…), when it says one. */
    readonly audioCodec?: string | null;
    /**
     * 3R-DBZ-NAL-3-OCTETS: the picture's NAL length size the provider's
     * scan states; 3 goes to the relay before the file loads, re-wrapped.
     */
    readonly videoNalLengthSize?: number | null;
    /**
     * The film's length measured at a viewing before (the saved position's):
     * the relay's last resort when neither the element nor the probe gives
     * one. Never sent to the main process.
     */
    readonly knownDurationSeconds?: number | null;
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
    /** 3R-ST-FILM-PREFERENCE: the film's subtitles follow « show subtitles ». */
    readonly showCaptions?: () => boolean;
    /** C367 C: the picture could not be converted: today's notice. */
    readonly onPictureFailed?: () => void;
}

interface ActiveRelay {
    readonly token: string;
    readonly url: string;
    readonly bridge: AudioRelayBridge;
    readonly durationSeconds: number;
    offsetSeconds: number;
    readonly convertVideo?: boolean;
    /** 3R-DBZ-NAL-3-OCTETS: its picture re-wrapped. */
    readonly rewrapVideo?: boolean;
}

/**
 * The element was emptied before the bridge answered: what it held then.
 * A refused relay gives the film back at `start`.
 */
interface EmptiedStart {
    readonly bridge: AudioRelayBridge;
    /** The film second the relay starts at. */
    readonly start: number;
    /** The film's length the element read; 0: the relay's own. */
    readonly durationSeconds: number;
    /** C367 C: its picture converted too. */
    readonly convertVideo?: boolean;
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
    /**
     * The relay's stream on the <video>: each load, a refused jump's new
     * tries, a burst of jumps restarted at its first and once more after
     * its last; the player's controls read its burst (C1, C2).
     */
    readonly stream: AudioRelayStream;
    private attached = false;
    /** The subtitles of the relayed film, in the element's subtitle menu. */
    private readonly filmSubtitles: WebVideoFilmSubtitles;
    /** C301 step 2: the menu asked for the film's subtitles. */
    private subtitlesAsked = false;
    /** That ask's relay is opening. */
    private subtitlesAskOpening = false;
    /** The last ask could not open the relay; the film plays as it was. */
    private subtitlesAskFailed = false;
    /** C367 C: one converted picture per film, its watch first. */
    private pictureAttempted = false;
    private readonly pictureWatch: noPicture.HtmlVideoNoPicture;

    private readonly listeners: ReadonlyArray<
        readonly [event: string, listener: EventListener]
    > = [
        ['loadedmetadata', () => this.handleLoadedMetadata()],
        ['loadedmetadata', () => this.watchPicture()],
        ['timeupdate', () => this.handleTimeUpdate()],
        ['error', () => this.handleError()],
    ];

    constructor(private readonly config: HtmlVideoAudioRelayConfig) {
        this.filmSubtitles = new WebVideoFilmSubtitles({
            video: config.video,
            warn: (...args) => this.config.warn?.(...args),
            onListed: () => this.config.onChange(),
            showCaptions: () => this.config.showCaptions?.() === true,
        });
        this.pictureWatch = new noPicture.HtmlVideoNoPicture(config.video, () =>
            this.convertPicture()
        );
        this.stream = new AudioRelayStream(config, () => this.handleError());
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

    /**
     * C329 a: the watched film's provider announces a sound this browser
     * drops — or its file had none Chromium plays earlier this session
     * (3R-FILM-SANS-SON-UN-DEPART) — the relay opens before the file loads,
     * so the sound is there from the first frame, without the 3 s a phone
     * waited. True when it took the film: the caller loads nothing (the
     * element is emptied: the film of before stops at once); a refused relay
     * loads the file as it is. C367 C: a film seen without a picture this
     * session goes to it too, its picture converted, without the watch.
     * 3R-DBZ-NAL-3-OCTETS: and a picture its provider announces with 3-byte
     * NAL lengths, re-wrapped ({@link takeOver}); the watch still follows it.
     */
    openBeforeLoad(): boolean {
        const source = this.source;
        const convertVideo = !!source && noPicture.isNoPictureFilm(source.url);
        if (
            !source ||
            this.attempted ||
            !(
                convertVideo ||
                noPicture.pictureNeedsRewrap(source.videoNalLengthSize) ||
                announcedSoundIsDropped(source.audioCodec, this.config.video) ||
                isSoundlessFilm(source.url)
            )
        )
            return false;
        const bridge = (this.config.bridge ?? readAudioRelayBridge)();
        if (!bridge) return false;
        this.pictureAttempted = convertVideo;
        // Before the load, the element's time and length are the last film's.
        this.emptyAndTakeOver({
            bridge,
            start: Math.max(0, this.config.getStartTime() || 0),
            durationSeconds: 0,
            convertVideo,
        });
        return true;
    }

    /**
     * The element lets go of the file at once — one connection to the
     * provider, no picture left to freeze — and the relay opens.
     */
    private emptyAndTakeOver(emptied: EmptiedStart): void {
        clearNativeVideoSources(this.config.video);
        this.config.video.load();
        void this.takeOver(emptied);
    }

    /** Another source, or none: closes the relay this one ran. */
    reset(): void {
        this.generation += 1;
        this.source = null;
        this.attempted = false;
        this.pictureAttempted = false;
        this.pictureWatch.stop();
        this.silenceCheckFrom = null;
        this.subtitlesAsked = false;
        this.subtitlesAskOpening = false;
        this.subtitlesAskFailed = false;
        // Another film, or none: the film's subtitles forget this one (its
        // relay's choice, what showed), relayed now or not.
        const relayed = this.active !== null;
        this.closeActive(true);
        if (relayed) this.config.onChange();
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

    /**
     * C301 step 2 (`notes/fenetre-1-3dec/sous-titres/ETUDE.md`): what the
     * subtitle menu says of the subtitles inside the film. A film played as
     * it is gets a line to ask for them wherever a bridge reads them — the
     * PC's own relay, or the phone's through its server
     * (3R-TEL-PISTES-SON-SOUS-TITRES-F5); once relayed, « none » when the
     * relay listed none.
     */
    filmSubtitlesState(): PlayerFilmSubtitlesState | null {
        if (!this.source) return null;
        if (this.active) {
            const listed = this.filmSubtitles.listedCount();
            if (listed === 0) return 'none';
            return listed === null && this.subtitlesAsked ? 'loading' : null;
        }
        if (this.subtitlesAskOpening) return 'loading';
        if (!this.subtitleBridge()) return null;
        return this.subtitlesAskFailed ? 'failed' : 'offer';
    }

    /** C291 b: the panel's subtitle delay, on the film's lines too. */
    setFilmSubtitleDelay(seconds: number): void {
        this.filmSubtitles.setDelay(seconds);
    }

    /** A track of the relayed film is the subtitle shown. */
    isFilmSubtitleShowing(): boolean {
        return this.filmSubtitles.hasShowingTrack();
    }

    /**
     * The menu's « Film subtitles »: the film moves to the relay at the
     * second it reached — one connection, the element lets go of its own —
     * and the relay lists its subtitles. A paused film stays paused.
     */
    relayForSubtitles(): void {
        if (!this.source || this.active || this.subtitlesAskOpening) return;
        if (!this.subtitleBridge()) return;
        this.subtitlesAsked = true;
        this.subtitlesAskOpening = true;
        this.subtitlesAskFailed = false;
        this.config.onChange();
        void this.takeOver(undefined, true);
    }

    private subtitleBridge(): AudioRelayBridge | null {
        const bridge = (this.config.bridge ?? readAudioRelayBridge)();
        return typeof bridge?.readAudioRelaySubtitles === 'function'
            ? bridge
            : null;
    }

    /**
     * Restarts the relay at a second of the film — a burst of jumps once
     * more, 400 ms after its last; a refused jump is tried again
     * ({@link AudioRelayStream}); false when not relaying.
     */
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
        // Counts at a burst's first two jumps only (a Play/Pause pressed
        // between them is kept, C2); the next ones find the element let go,
        // paused (AudioRelayStream.jump).
        const resume = !this.config.video.paused;
        active.offsetSeconds = target;
        this.filmSubtitles.setOffset(target);
        this.stream.jump(active, resume);
        this.config.onChange();
        return true;
    }

    private handleLoadedMetadata(): void {
        if (!this.source || this.active || this.attempted) return;
        const tracks = (
            this.config.video as { audioTracks?: { length?: number } }
        ).audioTracks;
        if (tracks && typeof tracks.length === 'number') {
            if (tracks.length === 0) this.takeOverSoundless();
            return;
        }
        this.silenceCheckFrom = this.config.video.currentTime;
    }

    /**
     * 3R-FILM-SANS-SON-UN-DEPART: no sound Chromium plays, at the metadata of
     * a film played as it is. The session, attached before the relay, just
     * put it at its resume point — a relay heard first would let the session
     * write that second on the emptied element, where Chromium keeps it as
     * the start of the next resource, the relay's. Its second and length are
     * read now (load() puts them back to 0 and NaN), then the element lets go
     * of the file before the bridge answers: the film started once, by the
     * relay, where the direct froze 2.8 s and held a second connection.
     */
    private takeOverSoundless(): void {
        const source = this.source;
        const bridge = (this.config.bridge ?? readAudioRelayBridge)();
        if (!source || !bridge) return;
        rememberSoundlessFilm(source.url);
        const place = relayElement.elementPlace(this.config.video);
        this.emptyAndTakeOver({
            bridge,
            start: Math.max(place.start, this.config.getStartTime() || 0),
            durationSeconds: place.durationSeconds,
        });
    }

    /**
     * C367 C (`html-video-no-picture`): each load of the film — as it is, or
     * by the sound's relay — is watched for a picture that never comes. A
     * relay still opening, or refused, is not.
     */
    private watchPicture(): void {
        if (
            this.source &&
            !this.pictureAttempted &&
            (!this.attempted || this.active)
        )
            this.pictureWatch.start();
    }

    /**
     * The film arrives and no frame was decoded: it restarts at the same
     * second by the relay, its picture converted and its sound too — one
     * connection: the sound's relay, if any, stops first. Once per film,
     * and the session remembers it.
     */
    private convertPicture(): void {
        const source = this.source;
        const bridge = (this.config.bridge ?? readAudioRelayBridge)();
        if (!source || !bridge || this.pictureAttempted) return;
        this.pictureAttempted = true;
        noPicture.rememberNoPictureFilm(source.url);
        const place = noPicture.noPictureRestart(
            this.config.video,
            this.timeline(),
            this.config.getStartTime()
        );
        this.closeActive();
        this.emptyAndTakeOver({ bridge, ...place, convertVideo: true });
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
            // Its next start goes to the relay first, as at the metadata.
            if ((this.config.bridge ?? readAudioRelayBridge)())
                rememberSoundlessFilm(this.source.url);
            void this.takeOver();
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
        if (active.convertVideo === true || active.rewrapVideo === true)
            this.config.onPictureFailed?.();
    }

    /**
     * `emptied`: the element let go of the file before the bridge answered
     * ({@link emptyAndTakeOver}) — it holds nothing of the film, and a
     * refused relay gives the file back as it is, at its start second.
     */
    private async takeOver(
        emptied?: EmptiedStart,
        asked = false
    ): Promise<void> {
        const source = this.source;
        const bridge =
            emptied?.bridge ?? (this.config.bridge ?? readAudioRelayBridge)();
        if (!source || !bridge) return;
        this.attempted = true;
        const generation = this.generation;
        // 3R-DBZ-NAL-3-OCTETS: whatever opens it — the sound, the
        // subtitles, the picture itself —, a relay of a picture announced
        // with 3-byte NAL lengths re-wraps it; a converted one needs not.
        const rewrapVideo =
            emptied?.convertVideo !== true &&
            noPicture.pictureNeedsRewrap(source.videoNalLengthSize);
        const pictureAsked = emptied?.convertVideo === true || rewrapVideo;
        const giveBack = () => {
            if (emptied && generation === this.generation) {
                this.restoreSource(source, emptied.start);
                if (pictureAsked) this.config.onPictureFailed?.();
            }
            // The film never left the element: the menu says it failed.
            if (asked && generation === this.generation) {
                this.subtitlesAskOpening = false;
                this.subtitlesAskFailed = true;
                this.config.onChange();
            }
        };

        let result: AudioRelayOpenResult;
        try {
            result = await bridge.openAudioRelay({
                url: source.url,
                userAgent: source.userAgent || null,
                referer: source.referer || null,
                origin: source.origin || null,
                ...(emptied?.convertVideo ? { convertVideo: true } : {}),
                ...(rewrapVideo ? { rewrapVideo: true } : {}),
            });
        } catch (error) {
            this.config.warn?.('Audio relay could not open', error);
            giveBack();
            return;
        }
        if (!result.ok) {
            giveBack();
            return;
        }
        if (generation !== this.generation) {
            void bridge.closeAudioRelay(result.token).catch(() => undefined);
            return;
        }

        const video = this.config.video;
        const place = emptied ?? relayElement.elementPlace(this.config.video);
        const start = place.start;
        const active: ActiveRelay = {
            token: result.token,
            url: result.url,
            bridge,
            durationSeconds: relayElement.relayLength(
                place.durationSeconds,
                result.durationSeconds,
                source.knownDurationSeconds
            ),
            offsetSeconds: start,
            convertVideo: emptied?.convertVideo,
            ...(rewrapVideo ? { rewrapVideo: true } : {}),
        };
        // Read before load(), which pauses the element.
        const play = !asked || !video.paused;
        if (asked) this.subtitlesAskOpening = false;
        this.active = active;
        const readSubtitles = bridge.readAudioRelaySubtitles;
        if (typeof readSubtitles === 'function') {
            this.filmSubtitles.start(result.token, start, (token, after) =>
                readSubtitles.call(bridge, token, after)
            );
        }
        this.stream.load(active, start, play);
        this.config.onChange();
    }

    private restoreSource(
        source: AudioRelaySourceRequest,
        position: number
    ): void {
        const generation = this.generation;
        const isCurrent = () => generation === this.generation;
        relayElement.restoreElementSource(
            this.config.video,
            source,
            position,
            isCurrent
        );
        this.config.play();
    }

    /**
     * Stops the stream's tries and burst, the film's subtitles, and closes
     * the relay. `filmEnds`: see {@link WebVideoFilmSubtitles.stop}.
     */
    private closeActive(filmEnds = false): void {
        this.stream.stop();
        this.filmSubtitles.stop(filmEnds);
        const active = this.active;
        this.active = null;
        if (!active) return;
        void active.bridge.closeAudioRelay(active.token).catch(() => undefined);
    }
}
