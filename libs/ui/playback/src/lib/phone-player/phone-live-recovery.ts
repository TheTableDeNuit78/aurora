import { forgetSoundlessFilm } from '../html-video-player/html-video-audio-relay-sound';
import type { HtmlVideoMpegTsConfig } from '../html-video-player/html-video-mpegts';
import { emitMpegTsPlaybackError } from '../html-video-player/html-video-player-diagnostics';
import { secondsPlayed } from '../web-video-support/hls-fatal-recovery';
import { LongPause } from '../web-video-support/long-pause';
import {
    CLOSED_FOR_GOOD,
    type MpegTsFailure,
    MpegTsLiveRecovery,
    NOTHING_RECEIVED,
} from '../web-video-support/mpegts-live-recovery';
import { PausedCut } from '../web-video-support/paused-cut';
import { SilentStream } from '../web-video-support/silent-stream';
import type { PhoneVideoFailure } from './phone-video.model';

/** `PhoneVideoFailure.code`: its connection. */
const CUT = 2;

/** The channel in Android's player, as {@link PhoneLiveRecovery} moves it. */
export interface PhoneLiveChannel {
    /** Opens it, again or for the first time, and plays it. */
    readonly open: () => void;
    /** Its connection goes now, until it opens again. */
    readonly letGo: () => void;
}

/** Android's words for a failure (`PhoneFilm.words`), as mpegts.js says it. */
function asMpegTs({ code, message }: PhoneVideoFailure): MpegTsFailure {
    const info = { code: -1, msg: message };
    if (code !== CUT)
        return { type: 'MediaError', details: 'MediaMSEError', info };
    const status = Number(/ (\d{3})$/.exec(message)?.[1] ?? 0);
    if (status)
        return {
            type: 'NetworkError',
            details: 'HttpStatusCodeInvalid',
            info: { ...info, code: status },
        };
    const details = message.endsWith('_TIMEOUT')
        ? 'ConnectingTimeout'
        : 'UnrecoverableEarlyEof';
    return { type: 'NetworkError', details, info };
}

/**
 * APK-MOBILE.md, 4.24: a channel Android's player plays comes back by itself,
 * by the rules of one the page plays (`HtmlVideoMpegTs`): its place asked for
 * before each try, nothing opened in pause, its connection given back after a
 * long one, a server that says nothing any more left. Android itself asks for
 * a channel once, and waits 30 s for an answer (`PhonePlayer.java`).
 */
export class PhoneLiveRecovery {
    private readonly recovery: MpegTsLiveRecovery;
    private readonly longPause: LongPause;
    private silence: SilentStream | null = null;
    /** See {@link hasShown}. */
    private shown = false;
    /** Android has its connection; without, its own restart is on its way. */
    private connected = false;
    /** The page had it, and showed it: its silence is told as soon as there. */
    private handedOver = false;
    /** The openings Android lost, and what it said of the last one. */
    private misses = 0;
    private missed: MpegTsFailure | null = null;

    constructor(
        private readonly config: HtmlVideoMpegTsConfig,
        private readonly url: string,
        private readonly channel: PhoneLiveChannel
    ) {
        this.recovery = new MpegTsLiveRecovery({
            isLive: () => config.isLive(),
            restart: () => this.openAgain(),
            secondsPlayed: () => secondsPlayed(config.video()),
            quietMs: () => this.silence?.quietMs ?? 0,
            onReconnecting: () => config.onReconnecting?.(),
            askPlace: config.askPlace?.(),
            pausedCut: new PausedCut(config),
        });
        this.longPause = new LongPause(config.video(), () =>
            this.recovery.rest(
                () => this.letGo(),
                () => this.say(CLOSED_FOR_GOOD)
            )
        );
    }

    /**
     * `handedOver`: the page had it until now. The place it just gave back may
     * still be refused for a moment: that is a cut, not a channel refused.
     */
    start(handedOver: boolean): void {
        this.handedOver = handedOver;
        if (handedOver) this.recovery.markPlaying();
        this.open();
    }

    /** Android jumps nowhere in a channel: opened, it is at its present. */
    toPresent(): void {
        // Cut, it opens by itself, once played if it is in pause: never twice.
        if (!this.connected) return this.config.play();
        // The place it leaves may count a moment yet: refused, it is a cut.
        if (this.hasShown()) this.recovery.markPlaying();
        this.open();
    }

    /** Another source, or none: no restart waits. */
    stop(): void {
        this.silence?.stop();
        this.longPause.stop();
        this.recovery.dispose();
    }

    /**
     * Android stopped; `why` null: its provider closed the channel. False: it
     * cannot read it, and the page's own player may (`PhoneFilms`).
     */
    stopped(why: PhoneVideoFailure | null): boolean {
        this.silence?.stop();
        this.connected = false;
        if (!why) {
            this.closed();
            return true;
        }
        const unreadable = why.code !== CUT;
        if (unreadable && !this.hasShown()) return false;
        this.failed(asMpegTs(why));
        return true;
    }

    /**
     * Handed over by the page, and no picture since: the page has it again,
     * without its sound, as the PC does when its relay gives nothing
     * (`LiveSoundRelay.fails`). Twice for a silence, 12 s each; refused or
     * closed at once, more: the place the page just gave back may count for a
     * few seconds yet.
     */
    private openAgain(): void {
        const tries = this.missed === NOTHING_RECEIVED ? 2 : 4;
        if (this.misses >= tries && !this.hasShown()) {
            if (this.config.phone?.().takesBack()) return;
            // The page cannot read it, and Android hears nothing of it.
            if (this.missed === NOTHING_RECEIVED) return this.say(this.missed);
        }
        this.open();
    }

    private open(): void {
        this.hasShown();
        this.silence?.stop();
        const video = this.config.video();
        // At its present: a film's speed, kept by the element, would empty it.
        video.playbackRate = 1;
        this.channel.open();
        this.connected = true;
        this.silence = new SilentStream({
            video,
            // Said again every second while it loads (`PhoneFilm.tick`).
            received: () => {
                const { buffered } = video;
                return buffered.length ? buffered.end(0) : 0;
            },
            soon: () =>
                this.handedOver ||
                this.hasShown() ||
                !!this.config.anotherVersion?.(),
            silent: () => {
                // Closed already, after a long pause: its restart waits.
                if (this.recovery.inCharge) return;
                this.silence?.stop();
                this.letGo();
                this.config.onHeld?.('silent');
                // Nothing of it ever came here: the page has the next try.
                if (!this.hasShown()) forgetSoundlessFilm(this.url);
                this.failed(NOTHING_RECEIVED);
            },
        });
    }

    private letGo(): void {
        this.connected = false;
        this.channel.letGo();
    }

    private closed(): void {
        this.miss(CLOSED_FOR_GOOD);
        let said = false;
        const fail = () => {
            said = true;
            this.say(CLOSED_FOR_GOOD);
        };
        // One that never played, closed: nobody else would say it.
        if (!this.recovery.handleEnd(fail) && !said) fail();
    }

    private miss(failure: MpegTsFailure): void {
        this.misses += 1;
        this.missed = failure;
    }

    private failed(failure: MpegTsFailure): void {
        this.miss(failure);
        const { type, details, info } = failure;
        const fail = () => this.say(failure);
        if (!this.recovery.handleError(type, details, info, fail)) fail();
    }

    private say(failure: MpegTsFailure): void {
        emitMpegTsPlaybackError(
            this.url,
            failure,
            this.config.emitPlaybackIssue
        );
    }

    /** A picture of it came, at this opening or one before. */
    private hasShown(): boolean {
        this.shown ||= secondsPlayed(this.config.video()) > 0;
        return this.shown;
    }
}
