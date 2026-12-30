import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * 4-29 (Idée 65 ; Hugo, 9 déc. 2026 à 20:50 : « un bandeau « Hors ligne »
 * quand internet tombe, qui dit que ce qui est gardé reste accessible ») —
 * la connexion coupée, un bandeau sous la barre dit ce qui reste (ici, dans
 * le navigateur, sans téléchargements : ce qui est déjà chargé) ; la page
 * reste là, dessous ; il part seul quand la connexion revient.
 *
 * Captures (`CAPTURE_DIR`, `CAPTURE_TAG`) : 4-29-HORS-LIGNE-<tag>.png, prise
 * hors ligne, avant de juger le bandeau (l'« avant » montre l'ancienne app).
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium --grep @horsligne`
 * (avec `PLAYWRIGHT_BROWSERS_PATH=.outils/ms-playwright` sur ce PC).
 */

const LANGUE = 'iptvnator:preferred-language';
const COMPTE = { username: 'marketing', password: 'marketing' };

const bandeau = (page: Page) => page.getByTestId('network-offline-banner');
const onglet = (page: Page, nom: string) =>
    page.locator('.bar-tab', { hasText: nom });

test.use({ serviceWorkers: 'block', testIdAttribute: 'data-test-id' });

test.beforeEach(async ({ page, request }) => {
    await request.post(
        `${MOCK_SERVER}/reset?username=${COMPTE.username}&password=${COMPTE.password}`
    );
    await page.route(/^https:\/\//, (route) => route.abort());
    await configureMockProviderBackend(page);
    await page.goto('/');
    await interceptXtreamRequests(page);
});

async function capturer(page: Page): Promise<void> {
    const dossier = process.env['CAPTURE_DIR'];
    if (!dossier) return;
    const tag = process.env['CAPTURE_TAG'] ?? 'x';
    await page.screenshot({ path: `${dossier}/4-29-HORS-LIGNE-${tag}.png` });
}

test.describe('@horsligne le bandeau « Pas de connexion Internet »', () => {
    test('le réseau revenu sur Films, Séries se charge seule ; la connexion coupée : le bandeau sous la barre, la page dessous ; revenue : il part', async ({
        page,
        context,
    }) => {
        test.setTimeout(120_000);
        await page.setViewportSize({ width: 1600, height: 900 });
        let coupe = true;
        let refusees = 0;
        let filmsDemandes = 0;
        let seriesDemandees = 0;
        await page.route('**/localhost:3000/xtream**', async (route) => {
            const action = new URL(route.request().url()).searchParams.get(
                'action'
            );
            if (action === 'get_vod_streams') filmsDemandes++;
            if (action === 'get_series') seriesDemandees++;
            if (coupe && action === 'get_series') {
                refusees++;
                await route.abort('internetdisconnected');
                return;
            }
            await route.fallback();
        });

        await addXtreamPortal(page, COMPTE);
        await page.evaluate((cle) => localStorage.setItem(cle, 'fr'), LANGUE);
        await page.reload();
        await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
        await expect(onglet(page, 'Films')).toBeVisible();
        const cartes = page.locator('app-grid-list mat-card');
        await expect
            .poll(() => refusees, { timeout: 30_000 })
            .toBeGreaterThan(0);

        /**
         * 3R-HORS-LIGNE-RETOUR-AUTRE-PAGE-F1 (la 1, 14 déc. 2026) — le réseau revenu
         * pendant qu'on regarde Films n'était entendu que de l'écran d'erreur de
         * Séries : en y allant, l'erreur restait jusqu'à « Réessayer ». Et la reprise
         * relançait tout le chargement (Films repassait au chargement, ses films
         * redemandés). Maintenant : le réseau revenu sur Films, Séries se charge seule,
         * sans que Films redemande ses films.
         */
        await test.step('le réseau revient sur Films : Séries se charge seule, Films reste', async () => {
            // Sur Films, chargé : le réseau revient.
            await onglet(page, 'Films').click();
            const erreur = page.locator('app-playlist-error-view');
            await expect(cartes.first()).toBeVisible({ timeout: 20_000 });
            const filmsAvant = filmsDemandes;
            const seriesAvant = seriesDemandees;
            coupe = false;
            await context.setOffline(true);
            await context.setOffline(false);

            // Séries est redemandée d'elle-même, depuis Films ; Films reste à l'écran.
            await expect
                .poll(() => seriesDemandees, { timeout: 20_000 })
                .toBeGreaterThan(seriesAvant);
            await expect(cartes.first()).toBeVisible();
            await expect(erreur).toHaveCount(0);

            // Séries : chargée, sans « Réessayer ».
            await onglet(page, 'Séries').click();
            await expect(cartes.first()).toBeVisible({ timeout: 20_000 });
            await expect(erreur).toHaveCount(0);
            expect(filmsDemandes).toBe(filmsAvant);
        });

        await onglet(page, 'Films').click();
        await expect(cartes.first()).toBeVisible({ timeout: 20_000 });
        // Internet tombe pendant l'usage, le compte chargé en entier : les
        // films paraissent avant les séries, que le chargement lit ensuite ;
        // coupé entre les deux, le chargement échoue en entier et la page
        // passe à « Une erreur s'est produite » — un autre défaut, d'avant
        // 4-29 (3R-HORS-LIGNE-PENDANT-LE-CHARGEMENT-F1), essayé à part.
        await expect(page.locator('.xtream-route-content')).toHaveAttribute(
            'data-xtream-catalog-ready',
            'true',
            { timeout: 20_000 }
        );
        await expect(bandeau(page)).toHaveCount(0);

        await context.setOffline(true);
        await expect
            .poll(() => page.evaluate(() => navigator.onLine))
            .toBe(false);
        await bandeau(page)
            .waitFor({ state: 'visible', timeout: 5_000 })
            .catch(() => undefined);
        await capturer(page);

        await expect(bandeau(page)).toBeVisible();
        await expect(bandeau(page)).toHaveAttribute('role', 'status');
        await expect(bandeau(page)).toHaveText(
            'Pas de connexion Internet\u00a0: ce qui est déjà chargé reste accessible.'
        );
        // Le navigateur n'a pas de téléchargements : aucun lien vers eux.
        await expect(page.getByTestId('network-offline-downloads')).toHaveCount(
            0
        );
        // Au-dessus de la page (sa propre rangée du cadre), qui reste là.
        const boite = await bandeau(page).boundingBox();
        const contenu = await page
            .locator('main.workspace-content')
            .boundingBox();
        expect(boite).not.toBeNull();
        expect(contenu).not.toBeNull();
        expect(boite?.y ?? -1).toBeGreaterThan(0);
        expect((boite?.y ?? 0) + (boite?.height ?? 0)).toBeLessThanOrEqual(
            (contenu?.y ?? -2) + 1
        );
        await expect(cartes.first()).toBeVisible();

        await context.setOffline(false);
        await expect(bandeau(page)).toHaveCount(0);
        await expect(cartes.first()).toBeVisible();
    });
});
