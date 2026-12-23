import type { AudioRelayOpenResult } from '@iptvnator/shared/interfaces';
import type { PlayerFilmSubtitlesState } from '../player-controls/player-controls.model';
import { WebVideoFilmSubtitles } from '../web-video-support/web-video-film-subtitles';
import { clearNativeVideoSources } from '../web-video-support/web-video-native-source.util';
import {
    type AudioRelayBridge,
    readAudioRelayBridge,
} from './html-video-audio-relay-bridge';
import {
    decodedPictureWithoutSound,
    rememberSoundlessFilm,
    soundToKeep,
} from './html-video-audio-relay-sound';
import { RelayCutStream } from './html-video-audio-relay-cut';
import * as relayElement from './html-video-audio-relay-element';
import { AudioRelayStream } from './html-video-audio-relay-jumps';
import {
    relayBeforeLoad,
    relaySoundTrack,
} from './html-video-audio-relay-start';
import { filmPayload, RelayFilmAudio } from './html-video-audio-relay-tracks';
import * as noPicture from './html-video-no-picture';
import type {
    ActiveRelay,
    AudioRelaySourceRequest,
    EmptiedStart,
    HtmlVideoAudioRelayConfig,
} from './html-video-audio-relay.types';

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

export type {
    AudioRelaySourceRequest,
    HtmlVideoAudioRelayConfig,
} from './html-video-audio-relay.types';

/** Seconds of picture without a byte of sound before the relay steps in. */
export const AUDIO_RELAY_SILENCE_SECONDS = 3;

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
    readonly filmSubtitles: WebVideoFilmSubtitles;
    /** C301 step 2: the menu asked for the film's subtitles. */
    private subtitlesAsked = false;
    /** That ask's relay is opening. */
    private subtitlesAskOpening = false;
    /** The last ask could not open the relay; the film plays as it was. */
    private subtitlesAskFailed = false;
    /** C367 C: one converted picture per film, its watch first. */
    private pictureAttempted = false;
    private readonly pictureWatch: noPicture.HtmlVideoNoPicture;
    /**
     * C416 A: the film's sound tracks the PC reads for the phone — the
     * « Language » menu (`menu`), ⚙'s ask (`list`) and the choice (`select`).
     */
    readonly filmAudio: RelayFilmAudio;
    /** A relay is opening: a sound chosen meanwhile would open another. */
    private opening = false;
    /** Its stream cut short of the film (3R-TEL-REPRISE-1MIN-F4). */
    private readonly cut = new RelayCutStream();
    /**
     * At the element's `ended`: true when the relay's stream was cut short
     * of the film and restarts where it was, at once or once the account has
     * a place ({@link resumeCut}) — the film did not end
     * ({@link RelayCutStream.restart}).
     */
    readonly restartCutStream = (): boolean =>
        this.cut.restart(this, this.config, this.source?.url);
    /** The cut told by `onCut`, restarted; false: nothing to restart. */
    readonly resumeCut = (): boolean => this.cut.resume(this);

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
        this.filmAudio = new RelayFilmAudio({
            video: config.video,
            film: () => (this.source ? filmPayload(this.source) : null),
            relayed: () => this.active,
            opening: () => this.opening,
            bridge: () => (this.config.bridge ?? readAudioRelayBridge)(),
            seek: (seconds) => this.seek(seconds),
            takeOver: () => this.takeOver(undefined, 'audio'),
            onChange: () => this.config.onChange(),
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
        this.filmAudio.reset(source.url);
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
     * C423 B: on the phone, a film with a sound wanted for it opens the relay
     * too — its opening lists the film's sounds: the wanted one plays from
     * the first frame; the film's first wanted, the file goes back as it is.
     */
    openBeforeLoad(): boolean {
        const source = this.source;
        if (!source || this.attempted) return false;
        const why = relayBeforeLoad(
            source,
            this.config.video,
            this.filmAudio.choice,
            this.config.wantedSound?.()
        );
        if (!why) return false;
        const bridge = (this.config.bridge ?? readAudioRelayBridge)();
        if (!bridge) return false;
        this.pictureAttempted = why.convertVideo;
        // Before the load, the element's time and length are the last film's.
        this.emptyAndTakeOver({
            bridge,
            start: Math.max(0, this.config.getStartTime() || 0),
            durationSeconds: 0,
            near: true,
            ...why,
        });
        return true;
    }

    /**
     * The element lets go of the file at once — one connection to the
     * provider, no picture left to freeze — and the relay opens.
     */
    private emptyAndTakeOver(emptied: EmptiedStart): void {
        clearNativeVideoSources(this.config.video);
        relayElement.loadElement(this.config.video);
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
        this.opening = false;
        this.filmAudio.reset(null);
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

    timeline(): relayElement.RelayTimeline | null {
        return relayElement.relayTimeline(this.active);
    }

    /**
     * C301 step 2 (`notes/fenetre-1-3dec/sous-titres/ETUDE.md`): what the
     * subtitle menu says of the subtitles inside the film. A film played as
     * it is gets a line to ask for them wherever a bridge reads them — the
     * PC's own relay, or the phone's through its server
     * (3R-TEL-PISTES-SON-SOUS-TITRES-F5); once relayed, « none » when the
     * relay listed none — « pictures » when the film has only those, which
     * nothing here shows (3R-MENU-SOUS-TITRES-EN-IMAGE).
     * 3R-TEL-LANGUES-SOUS-TITRES-DIRECT-F5: while the PC reads them for ⚙, or
     * a relay opens, « loading » — they come by themselves (Hugo:
     * « directement »), and a touch would do nothing.
     */
    filmSubtitlesState(): PlayerFilmSubtitlesState | null {
        if (!this.source) return null;
        if (this.active) {
            const listed = this.filmSubtitles.listedCount();
            if (listed === 0) return this.filmSubtitles.noSubtitleState();
            return listed === null && this.subtitlesAsked ? 'loading' : null;
        }
        if (this.subtitlesAskOpening) return 'loading';
        if (!this.subtitleBridge()) return null;
        // 3R-TEL-SOUS-TITRES-EMBLEE-F5: the PC read none — nothing to ask.
        const known = this.filmAudio.filmSubtitles();
        if (known?.length === 0) return this.filmAudio.noSubtitleState();
        if (!known && (this.opening || this.filmAudio.reading()))
            return 'loading';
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
     * 3R-TEL-SOUS-TITRES-EMBLEE-F5: `index`, a line ⚙ named before the
     * relay (the film's `-map 0:s:N`), shows as soon as they are listed.
     */
    relayForSubtitles(index: number | null = null): void {
        // Any relay opening (a language chosen, a sound or a picture the
        // phone lacks): it lists the subtitles too; a second would double.
        if (!this.source || this.active || this.opening) return;
        if (!this.subtitleBridge()) return;
        this.filmSubtitles.want(index);
        this.filmAudio.wantSubtitle(index);
        this.subtitlesAsked = true;
        this.subtitlesAskOpening = true;
        this.subtitlesAskFailed = false;
        this.config.onChange();
        void this.takeOver(undefined, 'subtitles');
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
     * ({@link AudioRelayStream}); false when not relaying. `resume`: whether
     * it plays on there — by default, whether it plays now, which counts at
     * a burst's first two jumps only (a Play/Pause pressed between them is
     * kept, C2; the next ones find the element let go, paused:
     * AudioRelayStream.jump); true at a cut stream's restart, the element
     * then paused at its end (3R-TEL-REPRISE-1MIN-F4, {@link RelayCutStream}).
     * `pointed`: a place chosen on the bar; far enough, it may start on the
     * keyframe before it (C658 B). Every other restart is exact.
     */
    seek(
        seconds: number,
        resume = !this.config.video.paused,
        pointed = false
    ): boolean {
        const active = this.active;
        if (!active) return false;
        if (!Number.isFinite(seconds)) return true;
        const target = relayElement.relaySeekTarget(
            seconds,
            active.durationSeconds
        );
        const { video } = this.config;
        const jump = target - (active.offsetSeconds + video.currentTime);
        active.near =
            pointed &&
            Math.abs(jump) > relayElement.RELAY_NEAR_JUMP_SECONDS &&
            relayElement.canStartNear(video, active.bridge);
        this.startsAt(active, target);
        this.stream.jump(active, resume);
        this.config.onChange();
        return true;
    }

    /** The film's second at the element's 0: its clock, its subtitles. */
    private startsAt(active: ActiveRelay, second: number): void {
        active.offsetSeconds = second;
        this.filmSubtitles.setOffset(second);
    }

    /**
     * C658 B: a stream asked near a second says where it starts, with its
     * metadata — before its first picture, and any time told of it.
     */
    private readStart(active: ActiveRelay): void {
        const said = active.near && relayElement.relayStartSaid(this.config.video);
        if (typeof said !== 'number' || said === active.offsetSeconds) return;
        this.startsAt(active, said);
        this.config.onChange();
    }

    private handleLoadedMetadata(): void {
        if (this.active) this.readStart(this.active);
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
            near: true,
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
        if (decodedPictureWithoutSound(video)) {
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
     * mute but playing, at the second it had reached — unless its server
     * lets no connection in (3R-SAUT-BLOQUE-RELAIS-F4: the player says so).
     */
    private handleError(): void {
        const active = this.active;
        const source = this.source;
        if (!active || !source) return;
        const position = active.offsetSeconds + this.config.video.currentTime;
        this.config.warn?.('Audio relay failed; playing the source as is');
        this.closeActive();
        this.config.onChange();
        this.restoreSource(source, position, active);
    }

    /**
     * `emptied`: the element let go of the file before the bridge answered
     * ({@link emptyAndTakeOver}) — it holds nothing of the film, and a
     * refused relay gives the file back as it is, at its start second.
     */
    private async takeOver(
        emptied?: EmptiedStart,
        ask: 'subtitles' | 'audio' | false = false
    ): Promise<boolean> {
        const source = this.source;
        const bridge =
            emptied?.bridge ?? (this.config.bridge ?? readAudioRelayBridge)();
        if (!source || !bridge) return false;
        this.attempted = true;
        this.opening = true;
        const generation = this.generation;
        // 3R-DBZ-NAL-3-OCTETS: whatever opens it — the sound, the
        // subtitles, the picture itself —, a relay of a picture announced
        // with 3-byte NAL lengths re-wraps it; a converted one needs not.
        const rewrapVideo =
            emptied?.convertVideo !== true &&
            noPicture.pictureNeedsRewrap(source.videoNalLengthSize);
        const pictureAsked = emptied?.convertVideo === true || rewrapVideo;
        const giveBack = () => {
            if (generation !== this.generation) return false;
            this.opening = false;
            // C423 B: refused, the film plays as it did before; its watch
            // for a sound it cannot play goes on.
            if (emptied?.forSound) this.attempted = false;
            if (emptied) {
                this.restoreSource(source, emptied.start);
                if (pictureAsked) this.config.onPictureFailed?.();
            }
            // The film never left the element: the menu says it failed.
            if (ask === 'subtitles') {
                this.subtitlesAskOpening = false;
                this.subtitlesAskFailed = true;
                // The line chosen is not shown: none stays checked.
                this.filmSubtitles.want(null);
                this.filmAudio.wantSubtitle(null);
            }
            this.config.onChange();
            return false;
        };

        let result: AudioRelayOpenResult;
        try {
            result = await bridge.openAudioRelay({
                ...filmPayload(source),
                ...(emptied?.convertVideo ? { convertVideo: true } : {}),
                ...(rewrapVideo ? { rewrapVideo: true } : {}),
            });
        } catch (error) {
            this.config.warn?.('Audio relay could not open', error);
            return giveBack();
        }
        if (!result.ok) return giveBack();
        if (generation !== this.generation) {
            void bridge.closeAudioRelay(result.token).catch(() => undefined);
            return false;
        }
        const track = relaySoundTrack(
            this.filmAudio.choice,
            this.config.video,
            result.audioTracks,
            this.config.wantedSound?.()
        );
        if (result.audioTracks) this.filmAudio.take(result.audioTracks);
        // 3R-TEL-SOUS-TITRES-EMBLEE-F5: ⚙ names them without asking again.
        this.filmAudio.takeSubtitles(result);
        if (emptied?.forSound && track === 0) {
            // C423 B: the film's first is the one wanted (or none is found):
            // the relay closes before its stream — ffmpeg never ran — and the
            // file plays as it is, its sounds kept for ⚙ (no second read).
            void bridge.closeAudioRelay(result.token).catch(() => undefined);
            return giveBack();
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
            near: !!emptied?.near && relayElement.canStartNear(video, bridge),
            convertVideo: emptied?.convertVideo,
            ...(rewrapVideo ? { rewrapVideo: true } : {}),
            // C416 A: the sound chosen on the phone, alone; C423 B: else the
            // one wanted for the film, from its first frame.
            ...(track > 0 ? { audioTrack: track } : {}),
            ...soundToKeep(source, video, result.audioCodecs),
        };
        // Read before load(), which pauses the element.
        const play = !ask || !video.paused;
        // Whatever opened it, the relay lists the film's subtitles below.
        this.subtitlesAskOpening = false;
        this.opening = false;
        this.active = active;
        const read = bridge.readAudioRelaySubtitles?.bind(bridge);
        if (read) {
            this.filmSubtitles.start(result.token, start, read, result.url);
        }
        this.stream.load(active, start, play);
        this.config.onChange();
        return true;
    }

    /** `failed`: the relay that failed ({@link relayElement.giveFilmBack}). */
    private restoreSource(
        source: AudioRelaySourceRequest,
        position: number,
        failed?: ActiveRelay
    ): void {
        const generation = this.generation;
        relayElement.giveFilmBack(
            this.config,
            source,
            position,
            () => generation === this.generation,
            failed
        );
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
