import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// Back from a film page to a scrolled grid (case 6 of TESTS.md, seen by the 5
// on Hugo's profile, 22 Nov 2026 at 00:11). The grid puts its scroll back a
// frame or two after its first render (`category-content-view`: two frames,
// then `restoreScrollPosition`). D604 flew a copy of the poster back onto its
// card; C150 c (Hugo, 27 Nov 2026 at 02:12: « le fait que la fiche glisse vers
// sa position, je kiffais pas trop ») took the flight away, both ways. What
// stays: the grid back where it was, the card where it was clicked, shown.
// ---------------------------------------------------------------------------

/** Anything laid over the page for a flight, from now on. */
async function watchForCopies(page: Page): Promise<void> {
    await page.evaluate(() => {
        const state = { copies: 0 };
        Object.assign(window, { __copies: state });
        const isCopy = (node: Node) =>
            node instanceof HTMLElement &&
            (node.getAttribute('data-test-id') === 'poster-flight' ||
                node.classList.contains('poster-flight'));
        new MutationObserver((records) => {
            for (const record of records)
                for (const node of record.addedNodes)
                    if (isCopy(node)) state.copies++;
        }).observe(document.body, { childList: true, subtree: true });
    });
}

const copiesSeen = (page: Page) =>
    page.evaluate(
        () =>
            (window as unknown as { __copies: { copies: number } }).__copies
                .copies
    );

test.describe('Aurora: back to a scrolled grid, the card is where it was, with no flight (C150 c)', () => {
    test('the grid scrolls back to its place and shows the card, and no copy flies either way', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const grid = page.locator(
            'app-grid-list.category-content-grid--showcase'
        );
        const cards = grid.locator('mat-card[data-poster-flight]');
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-movies').click();
            await expect(cards.first()).toBeVisible({ timeout: 30_000 });

            // Scrolled as on Hugo's profile (354 px), then a card on screen.
            await grid.evaluate((element) => element.scrollTo({ top: 354 }));
            await expect
                .poll(() => grid.evaluate((element) => element.scrollTop))
                .toBeGreaterThan(300);
            const scrolled = await grid.evaluate(
                (element) => element.scrollTop
            );
            // The first card whose poster starts below the grid's top edge.
            const key = await grid.evaluate((element) => {
                const top = element.getBoundingClientRect().top;
                const found = [
                    ...element.querySelectorAll<HTMLElement>(
                        'mat-card[data-poster-flight]'
                    ),
                ].find(
                    (candidate) =>
                        (candidate
                            .querySelector('.card-thumbnail-container')
                            ?.getBoundingClientRect().top ?? -1) >= top
                );
                return found?.getAttribute('data-poster-flight') ?? null;
            });
            expect(key).toBeTruthy();
            const opened = grid.locator(
                `mat-card[data-poster-flight=${JSON.stringify(key)}]`
            );
            const poster = opened.locator('.card-thumbnail-container');
            const before = await poster.boundingBox();

            // The way there: no copy laid over the page.
            await watchForCopies(page);
            await opened.click();
            await expect(
                page.locator('app-content-hero .poster').first()
            ).toBeVisible({ timeout: 30_000 });
            expect(await copiesSeen(page)).toBe(0);

            // The grid puts its scroll back late, as on Hugo's profile (its
            // big catalog still loading): its first restoring scrollTo waits
            // 150 ms (the mock's 40 films are back within a frame).
            await page.evaluate((delay) => {
                const original = Element.prototype.scrollTo;
                let delayed = false;
                Element.prototype.scrollTo = function (
                    this: Element,
                    ...args: unknown[]
                ) {
                    const top =
                        typeof args[0] === 'object' && args[0] !== null
                            ? ((args[0] as ScrollToOptions).top ?? 0)
                            : Number(args[1] ?? 0);
                    if (
                        !delayed &&
                        top > 0 &&
                        this.matches(
                            'app-grid-list.category-content-grid--showcase'
                        )
                    ) {
                        delayed = true;
                        setTimeout(
                            () => Reflect.apply(original, this, args),
                            delay
                        );
                        return;
                    }
                    Reflect.apply(original, this, args);
                } as typeof Element.prototype.scrollTo;
            }, 150);
            // Off the card: a hovered poster lifts 4px (as before the click).
            await page.mouse.move(5, 5);
            await page.keyboard.press('Escape');

            // The grid scrolled back to where it was…
            await expect
                .poll(() => grid.evaluate((element) => element.scrollTop), {
                    timeout: 10_000,
                })
                .toBeGreaterThan(scrolled - 3);
            expect(
                Math.abs(
                    (await grid.evaluate((element) => element.scrollTop)) -
                        scrolled
                )
            ).toBeLessThanOrEqual(2);
            // …the card is back where it was clicked, and shown…
            await expect
                .poll(async () => (await poster.boundingBox())?.y ?? -1)
                .toBeCloseTo(before?.y ?? 0, 0);
            const after = await poster.boundingBox();
            expect(after).not.toBeNull();
            expect(before).not.toBeNull();
            expect(
                Math.abs((after?.y ?? 0) - (before?.y ?? 0))
            ).toBeLessThanOrEqual(2);
            expect(
                Math.abs((after?.x ?? 0) - (before?.x ?? 0))
            ).toBeLessThanOrEqual(2);
            expect(
                await poster.evaluate(
                    (element) => getComputedStyle(element).visibility
                )
            ).toBe('visible');
            // …and nothing flew back onto it.
            expect(await copiesSeen(page)).toBe(0);
            await page.screenshot({
                path: test
                    .info()
                    .outputPath('affiche-retour-grille-defilee.png'),
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
