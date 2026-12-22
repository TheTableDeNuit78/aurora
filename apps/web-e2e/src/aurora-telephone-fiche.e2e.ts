import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * Les maquettes du téléphone, la fiche d'un film (T-FICHE, 3R-TEL-FICHE-FILM) :
 * sur un téléphone tenu debout, l'affiche revient à 100 px, à gauche du titre,
 * puis les boutons en grille, « Lire » sur toute la largeur ; sur le PC, la
 * tête de la fiche ne change pas (Hugo, 7 déc. 2026 à 19:53, #2170 : « fait
 * les autres ecrans de telephone »).
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium --grep @telephone`.
 */

const LANGUE = 'iptvnator:preferred-language';
const COMPTE = { username: 'marketing', password: 'marketing' };
const TELEPHONE = { width: 390, height: 844 };

async function boite(locator: Locator) {
    const b = await locator.boundingBox();
    if (!b) throw new Error('élément sans boîte');
    return b;
}

/**
 * Le compte ajouté, l'app en français, puis la fiche du 1er film (ou de la
 * 1re série).
 */
async function ouvrirFiche(
    page: Page,
    liste: 'vod' | 'series' = 'vod'
): Promise<Locator> {
    await addXtreamPortal(page, COMPTE);
    await page.evaluate((cle) => localStorage.setItem(cle, 'fr'), LANGUE);
    const base = page.url().replace(/\/vod.*$/, '');
    await page.goto(`${base}/${liste}`);
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
    const carte = page.locator('app-grid-list mat-card').first();
    await expect(carte).toBeVisible({ timeout: 20_000 });
    await carte.click();
    await page.waitForURL(new RegExp(`/${liste}/[^/]+/[^/]+`), {
        timeout: 15_000,
    });
    const tete = page.locator(
        'app-content-hero .hero__content:not(.hero__content--skeleton):not(.hero__error)'
    );
    await expect(tete.locator('.details__title')).toBeVisible({
        timeout: 20_000,
    });
    return tete;
}

test.use({ serviceWorkers: 'block', testIdAttribute: 'data-test-id' });

test.beforeEach(async ({ page, request }) => {
    await request.post(
        `${MOCK_SERVER}/reset?username=${COMPTE.username}&password=${COMPTE.password}`
    );
    await page.route('https://**', (route) => route.abort());
    await configureMockProviderBackend(page);
    await page.goto('/');
    await interceptXtreamRequests(page);
});

test.describe('@telephone la fiche au téléphone tenu debout', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({ viewport: TELEPHONE, hasTouch: true, isMobile: true });

    test('l’affiche à gauche du titre, « Lire » sur toute la largeur, les autres boutons en dessous', async ({
        page,
    }) => {
        const tete = await ouvrirFiche(page);

        // L'affiche revenue, 100 px, à gauche du titre.
        const affiche = await boite(tete.locator('.poster'));
        const titre = await boite(tete.locator('.details__title'));
        expect(Math.round(affiche.width)).toBe(100);
        expect(affiche.x + affiche.width).toBeLessThanOrEqual(titre.x);

        // Les boutons en grille ; le 1er (« Lire ») sur toute la largeur, les
        // suivants sous lui.
        const boutons = tete.locator('.action-buttons');
        await expect(boutons).toHaveCSS('display', 'grid');
        const rangee = await boite(boutons);
        const premier = await boite(boutons.locator('> *').first());
        expect(Math.abs(premier.width - rangee.width)).toBeLessThan(2);
        const second = boutons.locator('> *').nth(1);
        if ((await second.count()) > 0) {
            const deux = await boite(second);
            expect(deux.y).toBeGreaterThanOrEqual(premier.y + premier.height);
        }

        // Rien ne dépasse de l'écran sur le côté.
        expect(
            await page.evaluate(() => document.documentElement.scrollWidth)
        ).toBeLessThanOrEqual(TELEPHONE.width);
    });

    test('une série : ses boutons au-dessus de « Chercher un épisode », « Lire » sur toute la largeur', async ({
        page,
    }) => {
        await ouvrirFiche(page, 'series');
        const boutons = page.getByTestId('season-actions');
        const champ = page.locator('label.episode-search');
        await expect(boutons).toBeVisible({ timeout: 20_000 });
        await expect(champ).toBeVisible();
        const rangee = await boite(boutons);
        expect(rangee.y + rangee.height).toBeLessThanOrEqual(
            (await boite(champ)).y
        );
        const premier = await boite(boutons.locator('> *').first());
        expect(Math.abs(premier.width - rangee.width)).toBeLessThan(2);
        // Le champ sur toute la largeur de la fiche, comme la rangée.
        expect(
            Math.abs((await boite(champ)).width - rangee.width)
        ).toBeLessThan(2);
    });

    test('une série : ses épisodes en liste, chacun comme la maquette, « Marquer comme vu » dans « ⋯ »', async ({
        page,
    }) => {
        await ouvrirFiche(page, 'series');
        const ligne = page
            .locator('app-episode-item.episode-list-item')
            .first();
        await expect(ligne).toBeVisible({ timeout: 20_000 });
        // Ni bouton grille / liste, ni ✓ sur la ligne (C394 b, C393 b).
        await expect(page.locator('.view-toggle')).toHaveCount(0);
        await expect(
            page.locator('[data-testid="episode-watched-toggle"]')
        ).toHaveCount(0);

        // La vignette 128 × 72, « E01 » dessus, le titre à sa droite, le
        // résumé dessous, « ⋯ » en rond de 40 px à droite.
        const vignette = await boite(ligne.locator('.episode-item__thumb'));
        expect(Math.round(vignette.width)).toBe(128);
        expect(Math.round(vignette.height)).toBe(72);
        const numero = await boite(ligne.locator('.episode-item__number'));
        expect(numero.x).toBeGreaterThanOrEqual(vignette.x - 1);
        expect(numero.y + numero.height).toBeLessThanOrEqual(
            vignette.y + vignette.height + 1
        );
        const titre = await boite(ligne.locator('.episode-item__title'));
        expect(titre.x).toBeGreaterThanOrEqual(vignette.x + vignette.width);
        const resume = await boite(ligne.locator('.episode-item__description'));
        expect(resume.y).toBeGreaterThanOrEqual(vignette.y + vignette.height);
        const plus = ligne.locator('[data-testid="episode-more-button"]');
        const rond = await boite(plus);
        expect(Math.round(rond.width)).toBe(40);
        expect(Math.round(rond.height)).toBe(40);

        // « ⋯ » ouvre « Marquer comme vu ».
        await plus.click();
        await expect(
            page.locator('[data-testid="episode-menu-watched"]')
        ).toBeVisible();

        // Rien ne dépasse de l'écran sur le côté.
        expect(
            await page.evaluate(() => document.documentElement.scrollWidth)
        ).toBeLessThanOrEqual(TELEPHONE.width);
    });
});

test.describe('@telephone la fiche sur le PC', () => {
    test('la tête de la fiche du PC ne change pas : ses boutons en ligne', async ({
        page,
    }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        const tete = await ouvrirFiche(page);
        await expect(tete.locator('.poster')).toBeVisible();
        await expect(tete.locator('.action-buttons')).toHaveCSS(
            'display',
            'flex'
        );
        await expect(page.getByTestId('more-phone-name')).toBeHidden();
    });

    test('une série du PC garde ses boutons sous les saisons, en ligne', async ({
        page,
    }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await ouvrirFiche(page, 'series');
        const boutons = page.getByTestId('season-actions');
        await expect(boutons).toBeVisible({ timeout: 20_000 });
        await expect(boutons).toHaveCSS('display', 'flex');
        expect(
            (await boite(page.locator('label.episode-search'))).y
        ).toBeLessThan((await boite(boutons)).y);
        // Le PC garde son bouton grille / liste et le ✓ de chaque épisode.
        await expect(page.locator('.view-toggle')).toBeVisible();
        await expect(
            page.locator('[data-testid="episode-watched-toggle"]').first()
        ).toBeAttached();
        await expect(
            page.locator('[data-testid="episode-menu-watched"]')
        ).toHaveCount(0);
    });
});
