import type { Page } from '@playwright/test';

/**
 * 3O-ESSAIS-LONGS-ATTENTES-F5 (15 Dec 2026): a test that waited a minute of
 * the app's own for real now moves the app's clock on — Playwright's fake
 * clock, installed with `page.clock.install()` before the timer is set. Each
 * timer of the app due within `ms` fires once, as when a laptop wakes after
 * that long.
 */
const skipTime = (page: Page, ms: number): Promise<void> =>
    page.clock.fastForward(Math.max(0, Math.round(ms)));

/**
 * 3O-ESSAIS-LONGS-PAS-2-F2 (16 Dec 2026): `ms` of the app's time for a proof
 * that nothing happens in it — « nothing asked in
 * 30 s » — in a fraction of it, real. One jump fires each due timer once
 * only: a loop that sets itself again (the room read again every 2 s, the
 * 250 ms between two channels) would move a single step, and the proof
 * would shrink to « nothing at the first step ». So the time passes by
 * steps of `stepMs`, with `realPauseMs` of real time after each (Node's
 * timer: the page's fake clock never touches it) for the network and the
 * promises — each loop of the app moves on as it would for real. The app's
 * clock keeps flowing during each pause: it lives a little more than `ms`,
 * never less than the wait this replaces.
 */
export async function passTime(
    page: Page,
    ms: number,
    stepMs = 1_000,
    realPauseMs = 250
): Promise<void> {
    for (let passed = 0; passed < ms; passed += stepMs) {
        await skipTime(page, Math.min(stepMs, ms - passed));
        await new Promise((resolve) => setTimeout(resolve, realPauseMs));
    }
}
