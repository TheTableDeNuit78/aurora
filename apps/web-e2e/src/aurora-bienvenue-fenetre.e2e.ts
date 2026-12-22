import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';

/**
 * #2162 (Hugo, 7 déc. 2026 à 17:19 : « j'ai pris un screen de l'ecrna de
 * bienvenue sur mon pc , il prend pas toute la fenetre si tu peux le regle ca
 * aussi stp ») : dans sa fenêtre de 2557 × 1391, la bienvenue restait un bloc
 * de 1200 px collé à gauche sur Comptes, et en haut sur les deux écrans.
 * Elle prend maintenant toute la place sous la barre, s'y centre dans les deux
 * sens et grandit avec une grande fenêtre ; dans une fenêtre basse, elle part
 * du haut et la page défile, comme avant.
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium aurora-bienvenue-fenetre`
 * (avec `PLAYWRIGHT_BROWSERS_PATH=.outils/ms-playwright` sur ce PC).
 */

const ECRANS = [
    { nom: 'Accueil', adresse: '/workspace/dashboard' },
    { nom: 'Comptes', adresse: '/workspace/sources' },
];

/** Les animations d'entrée finies (pas les tours sans fin d'un rond). */
async function finirAnimations(page: Page): Promise<void> {
    await page.evaluate(() =>
        Promise.all(
            document
                .getAnimations()
                .filter(
                    (animation) =>
                        animation.effect?.getTiming().iterations !== Infinity
                )
                .map((animation) => animation.finished.catch(() => undefined))
        )
    );
}

async function boites(page: Page, adresse: string) {
    await page.goto(adresse);
    const bienvenue = page.locator('[data-test-id="welcome-account"]');
    await expect(bienvenue).toBeVisible({ timeout: 30_000 });
    const place: Locator = page.locator('app-empty-state').first();
    await finirAnimations(page);
    const [cadre, bloc] = await Promise.all([
        place.boundingBox(),
        bienvenue.boundingBox(),
    ]);
    if (!cadre || !bloc) {
        throw new Error('la bienvenue ou sa place sans boîte');
    }
    const zoom = await bienvenue.evaluate(
        (element) => getComputedStyle(element).zoom
    );
    return { cadre, bloc, zoom };
}

/** L'intérieur de sa fenêtre (la capture : 2557 × 1391, barre de titre comprise). */
const FENETRE_DE_HUGO = { width: 2557, height: 1368 };

test.describe('@bienvenue la bienvenue remplit la fenêtre', () => {
    test.describe('la fenêtre de Hugo, 2557 × 1368 à l’intérieur', () => {
        test.use({ viewport: FENETRE_DE_HUGO });

        for (const { nom, adresse } of ECRANS) {
            test(`${nom} : toute la place sous la barre, la bienvenue au milieu et grandie`, async ({
                page,
            }) => {
                const vue = FENETRE_DE_HUGO;
                const { cadre, bloc, zoom } = await boites(page, adresse);

                // Sa place : toute la largeur (moins une barre de défilement)
                // et toute la hauteur sous la barre du haut (90 px).
                expect(cadre.width).toBeGreaterThanOrEqual(vue.width - 20);
                expect(cadre.height).toBeGreaterThanOrEqual(vue.height - 100);
                expect(
                    Math.abs(cadre.y + cadre.height - vue.height)
                ).toBeLessThanOrEqual(2);

                // Au milieu, dans les deux sens (collée à gauche avant :
                // x = 0 sur Comptes ; en haut sur les deux).
                const milieuX = (boite: { x: number; width: number }) =>
                    boite.x + boite.width / 2;
                const milieuY = (boite: { y: number; height: number }) =>
                    boite.y + boite.height / 2;
                expect(
                    Math.abs(milieuX(bloc) - milieuX(cadre))
                ).toBeLessThanOrEqual(2);
                expect(
                    Math.abs(milieuY(bloc) - milieuY(cadre))
                ).toBeLessThanOrEqual(2);

                // Grandie (1200 px avant), et toujours entière dans sa place.
                expect(zoom).toBe('1.5');
                expect(bloc.width).toBeGreaterThanOrEqual(1700);
                expect(bloc.y).toBeGreaterThanOrEqual(cadre.y);
                expect(bloc.y + bloc.height).toBeLessThanOrEqual(
                    cadre.y + cadre.height
                );
            });
        }
    });

    test.describe('une fenêtre basse, 1264 × 681 (la 1280 × 720 de Windows)', () => {
        test.use({ viewport: { width: 1264, height: 681 } });

        for (const { nom, adresse } of ECRANS) {
            test(`${nom} : la bienvenue à sa taille, partie du haut, jamais coupée en haut`, async ({
                page,
            }) => {
                const { cadre, bloc, zoom } = await boites(page, adresse);

                expect(zoom).toBe('1');
                expect(bloc.width).toBeLessThanOrEqual(1200);
                // Plus haute que sa place : elle commence en haut (`safe`),
                // jamais repoussée au-dessus, où rien ne défile.
                expect(bloc.y).toBeGreaterThanOrEqual(cadre.y - 1);
                expect(bloc.y).toBeLessThanOrEqual(cadre.y + 1);
            });
        }
    });
});
