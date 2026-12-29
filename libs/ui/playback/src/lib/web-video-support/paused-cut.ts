import type {
    PlaceBeforeRestart,
    PlaceBeforeRestartSteps,
} from './place-before-restart';

export interface PausedCutDeps {
    /** The element, read when something happens (a static view child). */
    readonly video: () => HTMLVideoElement;
    /** Somebody paused what was playing: him, or the PC as it locked. */
    readonly paused: () => boolean;
    /** Its connection is gone, nothing opens it again: its place may be taken. */
    readonly onHeld?: () => void;
}

/**
 * 3R-DIRECT-EN-PAUSE-REPART-SEUL-F8: the engines open a cut channel again and
 * play it. In pause, that made it speak by itself — behind a locked PC as well,
 * since idea 31 pauses there and a PC that sleeps loses its network. Cut in
 * pause, or paused before it came back, a channel now waits for « Lecture ».
 *
 * One per engine recovery. A film keeps its pause without it: its engine only
 * goes on loading.
 */
export class PausedCut {
    private wanted: (() => void) | null = null;
    /** The connection went with the cut: « Lecture » asks for its place. */
    private placeGiven = false;

    private readonly onPlay = (): void => {
        const { wanted } = this;
        this.drop();
        wanted?.();
    };

    constructor(private readonly deps: PausedCutDeps) {}

    /**
     * True when `open` now waits for « Lecture », instead of the caller.
     * `connectionLost`: false for a picture that broke, its stream still open.
     */
    holds(open: () => void, connectionLost: boolean): boolean {
        if (!this.deps.paused()) return false;
        // What the dead engine says after its cut changes nothing.
        if (this.placeGiven) return true;
        if (this.wanted === null)
            this.deps.video().addEventListener('play', this.onPlay);
        this.wanted = open;
        if (connectionLost) {
            this.placeGiven = true;
            this.deps.onHeld?.();
        }
        return true;
    }

    /**
     * True when a channel left in pause (`LongPause`) may close its own
     * connection now: « Lecture » asks for its place, then opens it at once.
     * False for one already cut: it has none left to close.
     */
    rests(place: PlaceBeforeRestart, steps: PlaceBeforeRestartSteps): boolean {
        if (this.placeGiven) return false;
        const restart = (): void => {
            // Paused again during the question.
            if (!this.rests(place, steps)) steps.restart();
        };
        return this.holds(() => place.before({ ...steps, restart }), true);
    }

    /** Another channel, or the player closed: nothing waits any more. */
    drop(): void {
        this.wanted = null;
        this.placeGiven = false;
        this.deps.video().removeEventListener('play', this.onPlay);
    }
}
