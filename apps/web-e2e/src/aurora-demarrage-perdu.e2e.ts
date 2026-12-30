import type { Page, Route } from '@playwright/test';
import { expect, test } from './fixtures';
import { sansAttenteDuDemarrage } from './startup-wait';

/**
 * 3R-DEMARRAGE-MORCEAU-PERDU-SANS-FIN-F5 (20 déc. 2026) — l'app a démarré, mais
 * le code de son premier écran, un fichier à part que le PC sert au téléphone,
 * est refusé ou ne reçoit jamais de réponse : « Préparation de ta bibliothèque »
 * tournait sans fin (six pages d'un passage, l'une 100 s). Refusé, la boîte le
 * dit, avec « Réessayer » ; sans réponse, au téléphone, l'attente donne au bout
 * de 15 s la phrase et le bouton de la page d'accueil (C594 A).
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium aurora-demarrage-perdu`
 * (avec `PLAYWRIGHT_BROWSERS_PATH=.outils/ms-playwright` sur ce PC).
 * Captures (`CAPTURE_DIR`, `CAPTURE_TAG`) : 3R-DEMARRAGE-PERDU-<ecran>-<tag>.png.
 */

const PAGE = '/workspace/sources';
const SCRIPTS = /\.js(\?.*)?$/;

const demarrage = (page: Page) => page.locator('app-startup-status section');
const reessayer = (page: Page) =>
    demarrage(page).getByRole('button', { name: 'Réessayer', exact: true });

/**
 * Ouvre l'app et confie à `sort` chaque script demandé une fois son écran de
 * démarrage dessiné : le premier écran est de ceux-là. Rend leur nombre.
 */
async function ouvrirSansPremierEcran(
    page: Page,
    sort: (route: Route) => Promise<void>
): Promise<() => number> {
    sansAttenteDuDemarrage(page);
    let coupes = 0;
    await page.route(SCRIPTS, async (route) => {
        const commence = await page
            .evaluate(
                () =>
                    document.querySelector('app-startup-status section') !==
                    null
            )
            .catch(() => false);
        if (!commence) return route.fallback();
        coupes++;
        return sort(route);
    });
    await page.goto(PAGE, { waitUntil: 'commit' });
    await expect(demarrage(page)).toBeVisible({ timeout: 15_000 });
    // Sans cette coupure, l'essai ne prouverait rien.
    await expect.poll(() => coupes, { timeout: 15_000 }).toBeGreaterThan(0);
    return () => coupes;
}

async function capturer(page: Page, ecran: string): Promise<void> {
    const dossier = process.env['CAPTURE_DIR'];
    if (dossier)
        await page.screenshot({
            path: `${dossier}/3R-DEMARRAGE-PERDU-${ecran}-${process.env['CAPTURE_TAG'] ?? 'apres'}.png`,
        });
}

/** Le PC répond de nouveau : « Réessayer » recharge la page, l'app s'ouvre. */
async function repartir(page: Page): Promise<void> {
    await page.unroute(SCRIPTS);
    await page.evaluate(() => {
        (window as unknown as { ancienne?: boolean }).ancienne = true;
    });
    await reessayer(page).click();
    await page.waitForFunction(
        () => !(window as unknown as { ancienne?: boolean }).ancienne
    );
    await expect(demarrage(page)).toHaveCount(0, { timeout: 30_000 });
    await expect(
        page.locator('app-root router-outlet + *').first()
    ).toBeVisible({ timeout: 15_000 });
    expect(new URL(page.url()).pathname).toBe(PAGE);
}

test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ page }) => {
    await page.route(/^https:\/\//, (route) => route.abort());
    // L'app parle français, la langue d'un premier démarrage (C33 A).
    await page.addInitScript(() =>
        localStorage.setItem('iptvnator:preferred-language', 'fr')
    );
});

test('le code du premier écran refusé : la boîte le dit, et « Réessayer » ouvre l’app', async ({
    page,
}) => {
    await ouvrirSansPremierEcran(page, (route) =>
        route.abort('connectionrefused')
    );

    const boite = page.locator('app-startup-status section[role="alert"]');
    await expect(boite).toBeVisible({ timeout: 15_000 });
    await expect(
        boite.getByRole('heading', { name: 'Aurora n’a pas pu démarrer' })
    ).toBeVisible();
    await expect(boite).toContainText(
        'Vérifie que ton PC est allumé, avec Aurora ouverte, et ta connexion.'
    );
    await expect(boite.getByRole('button')).toHaveCount(1);
    await capturer(page, 'pc');

    await repartir(page);
});

test.describe('@telephone', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
    });

    test('le code du premier écran jamais répondu : après 15 s, la phrase et « Réessayer », en entier à l’écran', async ({
        page,
    }) => {
        test.setTimeout(90_000);
        // Ni réponse ni erreur : la requête reste ouverte, comme le 20 déc.
        await ouvrirSansPremierEcran(page, () => new Promise(() => undefined));

        await expect(demarrage(page)).toHaveAttribute('role', 'status');
        await expect(reessayer(page)).toHaveCount(0);
        await expect(reessayer(page)).toBeVisible({ timeout: 25_000 });
        await expect(demarrage(page)).toContainText(
            'C’est plus long que d’habitude. Vérifie que ton PC est allumé, avec Aurora ouverte, et ta connexion.'
        );
        // L'attente continue : ce peut n'être qu'une lenteur.
        await expect(
            demarrage(page).getByText('Tes réglages et le guide TV')
        ).toBeVisible();
        await capturer(page, 'telephone-long');

        // read once: plus rien ne bouge une fois le bouton là
        const boite = await page.locator('.startup-box').boundingBox();
        const bouton = await reessayer(page).boundingBox();
        if (!boite || !bouton) throw new Error('une boîte manque');
        expect(boite.x).toBeGreaterThanOrEqual(0);
        expect(boite.x + boite.width).toBeLessThanOrEqual(390);
        expect(boite.y + boite.height).toBeLessThanOrEqual(844);
        expect(bouton.height).toBeGreaterThanOrEqual(44);

        await repartir(page);
    });
});
