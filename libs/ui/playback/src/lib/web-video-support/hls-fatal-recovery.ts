import Hls, { ErrorDetails, type ErrorData } from 'hls.js';
import { isServerBusyHttpStatus } from '../playback-diagnostic-panel/playback-diagnostic-summary.util';
import {
    decideHlsFatalRecovery,
    hlsReloadDelayMs,
    isRecoverableMediaError,
    MEDIA_RECOVERED_AFTER_PLAYED_S,
    MEDIA_RECOVERY_WINDOW_MS,
    segmentRefusalPatienceMs,
} from './hls-fatal-decision';
import type { HlsListAgain } from './hls-list-again';
import type { PausedCut } from './paused-cut';
import {
    PlaceBeforeRestart,
    type AskPlaceBeforeRestart,
} from './place-before-restart';

/**
 * What hls.js leaves to its host after a fatal error (H26-5-1).
 *
 * hls.js 1.7.5 forgives one refusal: a live segment that is not the last
 * becomes a gap it skips, anything else is retried up to its policy's
 * `maxNumRetry`, 4xx included (no alternate level to switch to). It does not
 * forgive a refusal that lasts: a playlist refused three times in a row
 * (`playlistLoadPolicy.errorRetry.maxNumRetry: 2`, about 3 s — a token that
 * expired and answers 403, a saturated provider answering 503 or 512) is
 * fatal, and hls.js stops loading (`stopLoad()`). Its fatal
 * media errors (an append the buffer refused, a codec that changes at an ad
 * break) are also left to the host, which hls.js documents
 * (`recoverMediaError`, then `swapAudioCodec`). IPTVnator turned every one of
 * them into the failure panel: « Impossible de charger le flux », « n'a pas pu
 * décoder ce flux », on a channel that plays fine once relaunched.
 *
 * The old Aurora retried them (`reprise-reseau.ts`, D97): `startLoad()` on
 * the same playlist, up to 30 times for a live channel. This does better:
 * a live channel reloads from the source URL the provider gave, so a playlist
 * whose token expired is asked again rather than refused again; a refusal of
 * that source itself stops after a few tries instead of 30. And while it still
 * holds some picture, only its list is asked again ({@link HlsListAgain}).
 *
 * What does not change: before the first segment plays, a failure still goes
 * straight to the panel (a refused segment too, see {@link
 * segmentRefusalPatienceMs}) — the provider has said why (a refused channel, a
 * saturated account, a dead stream), the live format fallback (`.m3u8` →
 * `.ts`) and the « ne répondent pas » marks read it, and its retry button is
 * there.
 */

/**
 * DEFAUT-CHAINE-QUI-JOUAIT-FIGEE-SANS-RELANCE: loaded again after a silence, a
 * channel came back once a piece reaches the buffer this long after. A piece,
 * then silence again, is not a channel that came back.
 */
export const SILENT_CAME_BACK_MS = 10_000;

/**
 * DEFAUT-CHAINE-REFUSEE-RECHARGEE-TROP-TOT-F3: a channel whose list is refused
 * goes on with the picture it holds (20 s of TF1, 28 Dec 2026), and loads again
 * in the last second of it: the time to ask for its place first.
 */
export const LAST_OF_THE_PICTURE_MS = 1_000;

/** A channel's list, read again, refused or silent. */
const LIST_DETAILS: ReadonlySet<string> = new Set([
    ErrorDetails.LEVEL_LOAD_ERROR,
    ErrorDetails.LEVEL_LOAD_TIMEOUT,
]);

type CutData = Pick<
    ErrorData,
    'type' | 'details' | 'fatal' | 'response' | 'errorAction'
>;

export type HlsRecoveryEngine = Pick<
    Hls,
    | 'on'
    | 'off'
    | 'loadSource'
    | 'startLoad'
    | 'stopLoad'
    | 'recoverMediaError'
    | 'swapAudioCodec'
> & { readonly media: HTMLMediaElement | null };

export interface HlsFatalRecoveryOptions {
    /** The source URL the provider gave (before any redirect). */
    readonly url: string;
    readonly isLive: () => boolean;
    /** Resumes the element after a reload re-created its MediaSource. */
    readonly play: () => void;
    /**
     * A network failure is taken in charge and a reload of the same source is
     * on its way: its host may know another address of the account to play it
     * from (C96-2 B). Not for a media recovery.
     */
    readonly onReconnecting?: () => void;
    /**
     * 3R-DIRECT-REPREND-PLACE-SANS-DEMANDER-F8: asked before each try that
     * opens the stream again ({@link PlaceBeforeRestart}).
     */
    readonly askPlace?: AskPlaceBeforeRestart | null;
    /** A channel cut in pause waits for « Lecture » ({@link PausedCut}). */
    readonly pausedCut?: PausedCut;
    /** A channel's: its list is asked again with it, the picture going on. */
    readonly list?: Pick<HlsListAgain, 'askSource'>;
    readonly now?: () => number;
    readonly setTimer?: (callback: () => void, delayMs: number) => unknown;
    readonly clearTimer?: (handle: unknown) => void;
}

/**
 * Attached to one hls.js instance: takes its fatal errors in charge while a
 * recovery is worth trying, and says when it is not ({@link handle} returns
 * false, the caller then shows its failure panel as before; or it calls
 * `fail` later, once the place of the stream turned out to be taken).
 */
export class HlsFatalRecovery {
    private played = false;
    private networkAttempts = 0;
    /** The last silence, then its reload; null once the channel came back. */
    private silentAt: number | null = null;
    private mediaRecoveries: number[] = [];
    private timer: unknown = null;
    /** What that timer does, when a picture that stops brings it forward. */
    private pictureStopped: (() => void) | null = null;
    /** The list is asked again: the end of the picture it has to come before. */
    private listTimer: unknown = null;
    /** Times it was, since the last segment that reached the buffer. */
    private listTries = 0;
    /** Cut in pause: « Lecture » goes to the broadcast, not to what it holds. */
    private cutInPause = false;
    /** The media failed too while a reload waits: see {@link reload}. */
    private mediaFailedWhileWaiting = false;
    /** When the first segment was refused, nothing having played. */
    private firstRefusalAt: number | null = null;
    private disposed = false;
    private readonly place: PlaceBeforeRestart;

    private readonly onFragBuffered = (): void => {
        this.played = true;
        if (
            this.silentAt !== null &&
            this.now() - this.silentAt < SILENT_CAME_BACK_MS
        )
            return;
        this.silentAt = null;
        this.networkAttempts = this.listTries = 0;
    };

    private readonly onListRead = (): void => this.dropListTimer();

    constructor(
        private readonly hls: HlsRecoveryEngine,
        private readonly options: HlsFatalRecoveryOptions
    ) {
        this.place = new PlaceBeforeRestart(options.askPlace);
        hls.on(Hls.Events.FRAG_BUFFERED, this.onFragBuffered);
        hls.on(Hls.Events.LEVEL_UPDATED, this.onListRead);
    }

    /** A reload is already on its way, or its place is taken. */
    get inCharge(): boolean {
        return this.waiting || this.listTimer !== null;
    }

    /** hls.js is stopped: a timer or a question runs, or the place is taken. */
    private get waiting(): boolean {
        return this.timer !== null || this.place.inCharge;
    }

    /** {@link handle}, for a channel that receives nothing any more. */
    handleSilence(data: ErrorData, fail: () => void): boolean {
        this.silentAt = this.now();
        return this.handle(data, fail);
    }

    /** True when the error is taken in charge: no failure to show. */
    handle(data: CutData, fail: () => void = () => undefined): boolean {
        if (this.disposed) {
            return false;
        }
        if (
            data.fatal !== true &&
            (this.refusedTooLong(data) || this.listRefusedAgain(data))
        ) {
            // What hls.js does itself once its own tries are spent.
            data.fatal = true;
            this.hls.stopLoad();
        }
        if (data.fatal !== true) {
            return false;
        }
        if (this.waiting) {
            // hls.js stopped after its fatal.
            if (isRecoverableMediaError(data)) {
                this.mediaFailedWhileWaiting = true;
                this.pictureStopped?.();
            }
            return true;
        }
        this.dropListTimer();
        const now = this.now();
        if (secondsPlayed(this.hls.media) >= MEDIA_RECOVERED_AFTER_PLAYED_S) {
            this.mediaRecoveries = this.mediaRecoveries.filter(
                (at) => now - at < MEDIA_RECOVERY_WINDOW_MS
            );
        }
        const action = decideHlsFatalRecovery({
            type: data.type,
            details: data.details,
            httpStatus: readHttpStatus(data.response?.code),
            isLive: this.options.isLive(),
            played: this.played,
            networkAttempts: this.networkAttempts,
            recentMediaRecoveries: this.mediaRecoveries.length,
        });
        switch (action.kind) {
            case 'give-up':
                return false;
            case 'recover-media':
                this.mediaRecoveries.push(now);
                if (action.swapAudioCodec) {
                    this.hls.swapAudioCodec();
                }
                this.hls.recoverMediaError();
                return true;
            case 'reload':
                if (this.waitsForPlay(data, fail)) return true;
                if (this.keepsPicture(data, fail, action.delayMs)) return true;
                this.networkAttempts += 1;
                this.timer = this.setTimer(() => {
                    this.timer = null;
                    this.openAgain(data, fail, () => this.reload());
                }, action.delayMs);
                // After the timer: a host that moves to another address at
                // once disposes this recovery, and its reload with it.
                this.options.onReconnecting?.();
                return true;
        }
    }

    /** `restart`, once the place is asked; never for a channel in pause. */
    private openAgain(
        data: CutData,
        fail: () => void,
        restart: () => void
    ): void {
        if (this.disposed) return;
        // Paused since: here, or during the question.
        if (this.waitsForPlay(data, fail)) return;
        this.place.before({
            restart: () => {
                if (!this.waitsForPlay(data, fail)) restart();
            },
            tryLater: () => this.handle(data, fail),
            fail,
        });
    }

    /**
     * True when only its list is refused to a channel that still has a picture
     * to show: the list is asked again meanwhile, at the pace of the reloads,
     * and the channel loads again when that picture ends. `reloadDelayMs`: what
     * a reload waits for at least.
     */
    private keepsPicture(
        data: CutData,
        fail: () => void,
        reloadDelayMs: number
    ): boolean {
        const leftMs = this.pictureLeftMs(data);
        if (leftMs === 0) return false;
        this.listTries += 1;
        const delayMs = hlsReloadDelayMs(
            this.listTries,
            isServerBusyHttpStatus(readHttpStatus(data.response?.code))
        );
        const asksAgain = delayMs < leftMs;
        const go = (): void => {
            this.timer = this.pictureStopped = null;
            this.openAgain(data, fail, () =>
                asksAgain
                    ? this.askListAgain(data, fail)
                    : this.pictureEnds(data, fail)
            );
        };
        this.timer = this.setTimer(
            go,
            asksAgain ? delayMs : Math.max(leftMs, reloadDelayMs)
        );
        this.pictureStopped = () => {
            if (this.timer !== null) this.clearTimer(this.timer);
            go();
        };
        return true;
    }

    private askListAgain(data: CutData, fail: () => void): void {
        const leftMs = this.pictureLeftMs(data);
        if (leftMs === 0) {
            this.pictureEnds(data, fail);
            return;
        }
        this.options.list?.askSource();
        // Silent, the list would let the picture end.
        this.listTimer = this.setTimer(() => {
            this.listTimer = null;
            this.hls.stopLoad();
            this.openAgain(data, fail, () => this.pictureEnds(data, fail));
        }, leftMs);
        this.hls.startLoad(this.hls.media?.currentTime ?? -1);
    }

    /**
     * Loads the channel again, unless he went back in what it holds since: up
     * to a second before its last one is only a timer that came early.
     */
    private pictureEnds(data: CutData, fail: () => void): void {
        if (this.pictureLeftMs(data) > LAST_OF_THE_PICTURE_MS) {
            if (!this.handle(data, fail)) fail();
            return;
        }
        this.networkAttempts += 1;
        this.options.onReconnecting?.();
        // Its host may have moved to another address.
        if (!this.disposed) this.reload();
    }

    /** What a refused list leaves to show, but its last second; 0: nothing. */
    private pictureLeftMs(data: CutData): number {
        const kept =
            this.options.list !== undefined &&
            LIST_DETAILS.has(data.details) &&
            !this.cutInPause &&
            !this.mediaFailedWhileWaiting;
        return kept
            ? Math.max(0, msAhead(this.hls.media) - LAST_OF_THE_PICTURE_MS)
            : 0;
    }

    /** Asked again, it is refused once more: hls.js's own tries are over. */
    private listRefusedAgain(data: CutData): boolean {
        return this.listTimer !== null && LIST_DETAILS.has(data.details);
    }

    private dropListTimer(): void {
        if (this.listTimer !== null) this.clearTimer(this.listTimer);
        this.listTimer = null;
    }

    /**
     * Its pause lasts (`LongPause`): a channel stops loading, what it holds
     * kept, and gives its place up until « Lecture ». `data`: the cut it
     * becomes if its account does not answer then.
     */
    rest(data: CutData, fail: () => void): void {
        const { isLive, pausedCut } = this.options;
        if (this.disposed || !isLive()) return;
        if (this.waiting) return;
        const rests = pausedCut?.rests(this.place, {
            restart: () => this.reload(),
            tryLater: () => this.handle(data, fail),
            fail,
        });
        if (!rests) return;
        this.cutInPause = true;
        this.dropListTimer();
        this.hls.stopLoad();
    }

    dispose(): void {
        this.disposed = true;
        this.place.drop();
        this.options.pausedCut?.drop();
        if (this.timer !== null) {
            this.clearTimer(this.timer);
            this.timer = this.pictureStopped = null;
        }
        this.dropListTimer();
        this.hls.off(Hls.Events.FRAG_BUFFERED, this.onFragBuffered);
        this.hls.off(Hls.Events.LEVEL_UPDATED, this.onListRead);
    }

    /**
     * True for a channel in pause: « Lecture » takes this cut in charge, as if
     * it had just come. A film reloads without playing.
     */
    private waitsForPlay(data: CutData, fail: () => void): boolean {
        const { isLive, pausedCut } = this.options;
        if (!isLive() || !pausedCut) return false;
        const waits = pausedCut.holds(() => {
            if (!this.handle(data, fail)) fail();
        }, true);
        if (waits) {
            this.networkAttempts = 0;
            this.cutInPause = true;
        }
        return waits;
    }

    /** Nothing has played, and the provider keeps refusing the segments. */
    private refusedTooLong(
        data: Pick<ErrorData, 'details' | 'response' | 'errorAction'>
    ): boolean {
        if (
            this.played ||
            data.details !== ErrorDetails.FRAG_LOAD_ERROR ||
            // Another quality of the stream is asked next.
            data.errorAction?.nextAutoLevel !== undefined
        ) {
            return false;
        }
        const patienceMs = segmentRefusalPatienceMs(
            readHttpStatus(data.response?.code)
        );
        if (patienceMs === undefined) {
            return false;
        }
        const now = this.now();
        this.firstRefusalAt ??= now;
        return now - this.firstRefusalAt >= patienceMs;
    }

    private reload(): void {
        const mediaFailed = this.mediaFailedWhileWaiting;
        this.mediaFailedWhileWaiting = this.cutInPause = false;
        if (this.options.isLive()) {
            if (this.silentAt !== null) this.silentAt = this.now();
            // From the source again: a fresh playlist (and token) at the live
            // edge, where the stopped one would be refused again.
            this.hls.loadSource(this.options.url);
            this.options.play();
            return;
        }
        // A film keeps its place: the loaders restart where it stopped.
        const position = this.hls.media?.currentTime;
        if (mediaFailed) {
            // Since 1.7.5 hls.js reports a stall that became fatal once, no
            // longer every 100 ms: one met while this reload waited would
            // leave the film frozen with no message. The position is read
            // first, recovering the media resets it.
            this.mediaRecoveries.push(this.now());
            this.hls.recoverMediaError();
        }
        this.hls.startLoad(
            typeof position === 'number' && Number.isFinite(position)
                ? position
                : -1
        );
    }

    private now(): number {
        return this.options.now?.() ?? Date.now();
    }

    private setTimer(callback: () => void, delayMs: number): unknown {
        return this.options.setTimer
            ? this.options.setTimer(callback, delayMs)
            : setTimeout(callback, delayMs);
    }

    private clearTimer(handle: unknown): void {
        if (this.options.clearTimer) {
            this.options.clearTimer(handle);
            return;
        }
        clearTimeout(handle as ReturnType<typeof setTimeout>);
    }
}

/**
 * How long the element has played since its source was attached: its `played`
 * ranges start empty at each attachment — a media recovery, a source loaded
 * anew —, and neither a frozen picture nor a seek adds to them.
 */
export function secondsPlayed(
    media: Pick<HTMLMediaElement, 'played'> | null
): number {
    const ranges = media?.played;
    if (!ranges) return 0;
    let seconds = 0;
    for (let i = 0; i < ranges.length; i++)
        seconds += ranges.end(i) - ranges.start(i);
    return seconds;
}

/** How long the picture goes on with what the element holds, at its speed. */
export function msAhead(
    media: Pick<
        HTMLMediaElement,
        'buffered' | 'currentTime' | 'playbackRate'
    > | null
): number {
    const ranges = media?.buffered;
    if (!ranges) return 0;
    const { currentTime, playbackRate } = media;
    for (let i = 0; i < ranges.length; i++) {
        if (ranges.start(i) <= currentTime && currentTime < ranges.end(i))
            return (
                ((ranges.end(i) - currentTime) * 1_000) / (playbackRate || 1)
            );
    }
    return 0;
}

function readHttpStatus(value: unknown): number | undefined {
    return typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= 100 &&
        value <= 599
        ? value
        : undefined;
}
