import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * 4-20 — l'idée 4 (Hugo, 9 déc. 2026 à 20:29 : « Numéro 4. Je le veux. ») :
 * l'ordre des écrans de la barre du haut, choisi dans Réglages > Apparence,
 * carte « Ordre des écrans en haut ». Chaque écran monte ou descend d'une
 * place par ses flèches ; la barre suit à « Enregistrer » et garde l'ordre
 * au rechargement ; « Comptes » reste toujours au bout ; « Remettre l'ordre
 * d'origine » la remet. En web, pas de « Téléchargements » (il vit dans
 * l'app de bureau).
 *
 * La barre se juge sur la page des films du compte : son adresse porte le
 * compte, chaque passage la recharge en entier (l'ordre vient donc du
 * réglage enregistré, jamais d'un état resté en mémoire).
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium --grep @barre-ordre`
 * (avec `PLAYWRIGHT_BROWSERS_PATH=.outils/ms-playwright` sur ce PC).
 */

const LANGUE = 'iptvnator:preferred-language';
const COMPTE = { username: 'marketing', password: 'marketing' };
const ORIGINE = [
    'Accueil',
    'Films',
    'Séries',
    'Direct',
    'Favoris',
    'Historique',
];
const LARGE = { width: 1600, height: 900 };
/** La largeur où des écrans du cadre passent sous « ⋯ » (aurora-barre-du-haut). */
const ETROITE = { width: 780, height: 800 };

const onglets = (page: Page) => page.locator('.bar-tab');
const lignes = (page: Page) =>
    page.getByTestId('bar-order-item').locator('.bar-order__name');
const annonce = (page: Page) =>
    page.locator('[data-setting-id="bar-order"] [aria-live="polite"]');

/** Le compte ajouté, l'app en français ; rend l'adresse des films du compte. */
async function preparer(page: Page): Promise<string> {
    await page.setViewportSize(LARGE);
    await addXtreamPortal(page, COMPTE);
    await page.evaluate((cle) => localStorage.setItem(cle, 'fr'), LANGUE);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
    await expect(onglets(page)).toHaveText([...ORIGINE, 'Comptes']);
    return page.url();
}

async function ouvrirApparence(page: Page): Promise<void> {
    await page.goto('/workspace/settings/appearance');
    await expect(page.getByTestId('bar-order-list')).toBeVisible();
}

/** « Enregistrer », puis le réglage posé : le bandeau part, le toast vient. */
async function enregistrer(page: Page): Promise<void> {
    await page.getByTestId('save-settings').click();
    await expect(page.locator('.settings-snackbar')).toBeVisible();
    await expect(page.getByTestId('settings-unsaved-bar')).toHaveCount(0);
}

/** La barre, rechargée sur les films du compte. */
async function barreApres(page: Page, films: string): Promise<void> {
    await page.goto(films);
    await expect(onglets(page).first()).toBeVisible();
}

// The app's templates mark their elements with `data-test-id`.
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

test('@barre-ordre @barre @settings la carte range les écrans, la barre suit à « Enregistrer » et se remet', async ({
    page,
}) => {
    const films = await preparer(page);
    await ouvrirApparence(page);

    // Les six écrans du web, dans l'ordre d'origine ; rien à remettre.
    await expect(lignes(page)).toHaveText(ORIGINE);
    await expect(page.getByTestId('bar-order-reset')).toBeDisabled();
    await expect(page.getByTestId('bar-order-up-home')).toBeDisabled();
    await expect(page.getByTestId('bar-order-down-history')).toBeDisabled();
    await expect(page.getByTestId('bar-order-down-home')).toHaveAccessibleName(
        'Descendre Accueil'
    );

    // Au clavier : « Descendre Accueil » le passe 2e ; le clavier reste sur
    // sa flèche, l'annonce dit sa place.
    await page.getByTestId('bar-order-down-home').focus();
    await page.keyboard.press('Enter');
    await expect(lignes(page)).toHaveText([
        'Films',
        'Accueil',
        'Séries',
        'Direct',
        'Favoris',
        'Historique',
    ]);
    await expect(page.getByTestId('bar-order-down-home')).toBeFocused();
    await expect(annonce(page)).toHaveText(
        'Accueil est maintenant en position 2'
    );
    await expect(page.getByTestId('bar-order-reset')).toBeEnabled();

    // « Annuler » rend l'ordre enregistré.
    await page.getByTestId('discard-settings').click();
    await expect(lignes(page)).toHaveText(ORIGINE);
    await expect(page.getByTestId('bar-order-reset')).toBeDisabled();

    // De nouveau, puis « Enregistrer » : la barre suit, rechargée,
    // « Comptes » au bout.
    await page.getByTestId('bar-order-down-home').click();
    await enregistrer(page);
    await barreApres(page, films);
    await expect(onglets(page)).toHaveText([
        'Films',
        'Accueil',
        'Séries',
        'Direct',
        'Favoris',
        'Historique',
        'Comptes',
    ]);

    // La carte relit l'ordre enregistré ; « Remettre l'ordre d'origine »,
    // « Enregistrer » : la barre revient comme avant.
    await ouvrirApparence(page);
    await expect(lignes(page).first()).toHaveText('Films');
    await page.getByTestId('bar-order-reset').click();
    await expect(lignes(page)).toHaveText(ORIGINE);
    await enregistrer(page);
    await barreApres(page, films);
    await expect(onglets(page)).toHaveText([...ORIGINE, 'Comptes']);
});

test('@barre-ordre @barre ce qui passe sous « ⋯ » suit l’ordre choisi, « Comptes » jamais', async ({
    page,
}) => {
    const films = await preparer(page);
    await ouvrirApparence(page);

    // Accueil tout au bout, au clavier : la flèche du bas s'éteint au bout,
    // le clavier passe sur celle du haut.
    await page.getByTestId('bar-order-down-home').focus();
    for (let place = 2; place <= ORIGINE.length; place++) {
        await page.keyboard.press('Enter');
        await expect(annonce(page)).toHaveText(
            `Accueil est maintenant en position ${place}`
        );
    }
    const choisi = [
        'Films',
        'Séries',
        'Direct',
        'Favoris',
        'Historique',
        'Accueil',
    ];
    await expect(lignes(page)).toHaveText(choisi);
    await expect(page.getByTestId('bar-order-down-home')).toBeDisabled();
    await expect(page.getByTestId('bar-order-up-home')).toBeFocused();
    await enregistrer(page);

    await barreApres(page, films);
    await expect(onglets(page)).toHaveText([...choisi, 'Comptes']);
    await page.setViewportSize(ETROITE);

    // « Comptes » reste, épinglé.
    const caches = page.locator('.bar-tab.is-overflowing');
    await expect(caches).not.toHaveCount(0);
    await expect(page.getByTestId('bar-tab-accounts')).toBeInViewport({
        ratio: 1,
    });

    // Les derniers du cadre partent les premiers, dans l'ordre choisi :
    // Accueil, au bout, d'abord ; « ⋯ » les liste d'abord, dans le même ordre.
    // Sur une machine chargée, la barre les cache en deux temps (Accueil, puis
    // Historique) : la barre et la liste se relisent ensemble, jamais l'une
    // avant l'autre (5-ESSAI-BARRE-ORDRE-153-A-DEUX-INSTABLE-F4).
    await page.locator('[data-test-id="rail-more"]').click();
    const panneau = page.locator('[data-test-id="rail-more-panel"]');
    await expect(panneau).toBeVisible();
    await expect(async () => {
        const nomsCaches = (await caches.allTextContents()).map((t) =>
            t.trim()
        );
        const noms = await panneau
            .locator('a.rail-more-link')
            .evaluateAll((els) =>
                els.map((e) => e.querySelector('span')?.textContent?.trim())
            );
        expect(nomsCaches).toContain('Accueil');
        expect(nomsCaches).toEqual(choisi.slice(-nomsCaches.length));
        expect(noms.slice(0, nomsCaches.length)).toEqual(nomsCaches);
    }).toPass({ timeout: 5_000 });
});
