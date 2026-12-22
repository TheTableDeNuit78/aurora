import { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

/** Index of the dot marked `aria-current`, i.e. the slide on screen. */
async function activeDotIndex(page: Page): Promise<number> {
    return page
        .getByTestId('dashboard-hero-dot')
        .evaluateAll((dots) =>
            dots.findIndex((dot) => dot.getAttribute('aria-current') === 'true')
        );
}

test.describe('Dashboard hero rotation', () => {
    // The unit tests dispatch `animationend` by hand. This drives the real
    // CSS fill animation of the active dot's fill span, whose `animationend`
    // must reach the span's handler.
    test('advances when the dot fill animation ends and holds while paused', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;

        try {
            // Xtream "recently added" titles alone give the hero several slides.
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            await goToDashboard(page);

            const hero = page.getByTestId('dashboard-hero');
            await expect(hero).toBeVisible();
            await expect
                .poll(() => page.getByTestId('dashboard-hero-dot').count())
                .toBeGreaterThanOrEqual(2);
            // Off the hero, as the next test puts it on.
            await page.mouse.move(1, 1);
            // A short interval so the test does not wait out 6 s per slide.
            await hero.evaluate((element) =>
                (element as HTMLElement).style.setProperty(
                    '--hero-rotation-ms',
                    '600ms'
                )
            );

            const first = await activeDotIndex(page);
            expect(first).toBeGreaterThanOrEqual(0);
            await expect
                .poll(() => activeDotIndex(page), { timeout: 10_000 })
                .not.toBe(first);

            const pause = page.getByTestId('dashboard-hero-pause');
            await pause.click();
            await expect(pause).toHaveAttribute('aria-pressed', 'true');
            await page.mouse.move(1, 1);
            const paused = await activeDotIndex(page);
            // Several intervals: a running fill would have advanced by now.
            await page.waitForTimeout(2_000);
            expect(await activeDotIndex(page)).toBe(paused);

            await pause.click();
            await expect(pause).toHaveAttribute('aria-pressed', 'false');
            await page.mouse.move(1, 1);
            await expect
                .poll(() => activeDotIndex(page), { timeout: 10_000 })
                .not.toBe(paused);
        } finally {
            await closeElectronApp(app);
        }
    });

    // Hugo, 18 Nov 2026 at 00:01: « il ne dure pas 6s mais plus car la barre
    // s'arrete quelques secondes puis repart » — the pointer crossing the
    // hero held its fill. His choice for the old Aurora (C1012 B, 30 Oct
    // 2026): no pause under the pointer; the ⏸ button gives it.
    test('keeps its pace with the pointer resting on it, and after a click on a dot', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;

        try {
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            await goToDashboard(page);

            const hero = page.getByTestId('dashboard-hero');
            await expect(hero).toBeVisible();
            await expect
                .poll(() => page.getByTestId('dashboard-hero-dot').count())
                .toBeGreaterThanOrEqual(3);
            await hero.evaluate((element) =>
                (element as HTMLElement).style.setProperty(
                    '--hero-rotation-ms',
                    '600ms'
                )
            );

            // The pointer on the middle of the showcase, and left there.
            const box = await hero.boundingBox();
            expect(box).not.toBeNull();
            await page.mouse.move(
                (box?.x ?? 0) + (box?.width ?? 0) / 2,
                (box?.y ?? 0) + (box?.height ?? 0) / 3
            );
            await expect(hero).not.toHaveClass(/hero--paused/);
            const under = await activeDotIndex(page);
            // Five intervals: a fill held by the pointer would never end.
            await expect
                .poll(() => activeDotIndex(page), { timeout: 3_000 })
                .not.toBe(under);

            // A click leaves the focus on the dot: the rotation goes on.
            const dots = page.getByTestId('dashboard-hero-dot');
            const target =
                ((await activeDotIndex(page)) + 1) % (await dots.count());
            await dots.nth(target).click();
            await expect(dots.nth(target)).toHaveAttribute(
                'aria-current',
                'true'
            );
            await expect(hero).not.toHaveClass(/hero--paused/);
            await expect
                .poll(() => activeDotIndex(page), { timeout: 3_000 })
                .not.toBe(target);
        } finally {
            await closeElectronApp(app);
        }
    });

    // The second cause, measured in the live window on 18 Nov 2026 at 00:16:
    // no frame drawn for 1.3 s, the fill stood still and its title lasted
    // 7.2 s. Here the real fill is set back by 1.5 s halfway through, as
    // such a stall leaves it: the title must still last its own time.
    test('ends each title on time even when its fill falls behind', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;

        try {
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            await goToDashboard(page);

            const hero = page.getByTestId('dashboard-hero');
            await expect(hero).toBeVisible();
            await expect
                .poll(() => page.getByTestId('dashboard-hero-dot').count())
                .toBeGreaterThanOrEqual(2);
            await page.mouse.move(1, 1);

            const lasted = await hero.evaluate(async (element) => {
                const host = element as HTMLElement;
                host.style.setProperty('--hero-rotation-ms', '3000ms');
                const activeDot = () =>
                    host.querySelector(
                        '[data-test-id=dashboard-hero-dot][aria-current=true]'
                    );
                const nextTitle = (from: Element | null) =>
                    new Promise<number>((resolve) => {
                        const observer = new MutationObserver(() => {
                            if (activeDot() !== from) {
                                observer.disconnect();
                                resolve(performance.now());
                            }
                        });
                        observer.observe(host, {
                            subtree: true,
                            attributes: true,
                            attributeFilter: ['aria-current'],
                        });
                    });
                // A fresh title: its fill and its clock start together.
                const start = await nextTitle(activeDot());
                const dot = activeDot();
                await new Promise((resolve) => setTimeout(resolve, 1500));
                const fill = host.querySelector(
                    '.hero__dot--active .hero__dot-fill'
                ) as HTMLElement;
                const animation = fill.getAnimations()[0];
                animation.currentTime = Math.max(
                    0,
                    Number(animation.currentTime) - 1500
                );
                return (await nextTitle(dot)) - start;
            });
            // Without the guard: about 4.5 s.
            expect(lasted).toBeGreaterThan(2_900);
            expect(lasted).toBeLessThan(3_700);
        } finally {
            await closeElectronApp(app);
        }
    });
});
