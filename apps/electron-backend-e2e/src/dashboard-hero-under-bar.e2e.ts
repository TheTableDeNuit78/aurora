import type { Page } from '@playwright/test';
import { AURORA_ELSEWHERE_PLAYING_EVENT } from '@iptvnator/shared/interfaces';
import {
    AURORA_PHONE_FILM_GLOBAL,
    type AuroraPhoneFilm,
} from '@iptvnator/shared/interfaces/aurora-playing-film';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    openSettings,
    openWorkspaceSection,
    resetMockServers,
    saveSettings,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { openDownloads } from './workspace-bar.helpers';

// ---------------------------------------------------------------------------
// The old Aurora's home page (Hugo, 17 Nov 2026: "le même truc qu'avant dans
// l'ancien projet"): the showcase runs up under the 90px top bar, which
// drops its background and blur over it and writes in white on a veil; once
// less than 144px of the showcase is left in sight, the rows scroll under a
// bar back to its 90 % page colour and 18px blur. Films opens on the same
// showcase; Direct runs under the bar too (T12-D3), the bar at rest there
// (nothing passes under it);
// every other page starts under the bar, as before.
// ---------------------------------------------------------------------------

interface BarLook {
    overContent: boolean;
    overShowcase: boolean;
    background: string;
    filter: string;
    veil: string;
    tab: string;
}

function barLook(page: Page): Promise<BarLook> {
    return page
        .locator('app-workspace-shell-rail .app-rail')
        .evaluate((bar) => {
            const style = getComputedStyle(bar);
            const tab = bar.querySelector('.bar-tab:not(.is-active)');
            return {
                overContent: bar.classList.contains('is-over-content'),
                overShowcase: bar.classList.contains('is-over-showcase'),
                background: style.backgroundColor,
                filter: style.backdropFilter,
                veil: getComputedStyle(bar, '::before').opacity,
                tab: tab ? getComputedStyle(tab).color : '',
            };
        });
}

/** The bar's look once its 220ms transitions have settled. */
async function settledBarLook(page: Page): Promise<BarLook> {
    let last = '';
    await expect
        .poll(async () => {
            const look = JSON.stringify(await barLook(page));
            const settled = look === last;
            last = look;
            return settled;
        })
        .toBe(true);
    return JSON.parse(last) as BarLook;
}

function scrollContent(page: Page, top: number): Promise<number> {
    return page.locator('.workspace-content').evaluate((content, y) => {
        content.scrollTo({ top: y, behavior: 'instant' });
        return content.scrollTop;
    }, top);
}

const overShowcase = {
    overContent: true,
    overShowcase: true,
    background: 'rgba(0, 0, 0, 0)',
    filter: 'none',
    veil: '1',
    tab: 'rgb(244, 244, 248)',
};

const rail = 'dashboard-xtream-recently-added-rail';

/**
 * The Home rails' arrows (V, Hugo, 18 Nov 2026 at 14:04: « réduire au maximum,
 * sans régression »). A rail no longer reads its track while the page renders
 * — that forced a layout per rail, 4.67 of the Home's 29.4 ms — but on the
 * ResizeObserver's first notice, after the browser's own layout. In a real
 * Chromium, an overflowing rail must still arm « Scroll right » on its own,
 * show it on hover, and arm « Scroll left » once scrolled.
 */
async function armsTheRailArrows(page: Page): Promise<void> {
    const section = page.getByTestId(rail);
    const track = page.getByTestId(`${rail}-track`);
    await expect(track.getByTestId(`${rail}-card-link`).nth(5)).toBeVisible({
        timeout: 30_000,
    });

    // The proof is not empty: the rail overflows, at its start.
    const overflow = await track.evaluate((element) => ({
        hidden: element.scrollWidth - element.clientWidth,
        left: element.scrollLeft,
    }));
    expect(overflow.hidden).toBeGreaterThan(4);
    expect(overflow.left).toBeLessThanOrEqual(4);

    const right = section.locator('.rail__chev--right');
    const left = section.locator('.rail__chev--left');
    // Armed with no scroll and no hover, the left one not.
    await expect(right).toHaveClass(/rail__chev--visible/);
    await expect(left).not.toHaveClass(/rail__chev--visible/);

    // Shown on hover, as before.
    await section.hover();
    await expect
        .poll(() =>
            right.evaluate((button) => getComputedStyle(button).opacity)
        )
        .toBe('1');
    await page.screenshot({
        path: test.info().outputPath('accueil-rangee-fleches.png'),
    });

    // A click scrolls the track; the left arrow is armed then.
    await right.click();
    await expect
        .poll(() => track.evaluate((element) => element.scrollLeft))
        .toBeGreaterThan(4);
    await expect(left).toHaveClass(/rail__chev--visible/);
}

const rangee = rail;

type Position = { top: number; left: number; max: number };

/**
 * Le Retour d'une fiche remet l'Accueil là où il était (Hugo, 18 nov. 2026 à 02:13 : « quand je clique sur une fiche
 * de film et que je fais retour je retourne pas au j'y etais mais pas loin »). La page défile dans le conteneur de la
 * coque (`.workspace-content`), qui reste d'un écran à l'autre ; une rangée défile aussi en largeur.
 */
async function returnsToItsPlace(page: Page): Promise<void> {
    const position = (): Promise<Position> =>
        page.evaluate((id) => {
            const conteneur =
                document.querySelector<HTMLElement>('.workspace-content');
            const piste = document.querySelector<HTMLElement>(
                `[data-test-id="${id}-track"]`
            );
            return {
                top: Math.round(conteneur?.scrollTop ?? -1),
                left: Math.round(piste?.scrollLeft ?? -1),
                max: Math.round(
                    (conteneur?.scrollHeight ?? 0) -
                        (conteneur?.clientHeight ?? 0)
                ),
            };
        }, rangee);
    const piste = page.getByTestId(`${rangee}-track`);
    await expect(piste.getByTestId(`${rangee}-card-link`).nth(5)).toBeVisible({
        timeout: 30_000,
    });

    // Là où Hugo était : la page descendue jusqu'à la rangée, la rangée poussée vers la droite. La rangée revient
    // seule à son début quand ses cartes arrivent : la pousser jusqu'à ce qu'elle y reste (deux relevés pareils).
    let dernier = -1;
    await expect
        .poll(
            async () => {
                const vue = await page.evaluate((id) => {
                    const conteneur =
                        document.querySelector<HTMLElement>(
                            '.workspace-content'
                        );
                    const rail = document.querySelector<HTMLElement>(
                        `[data-test-id="${id}"]`
                    );
                    const piste = document.querySelector<HTMLElement>(
                        `[data-test-id="${id}-track"]`
                    );
                    if (!conteneur || !rail || !piste)
                        throw new Error('rangée introuvable');
                    const haut =
                        rail.getBoundingClientRect().top -
                        conteneur.getBoundingClientRect().top -
                        40;
                    if (Math.abs(haut) > 2) conteneur.scrollTop += haut;
                    if (piste.scrollLeft < 100) {
                        piste.scrollLeft = Math.min(
                            400,
                            piste.scrollWidth - piste.clientWidth
                        );
                        return -1;
                    }
                    return Math.round(piste.scrollLeft);
                }, rangee);
                const stable = vue > 100 && vue === dernier;
                dernier = vue;
                return stable;
            },
            { timeout: 15_000, intervals: [500] }
        )
        .toBe(true);
    const avant = await position();
    console.log(`avant la fiche : ${JSON.stringify(avant)}`);
    // La preuve n'est pas vide : la page et la rangée ont vraiment bougé.
    expect(avant.top).toBeGreaterThan(100);
    expect(avant.left).toBeGreaterThan(100);

    // La carte la plus à gauche encore entière dans la rangée : celle que l'on voit.
    const carte = await page.evaluate((id) => {
        const piste = document.querySelector<HTMLElement>(
            `[data-test-id="${id}-track"]`
        );
        const bord = piste?.getBoundingClientRect().left ?? 0;
        const liens = [
            ...document.querySelectorAll<HTMLElement>(
                `[data-test-id="${id}-card-link"]`
            ),
        ];
        return liens.findIndex(
            (lien) => lien.getBoundingClientRect().left >= bord - 1
        );
    }, rangee);
    expect(carte).toBeGreaterThan(0);
    await piste.getByTestId(`${rangee}-card-link`).nth(carte).click();
    await page.waitForURL(/\/workspace\/xtreams\/[^/]+\/vod\/[^/]+\/[^/]+$/);
    await expect(page.locator('app-content-hero')).toBeVisible();
    console.log(`sur la fiche : ${JSON.stringify(await position())}`);

    await page.goBack();
    await page.waitForURL(/\/workspace\/dashboard$/);
    // Les rangées se rechargent après la page, et la place revient image par image : attendre qu'elle ne bouge plus,
    // deux relevés pareils à 500 ms d'écart. Jamais le premier relevé seul : pris juste après le Retour, avant la 1re
    // image de la remise, il disait « top 0 » deux fois de suite à quelques ms d'écart, et l'essai tombait sur une page
    // pourtant remise à sa place 50 ms après le Retour (vu le 26 nov. 2026 à 03:15, depuis que la fiche s'ouvre finie).
    let vu: Position | undefined;
    await expect
        .poll(
            async () => {
                const vue = await position();
                const stable =
                    vu !== undefined &&
                    vue.top === vu.top &&
                    vue.left === vu.left &&
                    vue.max === vu.max;
                vu = vue;
                return stable;
            },
            { timeout: 10_000, intervals: [500] }
        )
        .toBe(true);
    // Et elle y reste une fois la remise finie (elle tient 1 s après sa dernière correction) : la rangée qui revient
    // seule à son début ne la défait pas.
    // eslint-disable-next-line playwright/no-wait-for-timeout -- la remise tient 1 s, le relevé se prend après elle
    await page.waitForTimeout(1_500);
    const apres = await position();
    console.log(`après le Retour : ${JSON.stringify(apres)}`);
    expect(Math.abs(apres.top - avant.top)).toBeLessThanOrEqual(2);
    expect(Math.abs(apres.left - avant.left)).toBeLessThanOrEqual(2);
}

/**
 * Idea 174: « Sur ton téléphone : le titre — Continuer ici », between the showcase and the first row. Said in the page
 * as the PC's server says it (`hosted-playing-relay.ts`), in French, as Hugo sees it.
 */
async function showsThePhoneFilm(page: Page): Promise<void> {
    await page.setViewportSize({ width: 1600, height: 900 });
    await openSettings(page);
    await page.getByTestId('select-language').click();
    await page.getByTestId('fr').click();
    await saveSettings(page);
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
    await goToDashboard(page);
    await scrollContent(page, 0);
    const hero = page.getByTestId('dashboard-hero');
    await expect(hero).toBeVisible({ timeout: 20_000 });
    // The « saved » message must not sit on the pictures.
    await expect(page.locator('.mat-mdc-snack-bar-container')).toHaveCount(0, {
        timeout: 15_000,
    });
    await page.mouse.move(1, 1);

    const card = page.getByTestId('dashboard-pc-film');
    await expect(card).toHaveCount(0);
    await page.screenshot({
        path: test.info().outputPath('accueil-pc-film-du-telephone-avant.png'),
    });

    const film: AuroraPhoneFilm = {
        device: 'phone-e2e',
        title: 'Synthetic Phone Film',
    };
    await page.evaluate(
        ({ name, event, said }) => {
            (window as unknown as Record<string, unknown>)[name] = said;
            window.dispatchEvent(new Event(event));
        },
        {
            name: AURORA_PHONE_FILM_GLOBAL,
            event: AURORA_ELSEWHERE_PLAYING_EVENT,
            said: film,
        }
    );
    await expect(card).toContainText('Sur ton téléphone');
    await expect(card).toContainText(film.title);
    await expect(
        card.getByRole('button', { name: 'Continuer ici' })
    ).toBeEnabled();
    await page.screenshot({
        path: test.info().outputPath('accueil-pc-film-du-telephone.png'),
    });

    // Seen without scrolling, under the showcase, over none of it.
    const above = await hero.boundingBox();
    const at = await card.boundingBox();
    expect(at?.y ?? 0).toBeGreaterThanOrEqual(
        (above?.y ?? 0) + (above?.height ?? Infinity)
    );
    expect((at?.y ?? Infinity) + (at?.height ?? 0)).toBeLessThanOrEqual(900);
}

test.describe('Dashboard: its rail arrows, its showcase under the top bar, its place on Back', () => {
    test("@electron arms a rail's arrows from the observer's first notice, runs the showcase under a see-through bar until the rows take over, comes back from a film's page to its place, and says the film the phone plays (idea 174)", async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;

        try {
            // The rail's arrows first, on the Home screen just opened.
            await page.setViewportSize({ width: 1600, height: 900 });
            // Xtream "recently added" titles alone give the hero its slides.
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            await goToDashboard(page);
            await armsTheRailArrows(page);

            // 440px high: the page below the showcase is then long enough
            // to scroll it out from under the bar. The Home screen lost its
            // « Sources » row (Hugo, 17 Nov 2026 at 21:13): at 600px the
            // page then ran 209px, short of the 330 this needs (measured on
            // 8dec1ce6a, 23:01); the showcase stays 450px high either way.
            await page.setViewportSize({ width: 1280, height: 440 });
            // Reaching the rail may have scrolled the page.
            await scrollContent(page, 0);
            const hero = page.getByTestId('dashboard-hero');
            await expect(hero).toBeVisible({ timeout: 20_000 });
            await page.mouse.move(1, 1);
            // It enters as the old one (`fadeUp`: 6px lower, 220ms): measured
            // once it has arrived.
            await hero.evaluate((element) =>
                Promise.all(element.getAnimations().map((a) => a.finished))
            );

            // The showcase starts at the window's top, behind the bar; its
            // text stays below the bar.
            const bar = await page
                .locator('app-workspace-shell-rail .app-rail')
                .boundingBox();
            const box = await hero.boundingBox();
            expect(bar?.y).toBe(0);
            expect(bar?.height).toBe(90);
            expect(Math.abs(box?.y ?? 99)).toBeLessThanOrEqual(0.5);
            const slideTop = await page
                .getByTestId('dashboard-hero-slide')
                .evaluate((slide) => slide.getBoundingClientRect().top);
            expect(slideTop).toBeGreaterThanOrEqual(90);

            expect(await settledBarLook(page)).toEqual(overShowcase);

            // A little scrolled: most of the showcase is still behind it.
            expect(await scrollContent(page, 60)).toBe(60);
            expect(await settledBarLook(page)).toEqual(overShowcase);

            // Less than 144px of the showcase left: the rows pass under a
            // bar back to its colour and its 18px blur.
            const height = box?.height ?? 0;
            expect(height).toBeGreaterThan(300);
            const under = Math.ceil(height - 120);
            expect(await scrollContent(page, under)).toBe(under);
            const overRows = await settledBarLook(page);
            expect(overRows).toMatchObject({
                overContent: true,
                overShowcase: false,
                filter: 'blur(18px)',
                veil: '0',
            });
            expect(overRows.background).not.toBe('rgba(0, 0, 0, 0)');
            expect(overRows.tab).not.toBe('rgb(244, 244, 248)');

            // Back up: the bar is see-through again.
            expect(await scrollContent(page, 0)).toBe(0);
            expect(await settledBarLook(page)).toEqual(overShowcase);

            // The bar's links still answer over the showcase. Films opens on
            // the same showcase, under the same see-through bar (the old
            // Aurora's Films, Hugo, 17 Nov 2026 at 13:22).
            await openWorkspaceSection(page, 'Movies');
            await page.waitForURL(/\/vod/);
            await expect(
                page.getByTestId('catalog-hero').getByTestId('dashboard-hero')
            ).toBeVisible({ timeout: 20_000 });
            expect(await settledBarLook(page)).toEqual(overShowcase);

            // Direct runs under the bar too, as the old app's did (T12-D3,
            // 1fcea53ed, 18 Nov 2026), but nothing passes under it there (its
            // grid and column scroll in their own boxes): the bar rests, with
            // no background of its own in Aurora (Hugo, 1 Dec 2026 at 14:13:
            // « Direct il y a encore un bloc noir » ; C263 a).
            await openWorkspaceSection(page, 'Live TV');
            await page.waitForURL(/\/live/);
            const overLive = await settledBarLook(page);
            expect(overLive).toMatchObject({
                overContent: false,
                overShowcase: false,
                filter: 'none',
                veil: '0',
            });
            expect(overLive.background).toBe('rgba(0, 0, 0, 0)');

            // Another page starts below the bar. Nothing scrolls under it
            // there: in Aurora it has no background of its own, the window's
            // halos run up to its top (C263 a, Hugo, 1 Dec 2026 at 03:33:
            // « ça sont dans un bloc noir »).
            await openDownloads(page);
            await page.waitForURL(/\/downloads/);
            const elsewhere = await settledBarLook(page);
            expect(elsewhere).toMatchObject({
                overContent: false,
                overShowcase: false,
                veil: '0',
            });
            expect(elsewhere.background).toBe('rgba(0, 0, 0, 0)');
            const contentTop = await page
                .locator('.workspace-content')
                .evaluate((content) => ({
                    top: content.getBoundingClientRect().top,
                    padding: getComputedStyle(content).paddingTop,
                }));
            expect(contentTop.top).toBeGreaterThanOrEqual(90);
            expect(contentTop.padding).not.toBe('90px');

            // The app's own window (1280×720 outside, 1264×681 inside: see
            // e2e-window-size.cjs), the Home screen opened anew. At 720px
            // inside, the page only runs 89px (128 at 681): too short for a
            // place worth coming back to.
            await page.setViewportSize({ width: 1264, height: 681 });
            await goToDashboard(page);
            await returnsToItsPlace(page);
            await showsThePhoneFilm(page);
        } finally {
            await closeElectronApp(app);
        }
    });
});
