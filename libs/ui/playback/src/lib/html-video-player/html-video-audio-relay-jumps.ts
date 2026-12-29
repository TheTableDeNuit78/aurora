import { clearNativeVideoSources } from '../web-video-support/web-video-native-source.util';
import { loadElement, loadRelayStream } from './html-video-audio-relay-element';

/**
 * The audio relay's stream on the <video> element: each load, the new tries
 * of a jump the provider refused (A), a burst of jumps restarted at its
 * first and once more after its last (B).
 * Kept out of `html-video-audio-relay.ts`, whose code is near the 400
 * lines of `max-lines`; its load() moved here.
 *
 * 3R-ST-SAUT-LECTEUR-FERME (the 5th window, 5 Dec 2026 at 00:47,
 * `notes/fenetre-5-3r/cases-f5/lecture-0046`): six → in 0.9 s restarted the
 * relay six times. The main process stops the older ffmpeg and starts the
 * next at once, so a panel allowing one connection per account, and freeing
 * it late, can refuse a restart (likely, not proven: ffmpeg's stderr was kept
 * nowhere); its <source> fails, and once the new tries (A) are spent the film
 * goes back as it was — without its relay or its subtitles.
 */

/** A jump closer than this to the one before joins its burst. */
export const AUDIO_RELAY_JUMP_SETTLE_MS = 400;

/** Before each new try of a jump whose stream was refused. */
export const AUDIO_RELAY_JUMP_RETRY_DELAYS_MS: readonly number[] = [1000, 2000];

/** What the stream uses of the relay's config. */
export interface AudioRelayStreamConfig {
    readonly video: HTMLVideoElement;
    readonly play: () => void;
    readonly warn?: (...args: unknown[]) => void;
}

/**
 * The relay a stream belongs to: its URL, and the film's second its stream
 * starts at — moved by the relay at each jump, so read when a stream leaves
 * (pass the live object, never a copy).
 */
export interface AudioRelayStreamTarget {
    readonly url: string;
    readonly offsetSeconds: number;
    /**
     * C416 A: the one sound track the phone chose (`-map 0:a:N`); none: the
     * relay's own choice. Read when a stream leaves, as the second.
     */
    readonly audioTrack?: number;
    /** C658 B: from the keyframe before that second, not from it exactly. */
    readonly near?: boolean;
    /** Set by its first jump: its next streams are no longer the resume. */
    jumped?: boolean;
}

/** The relay's stream address from `start`, with the sound chosen. */
export function relayStreamUrl(
    relay: AudioRelayStreamTarget,
    start: number
): string {
    const audio =
        relay.audioTrack === undefined ? '' : `&audio=${relay.audioTrack}`;
    const near = relay.near === true && start > 0 ? '&near=1' : '';
    return `${relay.url}?start=${encodeURIComponent(String(start))}${audio}${near}`;
}

/**
 * 5-LECTEUR-GESTES-F5: the main process keeps what its ffmpeg converted, and
 * the provider's connection with it, for the jump to come. A burst says where
 * it is, starting nothing: past what is kept, that connection is let go at
 * once, not at the last restart (B). True when that second is kept (204): its
 * restart asks the provider for nothing.
 */
async function isKept(url: string): Promise<boolean> {
    try {
        const answer = await globalThis.fetch?.(url, { method: 'HEAD' });
        return answer?.status === 204;
    } catch {
        return false;
    }
}

export class AudioRelayStream {
    /**
     * Bumped by each {@link load}, each let-go of a burst and {@link stop}:
     * an older <source>'s error is stale.
     */
    private loadId = 0;
    /** A: the next try of a refused jump. */
    private retryTimer: ReturnType<typeof setTimeout> | null = null;
    /** B: running while the burst's last jump waits for the next one. */
    private settleTimer: ReturnType<typeof setTimeout> | null = null;
    /** B: a jump of the burst let go of the stream: it restarts once. */
    private dueRelay: AudioRelayStreamTarget | null = null;
    /**
     * B: whether the burst's last restart plays — read from the film at its
     * first two jumps (C2; the second one's letGo pauses the element), then
     * flipped by each Play/Pause meanwhile ({@link toggleRestartPlay}).
     */
    private burstResume = false;

    constructor(
        private readonly config: AudioRelayStreamConfig,
        /** The stream failed for good: the film goes back as it was. */
        private readonly onFail: () => void
    ) {}

    /**
     * The relay's stream from `start`. `attempt`: the try of a jump (0 for
     * the jump itself); none for the relay's opening, which never retries.
     * Not playing is asked too: each load() lets the element's `autoplay`
     * start the film again, and only pause() takes that back, even on an
     * element already paused (3R-SAUT-EN-PAUSE-RELANCE-FILM-RELAYE-F4).
     */
    load(
        relay: AudioRelayStreamTarget,
        start: number,
        play: boolean,
        attempt?: number
    ): void {
        const loadId = ++this.loadId;
        const url = relayStreamUrl(relay, start);
        loadRelayStream(this.config.video, url, () => {
            // A newer load, a burst letting go or the relay closing made
            // this <source> stale: its failure is not the film's.
            if (loadId !== this.loadId) return;
            if (attempt === undefined || !this.failed(relay, attempt))
                this.onFail();
        });
        if (play) this.config.play();
        else this.config.video.pause();
    }

    /**
     * The relay jumped: its stream restarts at the second it now starts at
     * (`relay.offsetSeconds`, read when the stream leaves), and a try of an
     * older jump is dropped. The first jump of a burst restarts at once; a
     * jump closer than {@link AUDIO_RELAY_JUMP_SETTLE_MS} to the one before
     * lets go of the stream, and a single restart leaves that long after the
     * last one — two connections to the provider, not one per key — or at
     * once when the main process kept that second ({@link isKept}). That wait
     * counts from the last jump: a jump just after a burst's last restart
     * restarts at once, and a refusal then gets its new tries (A). The
     * burst's second jump still finds the first one's restart: a Play/Pause
     * pressed in between counts (C2).
     */
    jump(relay: AudioRelayStreamTarget, resume: boolean): void {
        relay.jumped = true;
        this.clearRetry();
        if (this.settleTimer === null) {
            this.burstResume = resume;
            this.load(relay, relay.offsetSeconds, resume, 0);
        } else {
            clearTimeout(this.settleTimer);
            // The burst's second jump still finds the first one's restart,
            // as Play/Pause left it (C2); the next ones find it let go, paused.
            if (this.dueRelay === null) this.burstResume = resume;
            this.dueRelay = relay;
            this.letGo();
            const { loadId } = this;
            void isKept(relayStreamUrl(relay, relay.offsetSeconds)).then(
                (kept) => {
                    if (kept && loadId === this.loadId) this.restartDue();
                }
            );
        }
        this.settleTimer = setTimeout(() => {
            this.settleTimer = null;
            this.restartDue();
        }, AUDIO_RELAY_JUMP_SETTLE_MS);
    }

    private restartDue(): void {
        const due = this.dueRelay;
        this.dueRelay = null;
        if (due) this.load(due, due.offsetSeconds, this.burstResume, 0);
    }

    /** The relay closed: no restart nor new try leaves after it. */
    stop(): void {
        // Its last <source> may still fail once the relay is closed: stale.
        this.loadId += 1;
        this.clearRetry();
        if (this.settleTimer !== null) clearTimeout(this.settleTimer);
        this.settleTimer = null;
        this.dueRelay = null;
    }

    /**
     * C1: a burst holds the element empty (letGo) until its last restart:
     * true meanwhile, so the controls show the restart's state (loading if it
     * plays, ▶ if not), not the empty element's.
     */
    restarting(): boolean {
        return this.dueRelay !== null;
    }

    /** Whether the burst's last restart plays (C2). */
    restartPlays(): boolean {
        return this.burstResume;
    }

    /**
     * C2: Play/Pause while a burst holds the element empty (from its second
     * jump) decides what its last restart does; before that, the element
     * takes it and the second jump reads it (jump()); out of a burst, nothing.
     */
    toggleRestartPlay(): void {
        if (this.dueRelay !== null) this.burstResume = !this.burstResume;
    }

    /**
     * A jump's stream was refused — by a panel still holding the connection
     * of the stream before, most likely: true when it gets another try, at
     * the same second, after the next delay; the relay and its subtitles
     * stay meanwhile; the try plays or not as the element is when it leaves
     * (C2: a pause asked during the wait holds). False once its tries are
     * spent (`attempt`: the tries already made, 0 for the jump's own
     * restart): the caller gives the film back.
     */
    private failed(relay: AudioRelayStreamTarget, attempt: number): boolean {
        const delay = AUDIO_RELAY_JUMP_RETRY_DELAYS_MS[attempt];
        if (delay === undefined) return false;
        this.config.warn?.('Audio relay: a jump was refused; trying again');
        this.retryTimer = setTimeout(() => {
            this.retryTimer = null;
            this.load(
                relay,
                relay.offsetSeconds,
                !this.config.video.paused,
                attempt + 1
            );
        }, delay);
        return true;
    }

    private clearRetry(): void {
        if (this.retryTimer !== null) clearTimeout(this.retryTimer);
        this.retryTimer = null;
    }

    /**
     * B: the element lets go of its stream at once — the main process stops
     * its ffmpeg, freeing the provider's connection, unless what it kept
     * holds the second reached ({@link isKept}) — and its time falls back
     * to 0: the time shown and the next jump count from the
     * relay's new second. load() also pauses it and leaves it empty until the
     * last restart, which plays as the burst's second jump found the film
     * (`burstResume`); each Play/Pause pressed meanwhile flips `burstResume`
     * ({@link toggleRestartPlay}); {@link restarting} tells the controls.
     */
    private letGo(): void {
        this.loadId += 1;
        const video = this.config.video;
        // load() puts the rate back to its default.
        const rate = video.playbackRate;
        clearNativeVideoSources(video);
        loadElement(video);
        video.playbackRate = rate;
    }
}
