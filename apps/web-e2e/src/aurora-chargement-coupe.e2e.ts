import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * 3R-HORS-LIGNE-PENDANT-LE-CHARGEMENT-F1 (la 1, 14 déc. 2026, vu en essayant
 * 4-29) — le premier chargement d'un compte lit les chaînes, puis les films,
 * puis les séries ; le réseau qui tombe entre les films et les séries faisait
 * échouer le chargement entier : « Une erreur s'est produite » couvrait aussi
 * Films, déjà chargé. Maintenant : Films reste à l'écran ; Séries, seule, dit
 * l'erreur avec « Réessayer » ; le réseau revenu, Séries se charge seule.
 *
 * La coupure : la demande des séries (action=get_series) échoue tant que
 * `coupe` vaut vrai, les autres passent.
 *
 * Captures (`CAPTURE_DIR`, `CAPTURE_TAG`) : CHARGEMENT-COUPE-FILMS-<tag>.png,
 * Films juste après l'échec des séries (l'« avant » montre l'ancienne app).
 */

const LANGUE = 'iptvnator:preferred-language';
const COMPTE = { username: 'marketing', password: 'marketing' };

const onglet = (page: Page, nom: string) =>
    page.locator('.bar-tab', { hasText: nom });

async function capturer(page: Page): Promise<void> {
    const dossier = process.env['CAPTURE_DIR'];
    if (!dossier) return;
    const tag = process.env['CAPTURE_TAG'] ?? 'x';
    await page.screenshot({
        path: `${dossier}/CHARGEMENT-COUPE-FILMS-${tag}.png`,
    });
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

test('@horsligne les séries tombent au premier chargement : Films reste, Séries dit l’erreur puis se charge seule', async ({
    page,
    context,
}) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    let coupe = true;
    let refusees = 0;
    // Posée après interceptXtreamRequests : Playwright lit la dernière route
    // d'abord ; une autre demande passe à la suivante (le faux fournisseur).
    await page.route('**/localhost:3000/xtream**', async (route) => {
        const action = new URL(route.request().url()).searchParams.get(
            'action'
        );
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
    await expect.poll(() => refusees, { timeout: 30_000 }).toBeGreaterThan(0);

    // Séries d'abord : son erreur prouve que le chargement a bien échoué.
    await onglet(page, 'Séries').click();
    const erreur = page.locator('app-playlist-error-view');
    await expect(erreur).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('button', { name: 'Réessayer' })).toBeVisible();

    // Films, déjà chargé : à l'écran, sans l'erreur.
    await onglet(page, 'Films').click();
    const cartes = page.locator('app-grid-list mat-card');
    // La capture d'abord, sur ce que montre Films (l'ancienne app : l'erreur).
    await expect(cartes.first().or(erreur)).toBeVisible({ timeout: 20_000 });
    await capturer(page);
    await expect(cartes.first()).toBeVisible({ timeout: 20_000 });
    await expect(erreur).toHaveCount(0);

    // Le réseau revient pendant que Séries dit l'erreur : elle se charge seule.
    await onglet(page, 'Séries').click();
    await expect(erreur).toBeVisible();
    coupe = false;
    await context.setOffline(true);
    await context.setOffline(false);
    await expect(cartes.first()).toBeVisible({ timeout: 20_000 });
    await expect(erreur).toHaveCount(0);
});

/**
 * 3R-HORS-LIGNE-RETOUR-AUTRE-PAGE-F1 (la 1, 14 déc. 2026) — le réseau revenu
 * pendant qu'on regarde Films n'était entendu que de l'écran d'erreur de
 * Séries : en y allant, l'erreur restait jusqu'à « Réessayer ». Et la reprise
 * relançait tout le chargement (Films repassait au chargement, ses films
 * redemandés). Maintenant : le réseau revenu sur Films, Séries se charge seule,
 * sans que Films redemande ses films.
 */
test('@horsligne le réseau revient sur Films : Séries se charge seule, Films reste', async ({
    page,
    context,
}) => {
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
    await expect.poll(() => refusees, { timeout: 30_000 }).toBeGreaterThan(0);

    // Sur Films, chargé : le réseau revient.
    await onglet(page, 'Films').click();
    const cartes = page.locator('app-grid-list mat-card');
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
