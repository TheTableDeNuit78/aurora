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
    await page.route('https://**', (route) => route.abort());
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
    test('la connexion coupée : le bandeau sous la barre, la page dessous ; revenue : il part', async ({
        page,
        context,
    }) => {
        await page.setViewportSize({ width: 1600, height: 900 });
        await addXtreamPortal(page, COMPTE);
        await page.evaluate((cle) => localStorage.setItem(cle, 'fr'), LANGUE);
        await page.reload();
        await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
        await expect(onglet(page, 'Films')).toBeVisible();
        const cartes = page.locator('app-grid-list mat-card');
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
