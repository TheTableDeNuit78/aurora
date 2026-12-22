import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * 3R-TEL-VERTICAL-F5 — le téléphone se tient debout (Hugo, 8 déc. 2026 à
 * 13:04 : « pour le téléphone, faudrait verrouiller qu'il soit en vertical,
 * pas d'horizontal, sauf pour le lecteur » ; 13:13, C411 : « B et C pour le
 * verrou vertical » ; C472 1) : couché, un voile demande de le redresser ;
 * le grand lecteur, lui, se couche (aurora-telephone-lecteur.e2e.ts). Jamais
 * le PC, même dans une fenêtre basse, ni la tablette couchée (son petit côté
 * fait 700 px et plus) : eux ne le chargent même pas.
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium --grep @telephone`.
 */

const LANGUE = 'iptvnator:preferred-language';
const COMPTE = { username: 'marketing', password: 'marketing' };
const DEBOUT = { width: 390, height: 844 };
const COUCHE = { width: 844, height: 390 };

const voile = (page: Page): Locator => page.locator('app-phone-turn-back');

/** Le compte ajouté, l'app en français. */
async function preparer(page: Page): Promise<void> {
    await addXtreamPortal(page, COMPTE);
    await page.evaluate((cle) => localStorage.setItem(cle, 'fr'), LANGUE);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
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

test.describe('@telephone le téléphone tenu debout', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({ viewport: DEBOUT, hasTouch: true, isMobile: true });

    test('couché, le voile couvre tout et demande de le redresser ; debout, l’écran revient', async ({
        page,
    }) => {
        await preparer(page);
        await page.getByTestId('bottom-tab-movies').tap();
        await expect(page).toHaveURL(/\/vod/);
        const url = page.url();
        // Chargé dès le démarrage par le téléphone seul, caché debout.
        await expect(voile(page)).toHaveCount(1);
        await expect(voile(page)).toBeHidden();

        await page.setViewportSize(COUCHE);
        await expect(voile(page)).toBeVisible();
        await expect(voile(page)).toContainText('Tourne ton téléphone');
        await expect(voile(page)).toContainText(
            'Aurora se tient debout. Un film, lui, se regarde couché.'
        );
        const b = await voile(page).boundingBox();
        expect(b && [b.x, b.y, b.width, b.height].map(Math.round)).toEqual([
            0,
            0,
            COUCHE.width,
            COUCHE.height,
        ]);
        // Rien ne passe dessous : au milieu de l'écran, le voile lui-même.
        expect(
            await page.evaluate(
                ([x, y]) =>
                    document
                        .elementFromPoint(x, y)
                        ?.closest('app-phone-turn-back') !== null,
                [COUCHE.width / 2, COUCHE.height / 2]
            )
        ).toBe(true);
        // Au-dessus d'un tiroir ou d'une fenêtre ouverte (951, 1000).
        expect(
            Number(
                await voile(page).evaluate((e) => getComputedStyle(e).zIndex)
            )
        ).toBeGreaterThan(1000);

        await page.setViewportSize(DEBOUT);
        await expect(voile(page)).toBeHidden();
        expect(page.url()).toBe(url);
        await expect(page.getByTestId('bottom-tab-movies')).toBeVisible();
    });
});

test.describe('@telephone jamais le PC ni la tablette', () => {
    for (const [nom, ecran] of [
        ['le PC', { viewport: { width: 1280, height: 800 } }],
        ['une fenêtre basse du PC', { viewport: COUCHE }],
        [
            'la tablette couchée',
            {
                viewport: { width: 1280, height: 800 },
                hasTouch: true,
                isMobile: true,
            },
        ],
    ] as const) {
        test.describe(`${nom}`, () => {
            test.use(ecran);

            test(`${nom} : pas de voile`, async ({ page, browserName }) => {
                test.skip(
                    'hasTouch' in ecran && browserName !== 'chromium',
                    'Touch-screen emulation (isMobile) targets Chromium'
                );
                await preparer(page);
                await expect(page.getByTestId('bar-tab-home')).toBeVisible();
                // Jamais chargé : son code et sa feuille restent hors du
                // démarrage du PC (le cliquet des octets).
                await expect(voile(page)).toHaveCount(0);
            });
        });
    }
});
