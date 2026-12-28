import type { DecodedByteCounters } from './html-video-audio-relay.types';
import {
    NEEDED_BY_ANDROID,
    PLAYED_BY_ANDROID,
} from '../phone-player/phone-video.model';
import { isNoPictureFilm } from './html-video-no-picture';

/**
 * Idea 198 (Hugo, 22 Dec 2026): a film or a channel that stutters says whose
 * fault it is — his internet's or his provider's —, so he knows whether to
 * restart his box or to wait.
 *
 * What it needs is read from what it played (the bytes its decoders took, by
 * second played), what his line can carry from a picture of another site
 * (`internet-speed.ts`). A wrong word would be worse than none: it speaks only
 * when the two are {@link CLEAR_GAP} times apart. Nothing runs while the film
 * plays well: only the element's own events are heard.
 */
export type SlowCause = 'provider' | 'internet' | 'mobile';

/** Waiting this long at once, or… */
export const LONG_WAIT_MS = 3_000;
/** …this many times… */
export const SHORT_WAITS = 3;
/** …within this time, is a stutter. */
export const SHORT_WAITS_MS = 60_000;

/** After a start or a jump, a wait before this is only its loading. */
export const SETTLED_MS = 5_000;

/** A shorter jump out of a wait is the engine's own nudge, never his. */
const NUDGE_SECONDS = 1;

/** Seconds played before the film's own need is known. */
export const NEED_PLAYED_SECONDS = 10;

/** How far apart the line and the film must be for a word. */
export const CLEAR_GAP = 3;

/** One measure serves this long, whatever plays. */
export const MEASURE_KEPT_MS = 5 * 60_000;

/** A word stays this long, so a short stutter leaves time to read it. */
export const SHOWN_MS = 6_000;

export interface SlowPlaybackWatchConfig {
    readonly video: HTMLVideoElement;
    /** The film's own address: the element's may be the audio relay's. */
    readonly address: () => string | undefined;
    /** The line's speed in Mbit/s; may stop once it reaches `enough`. */
    readonly measure: (enough: number) => Promise<number | null>;
    /** On a phone's 4G or 5G, not the home's internet. */
    readonly mobile: () => boolean;
    readonly show: (cause: SlowCause | null) => void;
}

/** Megabits a second this film asks for; null: not known (yet). */
export function neededSpeed(video: HTMLVideoElement): number | null {
    if (!video.played) return null;
    let seconds = 0;
    for (let i = 0; i < video.played.length; i += 1) {
        seconds += video.played.end(i) - video.played.start(i);
    }
    if (seconds < NEED_PLAYED_SECONDS) return null;
    const android = NEEDED_BY_ANDROID.get(video);
    if (android) return android();
    const counters = video as DecodedByteCounters;
    const picture = counters.webkitVideoDecodedByteCount;
    const sound = counters.webkitAudioDecodedByteCount;
    if (!picture) return null;
    return ((picture + (sound ?? 0)) * 8) / 1_000_000 / seconds;
}

/** An address of the internet: neither a file nor another of his devices. */
export function comesFromInternet(address: string | undefined): boolean {
    let url: URL;
    try {
        url = new URL(address ?? '');
    } catch {
        return false;
    }
    return (
        /^https?:$/.test(url.protocol) &&
        !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname) &&
        !url.hostname.endsWith('.local')
    );
}

/** The measure is the line's, not the film's: every player shares it. */
let measured: {
    readonly at: number;
    readonly speed: number | null;
    /** What the film it was made for asked of it. */
    readonly enough: number;
} | null = null;

/**
 * It stopped as soon as a lighter film had enough: the line carries at least
 * that, maybe far more. It says nothing of a film that needs more.
 */
function onlyAtLeast(enough: number): boolean {
    if (!measured || measured.speed === null) return false;
    return measured.speed >= measured.enough && measured.speed < enough;
}

/** The tests forget it between theirs. */
export function forgetMeasuredSpeed(): void {
    measured = null;
}

export class SlowPlaybackWatch {
    /** When this film settled after its start or its last jump. */
    private settledFrom: number | null = null;
    private waits: number[] = [];
    /** Where the picture stopped, while it waits. */
    private stoppedAt: number | null = null;
    private longWait: ReturnType<typeof setTimeout> | undefined;
    private hiding: ReturnType<typeof setTimeout> | undefined;
    private shownAt: number | null = null;
    /** One more at each start, jump or stop: an older answer is dropped. */
    private round = 0;
    private judging = false;

    private readonly onPlaying = (): void => {
        clearTimeout(this.longWait);
        this.stoppedAt = null;
        this.settledFrom ??= performance.now();
        if (this.shownAt === null) return;
        const left = this.shownAt + SHOWN_MS - performance.now();
        clearTimeout(this.hiding);
        this.hiding = setTimeout(() => this.hide(), Math.max(0, left));
    };

    private readonly onWaiting = (): void => {
        const { video, address } = this.config;
        const now = performance.now();
        if (
            this.settledFrom === null ||
            now - this.settledFrom < SETTLED_MS ||
            video.paused ||
            !comesFromInternet(address()) ||
            // The PC draws its picture again: the slowness may be ours. The
            // phone gives that same film to Android, which plays it as it is.
            (!PLAYED_BY_ANDROID.has(video) && isNoPictureFilm(address() ?? ''))
        ) {
            return;
        }
        this.stoppedAt = video.currentTime;
        clearTimeout(this.hiding);
        this.waits = this.waits.filter((at) => now - at < SHORT_WAITS_MS);
        this.waits.push(now);
        clearTimeout(this.longWait);
        if (this.waits.length >= SHORT_WAITS) void this.judge();
        else {
            this.longWait = setTimeout(() => void this.judge(), LONG_WAIT_MS);
        }
    };

    /** A jump, another film, its end or its failure: what was seen is over. */
    private readonly onChange = (): void => {
        this.settledFrom = null;
        this.waits = [];
        this.stop();
    };

    private readonly onSeeking = (): void => {
        const moved = this.config.video.currentTime - (this.stoppedAt ?? NaN);
        if (!(Math.abs(moved) < NUDGE_SECONDS)) this.onChange();
    };

    /**
     * A pause waits for nothing; what was seen before it still counts. Android
     * may close its film meanwhile (the app left, a long pause): the wait that
     * follows is then its loading, as after a start.
     */
    private readonly onPause = (): void => {
        if (PLAYED_BY_ANDROID.has(this.config.video)) this.settledFrom = null;
        this.stop();
    };

    private readonly listeners: ReadonlyArray<readonly [string, () => void]> = [
        ['playing', this.onPlaying],
        ['waiting', this.onWaiting],
        ['pause', this.onPause],
        ['seeking', this.onSeeking],
        ['emptied', this.onChange],
        ['ended', this.onChange],
        ['error', this.onChange],
    ];

    constructor(private readonly config: SlowPlaybackWatchConfig) {
        for (const [event, listener] of this.listeners) {
            config.video.addEventListener(event, listener);
        }
    }

    destroy(): void {
        this.onChange();
        for (const [event, listener] of this.listeners) {
            this.config.video.removeEventListener(event, listener);
        }
    }

    private stop(): void {
        this.round += 1;
        clearTimeout(this.longWait);
        this.hide();
    }

    private hide(): void {
        clearTimeout(this.hiding);
        if (this.shownAt === null) return;
        this.shownAt = null;
        this.config.show(null);
    }

    private async judge(): Promise<void> {
        const need = neededSpeed(this.config.video);
        if (need === null || this.judging) return;
        const round = this.round;
        this.judging = true;
        const speed = await this.lineSpeed(need * CLEAR_GAP);
        this.judging = false;
        if (speed === null || round !== this.round) return;
        const cause = this.causeOf(speed, need);
        if (!cause) return;
        // Said: the next word needs a new stutter.
        this.waits = [];
        this.shownAt = performance.now();
        this.config.show(cause);
        // Already playing again: the word leaves by itself.
        if (this.config.video.readyState >= HAVE_FUTURE_DATA) this.onPlaying();
    }

    private causeOf(speed: number, need: number): SlowCause | null {
        if (speed >= need * CLEAR_GAP) return 'provider';
        if (speed * CLEAR_GAP > need) return null;
        return this.config.mobile() ? 'mobile' : 'internet';
    }

    private async lineSpeed(enough: number): Promise<number | null> {
        const now = performance.now();
        if (
            !measured ||
            now - measured.at >= MEASURE_KEPT_MS ||
            onlyAtLeast(enough)
        ) {
            const speed = await this.config.measure(enough);
            measured = { at: now, speed, enough };
        }
        return measured.speed;
    }
}

/** `HTMLMediaElement.HAVE_FUTURE_DATA`: enough to move on from here. */
const HAVE_FUTURE_DATA = 3;
