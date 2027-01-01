/**
 * Work on thousands of rows, a few at a step. The PC and the screens do all of
 * it at once; the phone's search lets a touch go in between, and the next
 * letter stops it (`SearchTurn.run`): one rule for both.
 */
export type Steps<T> = Generator<void, T, void>;

/** A yield every so many rows: none of the rules reads one in over 10 µs. */
export const ROWS_A_STEP = 200;

/** All the steps, at once. */
export function allSteps<T>(steps: Steps<T>): T {
    for (;;) {
        const step = steps.next();
        if (step.done) return step.value;
    }
}
