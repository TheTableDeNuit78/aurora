import type { Locator, Page, Route } from '@playwright/test';
import axe from 'axe-core';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    expectRendererReloadedOnRoute,
    reloadFromMainProcess,
} from './renderer-reload.support';

/**
 * The old Films card's avatar (`notes/ecrans-ancien/films.md:663-669`): the
 * title's initials on a hue of its own until the poster paints — the letters
 * after 300 ms (its D1200) —, then the poster fades in over them in 130 ms;
 * with no poster, or a broken one, the initials at once, where IPTVnator drew
 * its grey `default-poster.png`.
 *
 * On Films, whose grid has the old cards in the app. (These checks ran in the
 * web build on « Nouveautés » until R3 took that page away, Hugo, 29 Nov 2026
 * at 20:42 and 20:48, C215 a: the web build's Films keeps IPTVnator's card.)
 * The `marketing` account, whose posters the mock server draws, held or
 * refused here.
 *
 * Then, on the same page, what a film card does with the poster it painted
 * (it was `aurora-poster-flight.e2e.ts`): D604 without its flight — C150 c
 * (Hugo, 27 Nov 2026 at 02:12: « le fait que la fiche glisse vers sa position,
 * je kiffais pas trop »). It hands it to its sheet: the sheet shows it in its
 * place from its first frame, and nothing flies, neither to the sheet nor
 * back to the card. The lock of the cause: a copy laid over the page, a poster
 * hidden, faded or moving while the sheet opens, and these fail — whatever the
 * machine's load. (The scrolled grid's way back: `aurora-films-showcase`.)
 */
const ACCOUNT = { username: 'marketing', password: 'marketing' };
const POSTERS = '**/assets/marketing/poster/**';

async function openFilms(page: Page): Promise<Locator> {
    // TMDB and the like come from the internet: cut, as in the captures.
    await page.route(/^https:\/\//, (route) => route.abort());
    await page.setViewportSize({ width: 1600, height: 900 });
    await addXtreamPortal(page, ACCOUNT);
    await waitForXtreamWorkspaceReady(page);
    await page.getByTestId('bar-tab-movies').click();
    const card = page
        .locator('app-grid-list.grid-list--aurora mat-card')
        .first();
    await expect(card).toBeVisible({ timeout: 30_000 });
    return card;
}

const initialsOf = (card: Locator) => card.locator('.grid-poster-initials');
const drawn = (initials: Locator) =>
    initials.evaluate((element) => {
        const letters = getComputedStyle(element, '::before');
        const box = getComputedStyle(element);
        return {
            content: letters.content,
            opacity: letters.opacity,
            lettersVisibility: letters.visibility,
            animationName: letters.animationName,
            animationDelay: letters.animationDelay,
            fontSize: box.fontSize,
            fontWeight: box.fontWeight,
            color: box.color,
            background: box.backgroundImage,
            visibility: box.visibility,
            data: element.getAttribute('data-initials') ?? '',
            text: element.textContent ?? '',
        };
    });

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

/** The card of that rank among those that hand their poster, once painted. */
async function paintedCard(page: Page, rank: number): Promise<Locator> {
    const card = page
        .locator('app-grid-list.grid-list--aurora mat-card[data-poster-flight]')
        .nth(rank);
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

test('@electron @aurora a Films card with no poster shows its initials at once, drawn, on its own hue; with one, its letters until it fades in, then it hands it to its sheet, nothing flying either way', async ({
    dataDir,
    request,
}, testInfo) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    // What the poster server answers, one step after the other.
    let posters: 'refused' | 'held' | 'drawn' = 'refused';
    const held: Route[] = [];
    try {
        await page.route(POSTERS, (route) => {
            if (posters === 'refused') return route.abort();
            if (posters === 'held') return void held.push(route);
            return route.continue();
        });
        const card = await openFilms(page);
        const initials = initialsOf(card);
        await expect(initials).toBeVisible();
        // The broken poster is gone, and IPTVnator's grey picture never comes.
        await expect(card.locator('.card-thumbnail-container img')).toHaveCount(
            0
        );

        const shown = await drawn(initials);
        expect(shown.data).toMatch(/^[\p{Lu}\p{N}]{1,2}$/u);
        expect(shown.content).toBe(`"${shown.data}"`);
        // Drawn, not written: no text for axe to weigh against the card's name.
        expect(shown.text).toBe('');
        expect(shown.animationName).toBe('none');
        expect(shown.opacity).toBe('1');
        expect(shown.fontSize).toBe('18px');
        expect(shown.fontWeight).toBe('700');
        expect(shown.color).toBe('rgba(255, 255, 255, 0.82)');
        expect(shown.background).toContain('linear-gradient(140deg');

        await page.evaluate(axe.source);
        const mismatches = await page.evaluate(async () => {
            const engine = (
                window as typeof window & { axe: typeof import('axe-core') }
            ).axe;
            const result = await engine.run('app-grid-list.grid-list--aurora', {
                runOnly: ['label-content-name-mismatch'],
                resultTypes: ['violations'],
            });
            return result.violations.flatMap((violation) =>
                violation.nodes.map((node) => node.target.join(' '))
            );
        });
        expect(mismatches).toEqual([]);

        await page
            .locator('app-grid-list.grid-list--aurora')
            .first()
            .screenshot({ path: testInfo.outputPath('films-initiales.png') });

        await test.step('its colour, then its letters after 300 ms, until its poster fades in over them', async () => {
            // The grid remembers the posters that broke: a page anew.
            posters = 'held';
            await reloadFromMainProcess(app);
            await expectRendererReloadedOnRoute(page, /\/vod/);
            await expect(card).toBeVisible({ timeout: 30_000 });
            const image = card.locator(
                '.card-thumbnail-container img.stream-icon'
            );
            await expect(image).toHaveCount(1);
            await expect(initials).toHaveClass(/grid-poster-initials--waiting/);

            // The letters wait 300 ms, then show while the poster still loads.
            expect((await drawn(initials)).animationDelay).toBe('0.3s');
            await expect
                .poll(async () => (await drawn(initials)).lettersVisibility)
                .toBe('visible');
            await expect(image).not.toHaveClass(/is-loaded/);
            expect(
                await image.evaluate(
                    (element) => getComputedStyle(element).opacity
                )
            ).toBe('0');
            await card.screenshot({
                path: testInfo.outputPath('film-affiche-en-attente.png'),
            });

            posters = 'drawn';
            await Promise.all(held.splice(0).map((route) => route.continue()));
            await expect(image).toHaveClass(/is-loaded/);
            expect(
                await image.evaluate(
                    (element) => getComputedStyle(element).transition
                )
            ).toContain('opacity 0.13s');
            await expect
                .poll(() =>
                    image.evaluate(
                        (element) => getComputedStyle(element).opacity
                    )
                )
                .toBe('1');
            await expect
                .poll(async () => {
                    const { visibility, lettersVisibility } =
                        await drawn(initials);
                    return [visibility, lettersVisibility];
                })
                .toEqual(['hidden', 'hidden']);
        });

        // The posters are painted: for each step, a film never opened yet.
        const grid = page.locator('app-grid-list.grid-list--aurora').first();
        let scrolled = 0;

        await test.step('no copy flies, the poster is in its place from its first frame', async () => {
            const first = await paintedCard(page, 0);
            await first.scrollIntoViewIfNeeded();
            scrolled = await grid.evaluate((element) => element.scrollTop);
            await watch(page, SHEET_POSTER);
            await first.click();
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
        });

        await test.step('back from its sheet, nothing flies back: the card is shown in its place', async () => {
            // Out of the sheet above first: the grid puts its scroll back a
            // frame or two after it shows.
            await page.mouse.move(5, 5);
            await page.keyboard.press('Escape');
            await expect
                .poll(async () =>
                    Math.abs(
                        (await grid.evaluate((element) => element.scrollTop)) -
                            scrolled
                    )
                )
                .toBeLessThanOrEqual(2);

            const second = await paintedCard(page, 1);
            const key = await second.getAttribute('data-poster-flight');
            const back = page.locator(
                `mat-card[data-poster-flight="${key}"] .card-thumbnail-container`
            );
            // On Films, the first row ends under the window's edge (the
            // showcase above it): the click scrolls the card fully into view
            // first, and the way back restores that scroll. Measure the card
            // where the click leaves it.
            await second.scrollIntoViewIfNeeded();
            const before = await boxOf(back);
            await second.click();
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
        });

        // Last: the pages after it would keep the setting.
        await test.step('under « reduce motion », the card hands its poster all the same, posed from its first frame', async () => {
            await page.emulateMedia({ reducedMotion: 'reduce' });
            const third = await paintedCard(page, 2);
            await watch(page, SHEET_POSTER);
            await third.click();
            const seen = await watched(page);
            expectPosedFromItsFirstFrame(seen);
        });
    } finally {
        await closeElectronApp(app);
    }
});
