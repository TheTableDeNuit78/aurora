import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { sansAttenteDuDemarrage } from './startup-wait';

/**
 * 3R-SCRIPT-PRINCIPAL-PERDU-ATTENTE-SANS-FIN-F5 (C594 A ; Hugo, 19 déc. 2026 à
 * 23:45 : « Pour ton choix 594A. ») — au téléphone, la page arrive mais pas son
 * script principal (le Wi-Fi coupe, le PC s'éteint) : aucun code de l'app ne
 * tourne, l'attente « Aurora » tournait sans fin. La page le dit seule après
 * 15 s, et « Réessayer » la recharge.
 *
 * Les 15 s ne s'attendent pas : l'animation de la page est arrêtée, puis posée
 * juste avant et juste après son délai.
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium aurora-telephone-script-perdu`
 * (avec `PLAYWRIGHT_BROWSERS_PATH=.outils/ms-playwright` sur ce PC).
 * Capture (`CAPTURE_DIR`, `CAPTURE_TAG`) : 3R-SCRIPT-PERDU-telephone-<tag>.png.
 */

const SCRIPT_PRINCIPAL = /\/main[^/]*\.js(\?.*)?$/;
const PAGE = '/workspace/sources';

const attente = (page: Page) => page.locator('#initial-splash');
const message = (page: Page) => attente(page).locator('form');

/** Ouvre `adresse` sans que le script principal n'arrive jamais. */
async function ouvrirSansScript(page: Page, adresse: string): Promise<void> {
    sansAttenteDuDemarrage(page);
    let coupes = 0;
    await page.route(SCRIPT_PRINCIPAL, (route) => {
        coupes++;
        return route.abort('connectionrefused');
    });
    await page.goto(adresse);
    // Sans cette coupure, l'essai ne prouverait rien.
    expect(coupes).toBeGreaterThan(0);
    await expect(attente(page)).toBeVisible();
    await expect(page.locator('app-root > *')).toHaveCount(0);
}

/** Arrête l'animation du message et la pose à `ms` ; dit combien il y en a. */
function poserLeTemps(page: Page, ms: number): Promise<number> {
    return message(page).evaluate((form, temps) => {
        const animations = form.getAnimations();
        for (const animation of animations) {
            animation.pause();
            animation.currentTime = temps;
        }
        return animations.length;
    }, ms);
}

/** Touche « Réessayer » et attend la page neuve (la marque de l'ancienne partie). */
async function reessayer(page: Page): Promise<void> {
    await page.evaluate(() => {
        (window as unknown as { ancienne?: boolean }).ancienne = true;
    });
    await message(page).getByRole('button', { name: 'Réessayer' }).tap();
    await page.waitForFunction(
        () =>
            !(window as unknown as { ancienne?: boolean }).ancienne &&
            document.readyState === 'complete'
    );
}

test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ page }) => {
    await page.route(/^https:\/\//, (route) => route.abort());
});

test.describe('@telephone le script principal n’arrive jamais', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
    });

    test('après 15 s, la page dit quoi vérifier ; « Réessayer » garde l’adresse, et relance l’app', async ({
        page,
    }) => {
        test.setTimeout(90_000);
        await test.step('« Réessayer » garde la page ouverte et le code du QR', async () => {
            await ouvrirSansScript(page, `${PAGE}#c=746918`);
            await poserLeTemps(page, 15_001);
            await reessayer(page);

            const adresse = new URL(page.url());
            expect(adresse.pathname).toBe(PAGE);
            expect(adresse.hash).toBe('#c=746918');
            // La page neuve attend de nouveau ses 15 s.
            await poserLeTemps(page, 14_999);
            await expect(message(page)).toBeHidden();
        });

        await test.step('après 15 s, la page dit quoi vérifier, et « Réessayer » relance l’app', async () => {
            await ouvrirSansScript(page, PAGE);

            // read once: le temps est posé à la main, le nombre d'animations ne bouge plus
            expect(await poserLeTemps(page, 14_999)).toBe(1);
            await expect(message(page)).toBeHidden();
            const marque = attente(page).locator('.splash-mark');
            const avant = await marque.boundingBox();

            await poserLeTemps(page, 15_001);
            await expect(message(page)).toBeVisible();
            await expect(message(page)).toContainText(
                'Vérifie que ton PC est allumé, avec Aurora ouverte, et ta connexion.'
            );
            const dossier = process.env['CAPTURE_DIR'];
            if (dossier)
                await page.screenshot({
                    path: `${dossier}/3R-SCRIPT-PERDU-telephone-${process.env['CAPTURE_TAG'] ?? 'apres'}.png`,
                });

            // L'attente n'a pas bougé ; le message est dessous, en entier à l'écran.
            // read once: « Aurora » n'est pas animée, et le message est déjà posé
            expect(await marque.boundingBox()).toEqual(avant);
            const rond = await attente(page)
                .locator('.splash-spinner')
                .boundingBox();
            const texte = await message(page).locator('p').boundingBox();
            const bouton = await message(page).locator('button').boundingBox();
            if (!rond || !texte || !bouton) throw new Error('une boîte manque');
            // Le rond tourne : sa boîte déborde de ses 28 px, son milieu non.
            expect(texte.y).toBeGreaterThan(rond.y + rond.height / 2 + 14);
            expect(texte.x).toBeGreaterThanOrEqual(0);
            expect(texte.x + texte.width).toBeLessThanOrEqual(390);
            expect(bouton.height).toBeGreaterThanOrEqual(44);
            expect(bouton.y + bouton.height).toBeLessThanOrEqual(844);

            // Le PC répond de nouveau : l'app démarre, l'attente et le message partent.
            await page.unroute(SCRIPT_PRINCIPAL);
            await reessayer(page);
            await expect(page.locator('app-root > *').first()).toBeAttached();
            await expect(attente(page)).toHaveCount(0, { timeout: 15_000 });
        });
    });
});

test('sur le PC, le message ne paraît jamais', async ({ page }) => {
    await ouvrirSansScript(page, PAGE);

    // read once: sur le PC, la page ne donne aucune animation au message
    expect(await poserLeTemps(page, 15_001)).toBe(0);
    await expect(message(page)).toBeHidden();
});
