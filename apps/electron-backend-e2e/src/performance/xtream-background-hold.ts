import type { Page } from '@playwright/test';

import type { XtreamControlClient } from './xtream-control-client';
import { XTREAM_BACKGROUND_HELD_ACTION } from './xtream-control-observation-contract';
import type { PreparedXtreamScenario } from './xtream-scenario-driver';

/**
 * R5-e2e-banc-fond (30 Nov 2026): the update in place of the 100k catalog
 * ends about a second after its click (real smoke m3: 1 005 ms), before
 * Aurora's background actions could run. The mock holds the update's last
 * list (its series) from its arrival until the actions are done: the update
 * stays under way — its account busy, Films, Séries and Direct downloaded,
 * the database untouched — and its writes start once it is released.
 */
export const XTREAM_BACKGROUND_HOLD_ID = 'xtream-background-ui-hold';
export const XTREAM_BACKGROUND_HOLD_TIMEOUT_MS = 30_000;
const XTREAM_BACKGROUND_HOLD_POLL_MS = 10;

export interface XtreamBackgroundHoldClock {
    nowMs(): number;
    sleep(ms: number): Promise<void>;
}

const REAL_CLOCK: XtreamBackgroundHoldClock = Object.freeze({
    nowMs: () => performance.now(),
    sleep: (ms: number) =>
        new Promise<void>((resolve) => setTimeout(resolve, ms)),
});

export interface XtreamBackgroundHold {
    /** Resolves once the mock holds the list; refused after the timeout. */
    waitUntilHeld(): Promise<void>;
    /** Lets the list go on; once only, refused if it was never held. */
    release(): Promise<void>;
    /** The failure path's release: never throws, never hides the failure. */
    releaseQuietly(): Promise<void>;
}

/**
 * The background probe under the hold: the actions start once the update
 * holds its last list, and the list goes on once they are done — or once
 * they failed, so that the failure, not a stuck update, is what is told.
 */
export async function runXtreamBackgroundProbeUnderHold<Result>(
    prepared: Pick<PreparedXtreamScenario, 'runBackgroundProbe'>,
    hold: XtreamBackgroundHold,
    actions: (page: Page) => Promise<Result>
): Promise<void> {
    try {
        await prepared.runBackgroundProbe(async ({ page }) => {
            await hold.waitUntilHeld();
            return actions(page);
        });
    } catch (error) {
        await hold.releaseQuietly();
        throw error;
    }
    await hold.release();
}

/** Armed after the observation reset, before the update's click. */
export async function armXtreamBackgroundHold(
    control: Pick<
        XtreamControlClient,
        'holdRequest' | 'releaseHeldRequest' | 'state'
    >,
    clock: XtreamBackgroundHoldClock = REAL_CLOCK
): Promise<XtreamBackgroundHold> {
    await control.holdRequest({
        action: XTREAM_BACKGROUND_HELD_ACTION,
        id: XTREAM_BACKGROUND_HOLD_ID,
        occurrence: 1,
    });
    let released = false;
    const release = async (): Promise<void> => {
        if (released) throw new Error('xtream-background-hold-released-twice');
        released = true;
        await control.releaseHeldRequest(XTREAM_BACKGROUND_HOLD_ID);
    };
    return Object.freeze({
        async waitUntilHeld() {
            const deadline = clock.nowMs() + XTREAM_BACKGROUND_HOLD_TIMEOUT_MS;
            for (;;) {
                const state = await control.state();
                if (state.heldIds.includes(XTREAM_BACKGROUND_HOLD_ID)) return;
                if (clock.nowMs() >= deadline) {
                    throw new Error('xtream-background-hold-not-reached');
                }
                await clock.sleep(XTREAM_BACKGROUND_HOLD_POLL_MS);
            }
        },
        release,
        async releaseQuietly() {
            if (released) return;
            try {
                await release();
            } catch {
                // Not held (the failure came first) or the mock is gone:
                // the teardown closes the app, which aborts the request.
            }
        },
    });
}
