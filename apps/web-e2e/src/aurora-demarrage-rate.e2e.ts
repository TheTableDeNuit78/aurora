import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';

/**
 * 4-28 (Idée 64 ; Hugo, 9 déc. 2026 à 20:50 : « Un écran « Aurora n'a pas pu
 * démarrer » avec la cause et « Réessayer », au lieu d'une fenêtre vide. »)
 * — quand le démarrage d'Angular échoue, l'écran dit la cause et « Réessayer »
 * relance l'app, au lieu de l'attente qui tournait pour toujours.
 *
 * L'échec est un vrai : un script posé avant la page ôte <app-root> dès qu'il
 * paraît, au premier chargement seulement ; Angular ne trouve plus où se
 * poser et son démarrage rejette (NG05104 ; la phrase qui le suit n'existe
 * que dans la version de développement) — rien dans le code de l'app. Le
 * chargement suivant (« Réessayer ») le laisse : l'app démarre.
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium --grep @demarrage`
 * (avec `PLAYWRIGHT_BROWSERS_PATH=.outils/ms-playwright` sur ce PC).
 */

const LANGUE = 'iptvnator:preferred-language';
const ECRAN = 'startup-failure';

const ecran = (page: Page) => page.getByTestId(ECRAN);

/** Le premier chargement perd <app-root> ; les suivants le gardent. */
async function casserLeDemarrage(page: Page, langue: string): Promise<void> {
    await page.addInitScript(
        ({ cle, langue }) => {
            localStorage.setItem(cle, langue);
            if (sessionStorage.getItem('4-28-casse') === 'fait') return;
            sessionStorage.setItem('4-28-casse', 'fait');
            new MutationObserver(() => {
                document.querySelector('app-root')?.remove();
            }).observe(document, { childList: true, subtree: true });
        },
        { cle: LANGUE, langue }
    );
}

/** Ouvre l'app et attend l'échec du démarrage (son erreur dans la console). */
async function ouvrir(page: Page): Promise<void> {
    const echec = page.waitForEvent('console', {
        predicate: (message) =>
            message.type() === 'error' &&
            /NG05104|app-root/.test(message.text()),
    });
    await page.goto('/');
    await echec;
    // L'écran est un morceau chargé après l'échec ; l'ancien code n'en a pas.
    await ecran(page)
        .waitFor({ timeout: 5_000 })
        .catch(() => undefined);
    // La capture « avant » (l'ancien code) attend sa télé cassée chargée
    // (essai-1225 l'avait prise sans le dessin) ; le neuf dessine son
    // triangle avec l'écran : aucune image, rien à attendre (C531).
    await page
        .waitForFunction(
            (id) =>
                Array.from(
                    document.querySelectorAll<HTMLImageElement>(`#${id} img`)
                ).every((img) => img.complete && img.naturalWidth > 0),
            ECRAN,
            { timeout: 5_000 }
        )
        .catch(() => undefined);
    await page.evaluate(
        () =>
            new Promise<void>((done) =>
                requestAnimationFrame(() => requestAnimationFrame(() => done()))
            )
    );
}

/** La capture de la case (avant : sur l'ancien code ; après : le neuf). */
async function capture(page: Page, name: string): Promise<void> {
    const dir = process.env['CAPTURE_DIR'];
    if (!dir) return;
    const tag = process.env['CAPTURE_TAG'] ?? 'apres';
    await page
        .screenshot({ path: `${dir}/4-28-DEMARRAGE-${name}-${tag}.png` })
        .catch(() => undefined);
}

// The app's templates mark their elements with `data-test-id`.
test.use({ serviceWorkers: 'block', testIdAttribute: 'data-test-id' });

test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.route(/^https:\/\//, (route) => route.abort());
    await configureMockProviderBackend(page);
});

test('@demarrage un démarrage raté : « Aurora n’a pas pu démarrer », la cause, et « Réessayer » relance l’app', async ({
    page,
}) => {
    await casserLeDemarrage(page, 'fr');
    await ouvrir(page);
    await capture(page, 'ECHEC');

    const vue = ecran(page);
    await expect(vue).toBeVisible();
    // L'échec du démarrage de l'ancienne (C531) : plus de télé cassée
    // d'IPTVnator ; le triangle d'alerte dessiné avec l'écran, 28 px, et tout
    // dans la même encre grise, le titre de 18 px compris.
    await expect(vue.locator('img')).toHaveCount(0);
    const triangle = vue.locator('svg');
    await expect(triangle).toBeVisible();
    const look = await vue.evaluate((section) => {
        const icone = section.querySelector('svg');
        const h1 = section.querySelector('h1');
        const lu = (el: Element | null) =>
            el ? getComputedStyle(el) : ({} as CSSStyleDeclaration);
        return {
            iconeLargeur: icone?.getBoundingClientRect().width ?? 0,
            iconeTraits: icone?.querySelectorAll('path').length ?? 0,
            iconeCouleur: lu(icone).color,
            ecranCouleur: lu(section).color,
            titreCouleur: lu(h1).color,
            titreTaille: lu(h1).fontSize,
        };
    });
    expect(look.iconeLargeur).toBe(28);
    expect(look.iconeTraits).toBe(3);
    expect(look.iconeCouleur).toBe(look.ecranCouleur);
    expect(look.titreCouleur).toBe(look.ecranCouleur);
    expect(look.titreTaille).toBe('18px');
    await expect(vue.getByRole('heading')).toHaveText(
        'Aurora n’a pas pu démarrer'
    );
    await expect(vue).toContainText(
        'Une erreur l’a arrêtée pendant son démarrage'
    );
    await expect(vue.getByTestId(`${ECRAN}-cause`)).toContainText('NG05104');
    await expect(vue).toContainText(
        'Réessaie. Si ça recommence, ferme Aurora puis rouvre-la.'
    );
    // L'attente et l'intro sont parties ; « Réessayer » a le focus.
    await expect(page.locator('#initial-splash')).toHaveCount(0);
    await expect(page.locator('.aurora-intro')).toHaveCount(0);
    const reessayer = vue.getByTestId(`${ECRAN}-retry`);
    await expect(reessayer).toHaveText('Réessayer');
    await expect(reessayer).toBeFocused();

    // Le détail technique, replié, dit l'erreur entière.
    const detail = vue.getByTestId(`${ECRAN}-detail`);
    await expect(detail).toBeHidden();
    await vue.locator('summary').click();
    await expect(detail).toContainText('NG05104');

    // Réessayer : la page se recharge et l'app démarre.
    await Promise.all([page.waitForEvent('load'), reessayer.click()]);
    await expect(page.locator('app-root > *').first()).toBeAttached();
    await expect(page.locator('#initial-splash')).toHaveCount(0, {
        timeout: 15_000,
    });
    await expect(ecran(page)).toHaveCount(0);
    await capture(page, 'REESSAYE');
});

test('@demarrage un démarrage raté, l’app en anglais : l’écran parle anglais', async ({
    page,
}) => {
    await casserLeDemarrage(page, 'en');
    await ouvrir(page);

    const vue = ecran(page);
    await expect(vue.getByRole('heading')).toHaveText('Aurora could not start');
    await expect(vue.getByTestId(`${ECRAN}-retry`)).toHaveText('Try again');
    await expect(vue).toHaveAttribute('lang', 'en');
});
