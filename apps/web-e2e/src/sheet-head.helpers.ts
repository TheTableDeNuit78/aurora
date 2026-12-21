import { expect, type Page } from '@playwright/test';

/**
 * Waits until the sheet head is drawn as it stays — the web twin of the
 * Electron tests' `waitForSheetHeadSettled`
 * (`apps/electron-backend-e2e/src/support/sheet-head.ts`): its detail has
 * landed (no grey summary lines left, C141 a), its pictures have arrived (or
 * broken), then everything that moves in it has played — its entrance (6 px
 * over 220 ms), the glide of a part that came in (C145 d3, 0.2 s: each part
 * starts from where it was seen, a new one fades in), the poster's fade. A
 * box read before is read mid-glide: the credits arrive at their place while
 * the buttons still glide down to theirs, so two boxes read one after the
 * other crossed by 1.95 px in the web suite of 26 Nov 2026 at 07:00. Looping
 * animations (a spinner) are left out; bounded to a few rounds, as a glide
 * can start a new one.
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
