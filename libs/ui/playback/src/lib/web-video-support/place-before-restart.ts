import type { PlaceAfterCut } from '@iptvnator/services';

/** Whether the account has a place left for the stream that was cut. */
export type AskPlaceBeforeRestart = () => Promise<PlaceAfterCut>;

/** What an answer leads to. */
export interface PlaceBeforeRestartSteps {
    /** A place is left, or nothing can be asked: the stream opens again. */
    readonly restart: () => void;
    /** Its account does not answer: one try more; false when none is left. */
    readonly tryLater: () => boolean;
    /** Somebody holds the place, or no try is left: the failure shows. */
    readonly fail: () => void;
}

/**
 * 3R-DIRECT-REPREND-PLACE-SANS-DEMANDER-F8: the engines opened a cut stream
 * again up to thirty times without asking whether its place was taken. A
 * second stream cuts the first (measured on 22 Dec 2026 at 21:52), so each
 * try could cut the person who had just taken it (« il faut pas que ça coupe
 * personne », Hugo, 4 Oct 2026). A film already asks (`WebPlayerCutRestart`);
 * the engines now ask too, before each try that opens the stream again —
 * never before a media recovery, which opens nothing.
 *
 * One per engine recovery. Without a question to ask, every try goes at once.
 */
export class PlaceBeforeRestart {
    private asking = false;
    private taken = false;
    private dropped = false;

    constructor(private readonly ask?: AskPlaceBeforeRestart | null) {}

    /**
     * The question is out, or the place is somebody else's: what the stopped
     * engine still says is part of the same cut.
     */
    get inCharge(): boolean {
        return this.asking || this.taken;
    }

    before(steps: PlaceBeforeRestartSteps): void {
        if (!this.ask) {
            steps.restart();
            return;
        }
        this.asking = true;
        void this.ask()
            .catch((): PlaceAfterCut => 'unreachable')
            .then((place) => {
                this.asking = false;
                // Another stream since, or the player closed.
                if (this.dropped) return;
                if (place === 'free' || place === 'unknown') {
                    steps.restart();
                } else if (place === 'full') {
                    this.taken = true;
                    steps.fail();
                } else if (!steps.tryLater()) {
                    steps.fail();
                }
            });
    }

    drop(): void {
        this.dropped = true;
    }
}
