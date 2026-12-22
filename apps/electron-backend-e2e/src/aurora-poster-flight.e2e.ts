import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

/**
 * D604 without its flight — C150 c (Hugo, 27 Nov 2026 at 02:12: « le fait que
 * la fiche glisse vers sa position, je kiffais pas trop »). A film card hands
 * its sheet the poster it painted: the sheet shows it in its place from its
 * first frame, and nothing flies, neither to the sheet nor back to the card.
 * The lock of the cause: a copy laid over the page, a poster hidden, faded or
 * moving while the sheet opens, and these fail — whatever the machine's load.
 * On Films and the `marketing` account, whose posters the mock server paints.
 * (These ran in the web build on « Nouveautés » until R3 took that page away,
 * Hugo, 29 Nov 2026 at 20:42 and 20:48, C215 a; the scrolled grid's way back
 * is `aurora-poster-flight-scrolled.e2e.ts`.)
 */
const ACCOUNT = { username: 'marketing', password: 'marketing' };

interface PosterFrame {
    /** x, y, width, height of the sheet's poster box. */
    readonly box: readonly [number, number, number, number];
    /** Its computed visibility is `visible`. */
    readonly visible: boolean;
    /** Its opacity, times its ancestors' (a fade or a rise shows here). */
    readonly opacity: number;
    /** A loaded picture shows in it (not a shimmer, not the bare avatar). */
    readonly painted: boolean;
    /** ms since the watch began. */
    readonly at: number;
}

interface Watch {
    copies: number;
    frames: PosterFrame[];
    done: boolean;
}

async function openFilms(page: Page): Promise<Locator> {
    await page.route('https://**', (route) => route.abort());
    await page.setViewportSize({ width: 1600, height: 900 });
    await addXtreamPortal(page, ACCOUNT);
    await waitForXtreamWorkspaceReady(page);
    await page.getByTestId('bar-tab-movies').click();
    const card = page
        .locator('app-grid-list.grid-list--aurora mat-card[data-poster-flight]')
        .first();
    await expect(card.locator('img.stream-icon.is-loaded')).toBeVisible({
        timeout: 30_000,
    });
    return card;
}

/**
 * From now on, for 1 s: any copy laid over the page, and at each frame the
 * box (`selector`, its first match) as painted.
 */
async function watch(page: Page, selector: string) {
    await page.evaluate((target) => {
        const state: Watch = { copies: 0, frames: [], done: false };
        Object.assign(window, { __watch: state });
        const isCopy = (node: Node) =>
            node instanceof HTMLElement &&
            (node.getAttribute('data-test-id') === 'poster-flight' ||
                node.classList.contains('poster-flight'));
        const observer = new MutationObserver((records) => {
            for (const record of records)
                for (const node of record.addedNodes)
                    if (isCopy(node)) state.copies++;
        });
        observer.observe(document.body, { childList: true, subtree: true });
        const start = performance.now();
        const frame = () => {
            const box = document.querySelector<HTMLElement>(target);
            if (box) {
                const rect = box.getBoundingClientRect();
                let opacity = 1;
                for (
                    let node: Element | null = box;
                    node;
                    node = node.parentElement
                )
                    opacity *= Number(getComputedStyle(node).opacity);
                const painted = Array.from(box.querySelectorAll('img')).some(
                    (image) =>
                        image.complete &&
                        image.naturalWidth > 0 &&
                        Number(getComputedStyle(image).opacity) > 0.99 &&
                        getComputedStyle(image).display !== 'none'
                );
                state.frames.push({
                    box: [rect.x, rect.y, rect.width, rect.height],
                    visible: getComputedStyle(box).visibility === 'visible',
                    opacity,
                    painted,
                    at: Math.round(performance.now() - start),
                });
            }
            if (performance.now() - start < 1000) requestAnimationFrame(frame);
            else {
                observer.disconnect();
                state.done = true;
            }
        };
        requestAnimationFrame(frame);
    }, selector);
}

async function watched(page: Page): Promise<Watch> {
    await expect
        .poll(() =>
            page.evaluate(
                () => (window as unknown as { __watch: Watch }).__watch.done
            )
        )
        .toBe(true);
    return page.evaluate(
        () => (window as unknown as { __watch: Watch }).__watch
    );
}

async function boxOf(locator: Locator) {
    const box = await locator.boundingBox();
    if (!box) throw new Error('no box');
    return box;
}

const SHEET_POSTER = 'app-content-hero .poster';

/** The sheet's poster: there, shown, still and painted from its first frame. */
function expectPosedFromItsFirstFrame(seen: Watch) {
    expect(seen.copies).toBe(0);
    expect(seen.frames.length).toBeGreaterThan(5);
    const [first] = seen.frames;
    for (const frame of seen.frames) {
        expect(frame.visible).toBe(true);
        expect(frame.opacity).toBeGreaterThan(0.99);
        expect(frame.painted).toBe(true);
        for (let side = 0; side < 4; side++)
            expect(
                Math.abs(frame.box[side] - first.box[side])
            ).toBeLessThanOrEqual(1);
    }
}

test.describe('Aurora: a film card hands its poster to its sheet, nothing flies (C150 c)', () => {
    test('no copy flies, the poster is in its place from its first frame', async ({
        dataDir,
        request,
    }, testInfo) => {
        test.setTimeout(150_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            const card = await openFilms(page);
            await watch(page, SHEET_POSTER);
            await card.click();
            const seen = await watched(page);
            console.log(`AFFICHE ${JSON.stringify(seen)}`);
            expectPosedFromItsFirstFrame(seen);
            // The sheet entered without its rise: the poster stays where it is.
            await expect(
                page.locator('app-content-hero .hero__content').first()
            ).toHaveClass(/hero__content--flown/);
            await expect(page.locator(SHEET_POSTER).first()).not.toHaveClass(
                /poster--awaiting/
            );
            await page.screenshot({
                path: testInfo.outputPath('affiche-posee.png'),
            });
        } finally {
            await closeElectronApp(app);
        }
    });

    test('back from its sheet, nothing flies back: the card is shown in its place', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(150_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            const card = await openFilms(page);
            const key = await card.getAttribute('data-poster-flight');
            const back = page.locator(
                `mat-card[data-poster-flight="${key}"] .card-thumbnail-container`
            );
            // On Films, the first row ends under the window's edge (the
            // showcase above it): the click scrolls the card fully into view
            // first, and the way back restores that scroll. Measure the card
            // where the click leaves it.
            await card.scrollIntoViewIfNeeded();
            const before = await boxOf(back);
            await card.click();
            await expect(page.locator(SHEET_POSTER).first()).toBeVisible();

            await watch(
                page,
                `mat-card[data-poster-flight="${key}"] .card-thumbnail-container`
            );
            await page.mouse.move(5, 5);
            await page.keyboard.press('Escape');
            const seen = await watched(page);
            expect(seen.copies).toBe(0);
            expect(seen.frames.length).toBeGreaterThan(5);
            for (const frame of seen.frames) expect(frame.visible).toBe(true);
            const after = await boxOf(back);
            expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1);
            expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('under « reduce motion », the card hands its poster all the same, posed from its first frame', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(150_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.emulateMedia({ reducedMotion: 'reduce' });
            const card = await openFilms(page);
            await watch(page, SHEET_POSTER);
            await card.click();
            const seen = await watched(page);
            expectPosedFromItsFirstFrame(seen);
        } finally {
            await closeElectronApp(app);
        }
    });
});
