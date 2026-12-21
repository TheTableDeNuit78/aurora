import type { Page } from '@playwright/test';
import { expect } from '../electron-test-fixtures';

/**
 * Waits until the sheet head is drawn as it stays: its detail has landed (no
 * grey summary lines left, C141 a), its pictures have arrived (or broken),
 * then everything that moves in it has played — its entrance (the old
 * `fadeUp`, 6 px over 220 ms), the glide of a summary that came in and the
 * fade of a poster that gave way (C145 d3, 0.2 s each), the poster's own
 * 130 ms fade in. A box read before is read mid-motion: the title opened
 * from its card is there before the detail, so waiting for it is not enough;
 * a poster still on its way fades in between two captures (one run in three
 * of #33). Looping animations (a spinner) are left out; bounded to a few
 * rounds, as a glide can start a new one.
 */
export async function waitForSheetHeadSettled(page: Page): Promise<void> {
    await expect(
        page.locator('[data-test-id="hero-pending-description"]')
    ).toHaveCount(0, { timeout: 20_000 });
    await page
        .locator('app-content-hero .hero__content')
        .first()
        .evaluate(async (head) => {
            const nextFrame = () =>
                new Promise((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(resolve))
                );
            await Promise.all(
                Array.from(head.querySelectorAll('img')).map((picture) =>
                    picture.complete
                        ? undefined
                        : new Promise((resolve) => {
                              picture.addEventListener('load', resolve, {
                                  once: true,
                              });
                              picture.addEventListener('error', resolve, {
                                  once: true,
                              });
                              setTimeout(resolve, 10_000);
                          })
                )
            );
            await nextFrame();
            for (let round = 0; round < 10; round++) {
                const playing = head
                    .getAnimations({ subtree: true })
                    .filter(
                        (animation) =>
                            animation.effect?.getTiming().iterations !==
                                Infinity && animation.playState !== 'finished'
                    );
                if (playing.length === 0) return;
                await Promise.all(
                    playing.map((animation) =>
                        animation.finished.catch(() => undefined)
                    )
                );
                await nextFrame();
            }
        });
}
