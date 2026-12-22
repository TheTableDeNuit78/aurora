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
 */
const ACCOUNT = { username: 'marketing', password: 'marketing' };
const POSTERS = '**/assets/marketing/poster/**';
/** A 1 × 1 PNG, for the posters once released. */
const PIXEL = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
    'base64'
);

async function openFilms(page: Page): Promise<Locator> {
    // TMDB and the like come from the internet: cut, as in the captures.
    await page.route('https://**', (route) => route.abort());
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

test('@electron @aurora a Films card with no poster shows its initials at once, drawn, on its own hue', async ({
    dataDir,
    request,
}, testInfo) => {
    test.setTimeout(150_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await page.route(POSTERS, (route) => route.abort());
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
            const engine = (window as typeof window & { axe: typeof axe }).axe;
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
    } finally {
        await closeElectronApp(app);
    }
});

test('@electron @aurora a Films card keeps its colour, then its letters after 300 ms, until its poster fades in over them', async ({
    dataDir,
    request,
}, testInfo) => {
    test.setTimeout(150_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        const held: Route[] = [];
        let released = false;
        const answer = (route: Route) =>
            route.fulfill({
                status: 200,
                contentType: 'image/png',
                body: PIXEL,
            });
        await page.route(POSTERS, (route) =>
            released ? answer(route) : void held.push(route)
        );
        const card = await openFilms(page);
        const initials = initialsOf(card);
        const image = card.locator(
            '.card-thumbnail-container img.stream-icon'
        );
        await expect(image).toHaveCount(1);
        await expect(initials).toHaveClass(/grid-poster-initials--waiting/);

        // The letters wait 300 ms, then show while the poster still loads.
        expect((await drawn(initials)).animationDelay).toBe('0.3s');
        await expect
            .poll(async () => (await drawn(initials)).opacity)
            .toBe('1');
        expect((await drawn(initials)).visibility).toBe('visible');
        await expect(image).not.toHaveClass(/is-loaded/);
        expect(
            await image.evaluate(
                (element) => getComputedStyle(element).opacity
            )
        ).toBe('0');
        await card.screenshot({
            path: testInfo.outputPath('film-affiche-en-attente.png'),
        });

        released = true;
        await Promise.all(held.splice(0).map(answer));
        await expect(image).toHaveClass(/is-loaded/);
        expect(
            await image.evaluate(
                (element) => getComputedStyle(element).transition
            )
        ).toContain('opacity 0.13s');
        await expect
            .poll(() =>
                image.evaluate((element) => getComputedStyle(element).opacity)
            )
            .toBe('1');
        await expect
            .poll(async () => (await drawn(initials)).visibility)
            .toBe('hidden');
    } finally {
        await closeElectronApp(app);
    }
});
