import type { JourneyMockRequest } from './journey-mock-request-ledger';

/**
 * The renderer's clock against this process's. Both stamp with
 * `performance.timeOrigin + performance.now()`, but the origin is read once,
 * when the process starts, and the rest counts on a clock the system never
 * corrects: once the host's time has been adjusted, a process started minutes
 * earlier (the test) and a fresh one (the app) give the same instant two
 * epochs, milliseconds apart. The first request a click causes arrives 3 to
 * 6 ms after it, so on a CI runner it was counted before the click, and the
 * iteration rejected (3O-PARCOURS-LECTURE-DEMANDE-AVANT-CLIC-F2).
 */
export interface JourneyRendererClock {
    /** The renderer's epoch minus this process's, at the same instant. */
    readonly aheadMs: number;
    /** Round trip of the reading kept: `aheadMs` is right within its half. */
    readonly roundTripMs: number;
}

const READINGS = 9;

/**
 * Reads the renderer's epoch several times and keeps the reading with the
 * shortest round trip, taken as halfway between its two ends. Read right
 * after the terminal event: the counters are final by then, and the two
 * clocks do not drift apart in the few hundred ms since the click.
 */
export async function readJourneyRendererClock(
    readRendererEpochMs: () => Promise<number>,
    now: () => number = () => performance.timeOrigin + performance.now()
): Promise<JourneyRendererClock> {
    let best: JourneyRendererClock | null = null;
    for (let reading = 0; reading < READINGS; reading += 1) {
        const askedMs = now();
        const rendererMs = await readRendererEpochMs();
        const answeredMs = now();
        const roundTripMs = answeredMs - askedMs;
        if (best === null || roundTripMs < best.roundTripMs) {
            best = {
                aheadMs: rendererMs - (askedMs + answeredMs) / 2,
                roundTripMs,
            };
        }
    }
    if (best === null || !Number.isFinite(best.aheadMs)) {
        throw new Error('journey-renderer-clock-unreadable');
    }
    return Object.freeze(best);
}

/** The ledger's requests, their arrival told on the renderer's clock. */
export function onJourneyRendererClock(
    requests: readonly JourneyMockRequest[],
    clock: JourneyRendererClock
): readonly JourneyMockRequest[] {
    return requests.map((entry) => ({
        ...entry,
        epochMs: entry.epochMs + clock.aheadMs,
    }));
}
