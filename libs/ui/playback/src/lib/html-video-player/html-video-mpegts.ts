import { inject } from '@angular/core';
import mpegts from 'mpegts.js';
import type { PlaybackDiagnostic } from '@iptvnator/playback/util';
import type { PhoneFilms } from '../phone-player/phone-films';
import { secondsPlayed } from '../web-video-support/hls-fatal-recovery';
import {
    CLOSED_FOR_GOOD,
    MpegTsLiveRecovery,
    NOTHING_RECEIVED,
} from '../web-video-support/mpegts-live-recovery';
import { LongPause } from '../web-video-support/long-pause';
import { PausedCut } from '../web-video-support/paused-cut';
import type { AskPlaceBeforeRestart } from '../web-video-support/place-before-restart';
import { SilentStream } from '../web-video-support/silent-stream';
import { TsAhead } from '../web-video-support/ts-ahead';
import { TsWorker } from '../web-video-support/ts-worker';
import { relayClosing } from './html-video-audio-relay-bridge';
import {
    forgetSoundlessFilm,
    isSoundlessFilm,
    rememberSoundlessFilm,
} from './html-video-audio-relay-sound';
import { type ListedSound, streamTableTold } from './html-video-list-sound';
import {
    isDroppedSound,
    type LiveSoundRelay,
    type ToldSound,
    watchDroppedSound,
} from './html-video-live-sound';
import {
    isNoPictureFilm,
    noPictureNotice,
    rememberNoPictureFilm,
} from './html-video-no-picture';
import { emitMpegTsPlaybackError } from './html-video-player-diagnostics';

export interface HtmlVideoMpegTsConfig {
    /** The element, read when a channel starts (a static view child). */
    readonly video: () => HTMLVideoElement;
    readonly isLive: () => boolean;
    readonly play: () => void;
    readonly emitPlaybackIssue: (issue: PlaybackDiagnostic) => void;
    /** A cut or closed channel starts again on the same URL (C96-2 B). */
    readonly onReconnecting?: () => void;
    /** The question before each restart, read when a channel starts. */
    readonly askPlace?: () => AskPlaceBeforeRestart | null;
    /** Another version may follow a channel that sends nothing. */
    readonly anotherVersion?: () => boolean;
    /** Somebody paused what was playing ({@link PausedCut}). */
    readonly paused: () => boolean;
    /**
     * A channel gives its place up: cut in pause, until « Lecture »; closed by
     * us because it sent nothing any more (`silent`), until it opens again.
     */
    readonly onHeld?: (why?: 'silent') => void;
    /** An empty answer the element will never say itself. */
    readonly onAnsweredEmpty?: () => void;
    /** Reads a channel whose sound the browser drops, in its place. */
    readonly liveSound?: LiveSoundRelay;
    /**
     * The channel may have a `.ts`, for a list played without its sound or
     * its picture. False: it stays on its list.
     */
    readonly playTs?: (sound: ListedSound) => boolean | undefined;
    /** The phone app's own player, asked first for what plays mute here. */
    readonly phone?: () => Pick<
        PhoneFilms,
        'isThere' | 'mayTake' | 'playWhole' | 'changedHands' | 'takesBack'
    >;
    /**
     * A programme watched again, or a film, plays without its sound or its
     * picture. False: no relay takes it.
     */
    readonly relayFile?: (url: string) => boolean;
}

/**
 * 5-TS-DEMANDE-DES-LE-DEPART-F5: how long the element has to say an empty
 * answer itself. Asked for at once, that answer can end before the element's
 * media source is open: mpegts.js then has nothing to end, and the element
 * waits for ever without an error. Its own error takes a few ms.
 */
const EMPTY_ANSWER_SAID_MS = 50;

/**
 * The HTML5 player's mpegts.js engine for a raw `.ts` stream. mpegts.js
 * reconnects only a file of known size: a live channel that played and that
 * the provider then cuts or closes starts again on a new engine (H26-5-1b,
 * {@link MpegTsLiveRecovery}); one that never played shows the panel. Built
 * in the player's injection context.
 */
export class HtmlVideoMpegTs {
    /** The engine playing now; null between channels. */
    player: mpegts.Player | null = null;
    /** What the button's press asked for already. */
    private readonly ahead = inject(TsAhead);
    /** Where mpegts.js cuts the stream up, off the UI thread. */
    private readonly worker = inject(TsWorker);
    private recovery: MpegTsLiveRecovery | null = null;
    private longPause: LongPause | null = null;
    private silence: SilentStream | null = null;
    /** See {@link hasShown}. */
    private shown = false;
    /** See {@link answeredEmpty}. */
    private endedEmpty = false;
    private emptyTimer: ReturnType<typeof setTimeout> | undefined;
    private unwatchSound: (() => void) | null = null;
    /** The engine is about to go: what it still says is not the channel's. */
    private replacing = false;
    /** See {@link convert}: asked once already for the source playing now. */
    private converted = false;

    constructor(private readonly config: HtmlVideoMpegTsConfig) {}

    /**
     * 3R-VERSIONS-CHAINE-VIDE-TS-F4: the server answered the engine playing
     * now and closed without a picture (a dead channel's 200 of no byte).
     * mpegts.js ends its empty media source: the element's error that follows
     * tells neither the answer nor its status.
     */
    get answeredEmpty(): boolean {
        return this.endedEmpty;
    }

    /** Plays `url`; `beforeLoad` runs between media attachment and loading. */
    start(url: string, beforeLoad?: () => void): void {
        this.stop();
        this.shown = false;
        this.converted = false;
        this.recovery = new MpegTsLiveRecovery({
            isLive: () => this.config.isLive(),
            restart: () => {
                this.destroyEngine();
                this.startEngine(url);
            },
            secondsPlayed: () => secondsPlayed(this.config.video()),
            quietMs: () => this.silence?.quietMs ?? 0,
            onReconnecting: () => this.config.onReconnecting?.(),
            askPlace: this.config.askPlace?.(),
            pausedCut: new PausedCut(this.config),
        });
        // Back from Android's player, whose place may count a moment yet:
        // refused or cut, it played here before.
        if (this.config.phone?.().changedHands()) this.recovery.markPlaying();
        this.longPause = new LongPause(this.config.video(), () =>
            this.recovery?.rest(
                () => this.player?.unload(),
                () =>
                    emitMpegTsPlaybackError(
                        url,
                        CLOSED_FOR_GOOD,
                        this.config.emitPlaybackIssue,
                        this.player?.mediaInfo
                    )
            )
        );
        const begin = () => {
            // Known to be mute this session: no connection opened for nothing.
            if (isSoundlessFilm(url) && this.canRelay())
                this.relay(url, beforeLoad);
            else this.startEngine(url, beforeLoad);
        };
        // What played before by a relay is over first: the account may have
        // one place. Another source chosen since: this one never starts.
        const { recovery } = this;
        const closing = relayClosing();
        if (!closing) return begin();
        void closing.then(() => {
            if (this.recovery === recovery) begin();
        });
    }

    /** Another source, or none: the engine goes and no restart waits. */
    stop(): void {
        this.longPause?.stop();
        this.longPause = null;
        this.recovery?.dispose();
        this.recovery = null;
        this.destroyEngine();
        this.config.liveSound?.close();
    }

    private canRelay(): boolean {
        return this.config.isLive() && !!this.config.liveSound?.available;
    }

    /**
     * DEFAUT-CHAINE-SON-AC3-F7: the channel goes on from its relay. Opening it
     * connects nobody; the engine that reads it does, the one before it gone:
     * the account may have one place. No relay: the channel stays as it was.
     */
    private relay(url: string, beforeLoad?: () => void): void {
        const { recovery } = this;
        const converts = isNoPictureFilm(url);
        void this.config.liveSound?.open(url, converts).then((opened) => {
            // Another channel, or none, came since; or it was cut, and its
            // restart, on its way, reads the relay.
            if (this.recovery !== recovery || recovery?.inCharge) return;
            if (!opened && this.player) {
                if (converts) this.sayNoPicture(url);
                return;
            }
            this.destroyEngine();
            this.startEngine(url, beforeLoad);
        });
    }

    /**
     * DEFAUT-CHAINE-ENTRELACEE-MUETTE-F6: an MPEG-2 picture, which mpegts.js
     * leaves out without a word: black for ever, its sound alone. Its relay
     * converts it. The first time, whatever that relay gave before: known from
     * an earlier start, it may only have been refused the place of the channel
     * before, just given back. Then as {@link canRelay}, or never again.
     */
    private convert(url: string): void {
        const { recovery } = this;
        const { liveSound, phone, relayFile } = this.config;
        const live = this.config.isLive();
        const relays = this.converted ? this.canRelay() : liveSound?.reachable;
        this.converted = true;
        rememberNoPictureFilm(url);
        rememberSoundlessFilm(url);
        if (live && relays) {
            // Its provider answers: a relay refused is asked once more.
            recovery?.markPlaying();
            this.shown = true;
            this.relay(url);
            return;
        }
        // Never inside the engine's own reading.
        setTimeout(() => {
            if (this.recovery !== recovery) return;
            // As a mute one (`watchSound`): Android's player first (4.19).
            if (!live && phone?.().playWhole('picture')) return;
            if (live || !relayFile?.(url)) this.sayNoPicture(url);
        });
    }

    /** Nothing converts it: the panel says so, never a black player. */
    private sayNoPicture(url: string): void {
        this.destroyEngine();
        this.config.emitPlaybackIssue(noPictureNotice(url));
    }

    /**
     * A channel whose picture plays without the sound it has goes to its
     * relay. The relay is not watched, nor a channel it gave nothing. What is
     * no channel goes to the films' (`FileSound`). In the phone app, both go
     * to Android's player (4.19, 4.24).
     */
    private watchSound(engine: mpegts.Player, url: string): void {
        const { liveSound, phone, relayFile } = this.config;
        const live = this.config.isLive();
        const heard = this.canRelay() || phone?.().mayTake();
        if (live ? liveSound?.address || !heard : !relayFile) return;
        const told: ToldSound = {};
        engine.on(mpegts.Events.MEDIA_INFO, (info: ToldSound['info']) => {
            told.info = info;
        });
        engine.on(
            mpegts.Events.PES_PRIVATE_DATA_DESCRIPTOR,
            ({ descriptor }: { descriptor: Uint8Array }) => {
                told.leftOut ||= isDroppedSound(descriptor);
            }
        );
        this.unwatchSound = watchDroppedSound(this.config.video(), told, () => {
            // Its picture plays, even if mpegts.js never told it: a relay
            // refused the place just given back is asked again.
            this.recovery?.markPlaying();
            rememberSoundlessFilm(url);
            if (phone?.().playWhole('sound')) return;
            if (live) this.relay(url);
            else relayFile?.(url);
        });
    }

    /**
     * Its relay gave nothing, and ffmpeg tells no reason: the channel itself
     * is asked, mute as before, or its provider's own answer for the panel.
     * Never inside the engine's own event: it still reads the bytes it got.
     */
    private leaveRelay(url: string): void {
        const { recovery } = this;
        this.replacing = true;
        setTimeout(() => {
            if (this.recovery !== recovery) return;
            this.destroyEngine();
            this.startEngine(url);
        });
    }

    private startEngine(url: string, beforeLoad?: () => void): void {
        this.replacing = false;
        const worker = this.worker.settings(() => {
            // Cut already: its restart does without the worker as well.
            if (!current() || this.recovery?.inCharge) return;
            // A file would start again from its beginning: it says it was
            // cut, and comes back at its second (as `FileSound.giveBack`). A
            // channel in pause waits for « Lecture ».
            if (
                this.hasShown() &&
                (!this.config.isLive() || this.config.paused())
            ) {
                const { type, details, info } = CLOSED_FOR_GOOD;
                return failed(type, details, info);
            }
            this.destroyEngine();
            this.startEngine(url);
        });
        const engine = mpegts.createPlayer(
            {
                type: 'mpegts',
                isLive: this.config.isLive(),
                url: this.config.liveSound?.address ?? url,
            },
            // Asked for at once: by default, it waits until the element has
            // opened its media source, once the page is drawn. What comes
            // before is kept for it (5-TS-DEMANDE-DES-LE-DEPART-F5).
            { deferLoadAfterSourceOpen: false, ...worker }
        );
        this.player = engine;
        let parsed = false;
        engine.attachMediaElement(this.config.video());
        beforeLoad?.();
        // A replaced engine's late events are not the channel's.
        const current = () => this.player === engine && !this.replacing;
        const fail = (error: {
            type: string;
            details: string;
            info: unknown;
        }): void =>
            emitMpegTsPlaybackError(
                url,
                error,
                this.config.emitPlaybackIssue,
                engine.mediaInfo
            );
        // Read by its relay, which gave none of the channel's media, again.
        const relayGone = () =>
            !parsed &&
            !this.recovery?.inCharge &&
            !!this.config.liveSound?.fails(this.hasShown());
        const failed = (type: string, details: string, info: unknown): void => {
            if (!current()) return;
            this.silence?.stop();
            // Silent, it gave its place up: the restart asks for it first.
            if (relayGone() && info !== NOTHING_RECEIVED.info)
                return this.leaveRelay(url);
            const failNow = () => fail({ type, details, info });
            if (!this.recovery?.handleError(type, details, info, failNow))
                failNow();
        };
        engine.on(mpegts.Events.ERROR, failed);
        if (this.config.isLive())
            this.watchSilence(engine, () => {
                const { type, details, info } = NOTHING_RECEIVED;
                if (this.hasShown()) return failed(type, details, info);
                // Its headers, never a picture: another version may have one.
                this.silence?.stop();
                // Its relay was silent too, or alone: not asked first again.
                forgetSoundlessFilm(url);
                fail(NOTHING_RECEIVED);
            });
        engine.on(mpegts.Events.MEDIA_INFO, () => {
            if (!current()) return;
            parsed = true;
            this.recovery?.markPlaying();
            // Read by its relay, the channel has a sound the browser plays.
            this.config.liveSound?.prove();
        });
        engine.on(mpegts.Events.LOADING_COMPLETE, () => {
            if (!current()) return;
            this.silence?.stop();
            if (relayGone()) return this.leaveRelay(url);
            // Complete: a 2xx read to its end (a refusal is an ERROR).
            this.endedEmpty = !parsed;
            if (this.endedEmpty) this.sayIfSilent();
            this.recovery?.handleEnd(() => fail(CLOSED_FOR_GOOD));
        });
        this.watchSound(engine, url);
        this.ahead.load(
            url,
            engine,
            streamTableTold(({ oldPicture }) => {
                if (oldPicture && current()) this.convert(url);
            })
        );
        this.config.play();
    }

    /** One per engine: a channel started again may stay silent too. */
    private watchSilence(engine: mpegts.Player, failed: () => void): void {
        let received = 0;
        // Told every 600 ms: 0 once nothing comes any more.
        engine.on(
            mpegts.Events.STATISTICS_INFO,
            ({ speed }: { speed?: number }) => {
                received += speed ?? 0;
            }
        );
        this.silence = new SilentStream({
            video: this.config.video(),
            received: () => received,
            soon: () => this.hasShown() || !!this.config.anotherVersion?.(),
            silent: () => {
                // Closed already, after a long pause: its restart waits.
                if (this.recovery?.inCharge) return;
                engine.unload();
                // It paused the video as well: the restart would wait for
                // « Lecture », as after a pause of his ({@link PausedCut}).
                if (this.hasShown()) this.config.play();
                this.config.onHeld?.('silent');
                failed();
            },
        });
    }

    /**
     * A picture of the channel came, on this engine or one before it: what the
     * element says it played goes with each engine.
     */
    private hasShown(): boolean {
        this.shown ||= secondsPlayed(this.config.video()) > 0;
        return this.shown;
    }

    /** Said only of an element without an error that received nothing. */
    private sayIfSilent(): void {
        this.emptyTimer = setTimeout(() => {
            const video = this.config.video();
            if (!video.error && !video.readyState)
                this.config.onAnsweredEmpty?.();
        }, EMPTY_ANSWER_SAID_MS);
    }

    private destroyEngine(): void {
        this.hasShown();
        const player = this.player;
        this.player = null;
        this.silence?.stop();
        this.silence = null;
        this.unwatchSound?.();
        this.unwatchSound = null;
        this.endedEmpty = false;
        clearTimeout(this.emptyTimer);
        if (!player) {
            return;
        }
        player.pause();
        player.unload();
        player.detachMediaElement();
        player.destroy();
        this.ahead.closes(player);
    }
}
