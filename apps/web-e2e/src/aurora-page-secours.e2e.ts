import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * 4-30 (Idée 68 ; Hugo, 9 déc. 2026 à 20:50 : « Si une page plante : un écran
 * avec l'explication, « Réessayer » et « Recharger », au lieu d'une page
 * blanche. ») — le `@boundary` du shell autour de la sortie des pages : la
 * page qui plante laisse place à l'écran de secours, la barre reste vivante ;
 * « Réessayer » la redonne, un autre écran s'ouvre d'un clic, « Recharger
 * l'app » recharge la fenêtre.
 *
 * Le plantage est un vrai : le gabarit de la vraie page jette à chaque
 * rafraîchissement, pris dans la table où Angular range ses vues (l'app
 * construite l'a aussi, pas l'outil de débogage `ng`) — rien dans le code de
 * l'app.
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium --grep @secours`
 * (avec `PLAYWRIGHT_BROWSERS_PATH=.outils/ms-playwright` sur ce PC).
 */

const LANGUE = 'iptvnator:preferred-language';
const COMPTE = { username: 'marketing', password: 'marketing' };
const MESSAGE = '4-30 : la page a planté (essai)';

const secours = (page: Page) => page.getByTestId('page-rescue');
const onglet = (page: Page, nom: string) =>
    page.locator('.bar-tab', { hasText: nom });

/** Le compte ajouté, l'app en français, sur la page des films du compte. */
async function preparer(page: Page): Promise<void> {
    await page.setViewportSize({ width: 1600, height: 900 });
    await addXtreamPortal(page, COMPTE);
    await page.evaluate((cle) => localStorage.setItem(cle, 'fr'), LANGUE);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
    await expect(onglet(page, 'Films')).toBeVisible();
    await expect(pageDuShell(page)).toHaveCount(1);
}

/** La page posée par la sortie du shell (l'élément juste après elle). */
function pageDuShell(page: Page) {
    return page.locator('main.workspace-content > router-outlet + *');
}

/** La table des vues d'Angular, vue à la 1re qu'il y range : `__vues`. */
async function montrerLesVues(page: Page): Promise<void> {
    await page.addInitScript(() => {
        const ranger = Map.prototype.set;
        Map.prototype.set = function (
            this: Map<unknown, unknown>,
            cle: unknown,
            valeur: unknown
        ) {
            if (Array.isArray(valeur) && valeur[1]?.blueprint) {
                (window as unknown as { __vues?: unknown }).__vues = this;
                Map.prototype.set = ranger;
            }
            return ranger.call(this, cle, valeur);
        };
    });
}

/**
 * Le gabarit de la page posée dans la sortie du shell jette à chaque
 * rafraîchissement ; `__reparer()` le remet. Le focus quitte la page avant,
 * comme quand on lit sans rien toucher.
 */
async function casser(page: Page): Promise<void> {
    await page.evaluate((message) => {
        type Gabarit = (rf: number, ctx: unknown) => void;
        // Une vue d'Angular : son élément (0), son gabarit (1 ; `true` : une
        // boîte de vues), ses drapeaux (2), sa mère (3), son planificateur (10).
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        type Vue = any[];
        const fenetre = window as unknown as {
            __vues?: Map<unknown, Vue>;
            __reparer?: () => void;
        };
        const hote = document.querySelector(
            'main.workspace-content > router-outlet + *'
        ) as (Element & { __ngContext__?: unknown }) | null;
        const vue = fenetre.__vues
            ?.get(hote?.__ngContext__)
            ?.map((x) => (Array.isArray(x) && x[1] === true ? x[0] : x))
            .find((x) => Array.isArray(x) && x[0] === hote) as Vue | undefined;
        if (!vue) {
            throw new Error('aucune vue d’Angular pour la page dans la sortie');
        }
        const tView = vue[1] as { template: Gabarit };
        const original = tView.template;
        tView.template = (rf, ctx) => {
            // 2 : le passage de mise à jour (1 : la création).
            if (rf === 2) throw new Error(message);
            original(rf, ctx);
        };
        fenetre.__reparer = () => {
            tView.template = original;
        };
        (document.activeElement as HTMLElement | null)?.blur();
        // À rafraîchir, elle et celles qui la portent, comme après un geste
        // (`markViewDirty` d'Angular) ; l'app s'en charge aussitôt.
        for (let v: Vue | null = vue; v; v = v[3]) {
            if (v[1] !== true) v[2] |= 64 | 1024;
        }
        vue[10].changeDetectionScheduler.notify(3);
    }, MESSAGE);
}

async function reparer(page: Page): Promise<void> {
    await page.evaluate(() =>
        (window as unknown as { __reparer?: () => void }).__reparer?.()
    );
}

/** La capture de la case (avant : sur l'ancien code ; après : le neuf). */
async function capture(page: Page, name: string): Promise<void> {
    const dir = process.env['CAPTURE_DIR'];
    if (!dir) return;
    const tag = process.env['CAPTURE_TAG'] ?? 'apres';
    await page
        .screenshot({ path: `${dir}/4-30-SECOURS-${name}-${tag}.png` })
        .catch(() => undefined);
}

// The app's templates mark their elements with `data-test-id`.
test.use({ serviceWorkers: 'block', testIdAttribute: 'data-test-id' });

test.beforeEach(async ({ page, request }) => {
    await request.post(
        `${MOCK_SERVER}/reset?username=${COMPTE.username}&password=${COMPTE.password}`
    );
    await page.route(/^https:\/\//, (route) => route.abort());
    await configureMockProviderBackend(page);
    await montrerLesVues(page);
    await page.goto('/');
    await interceptXtreamRequests(page);
});

test('@secours une page qui plante : l’écran de secours à sa place, la barre vivante, « Réessayer » la redonne ; un autre écran s’ouvre ; « Recharger l’app » recharge', async ({
    page,
}) => {
    test.setTimeout(120_000);
    await preparer(page);
    const adresse = page.url();

    await casser(page);
    // Deux images : ce que l'app montre après le plantage (avant : sur
    // l'ancien code, qui n'a pas d'écran de secours).
    await page.evaluate(
        () =>
            new Promise<void>((done) =>
                requestAnimationFrame(() => requestAnimationFrame(() => done()))
            )
    );
    const titre = secours(page).getByRole('heading');
    const titreAvant = await titre
        .boundingBox({ timeout: 2_000 })
        .catch(() => null);
    // La capture « avant » (l'ancien code) attend sa télé cassée chargée ;
    // le neuf n'a aucune image : rien à attendre.
    await page
        .waitForFunction(
            () =>
                Array.from(
                    document.querySelectorAll<HTMLImageElement>(
                        '[data-test-id="page-rescue"] img'
                    )
                ).every((img) => img.complete && img.naturalWidth > 0),
            undefined,
            { timeout: 5_000 }
        )
        .catch(() => undefined);
    await capture(page, 'PLANTEE');

    const ecran = secours(page);
    await expect(ecran).toBeVisible();
    // La carte de l'ancienne (C531) : plus de télé cassée d'IPTVnator ; le
    // triangle d'alerte, dessiné avec la page, 28 px, dans l'ambre de la
    // carte ; le titre dans l'encre du texte ; rien n'a bougé depuis la
    // première image.
    await expect(ecran.locator('img')).toHaveCount(0);
    const triangle = ecran.getByTestId('page-rescue-icon');
    await expect(triangle).toBeVisible();
    const look = await ecran.evaluate((carte) => {
        const icone = carte.querySelector('[data-test-id="page-rescue-icon"]');
        const h2 = carte.querySelector('h2');
        const lu = (el: Element | null) =>
            el ? getComputedStyle(el) : ({} as CSSStyleDeclaration);
        return {
            iconeLargeur: icone?.getBoundingClientRect().width ?? 0,
            iconeTraits: !!icone?.querySelector('svg path'),
            iconeCouleur: lu(icone).color,
            carteCouleur: lu(carte).color,
            titreCouleur: lu(h2).color,
            titreTaille: lu(h2).fontSize,
            titreGras: lu(h2).fontWeight,
        };
    });
    expect(look.iconeLargeur).toBe(28);
    expect(look.iconeTraits).toBe(true);
    expect(look.iconeCouleur).toBe(look.carteCouleur);
    expect(look.titreCouleur).not.toBe(look.carteCouleur);
    expect(look.titreTaille).toBe('21px');
    expect(look.titreGras).toBe('700');
    expect(titreAvant).not.toBeNull();
    expect((await titre.boundingBox())?.y).toBe(titreAvant?.y);
    await expect(ecran.getByRole('heading')).toHaveText('Cette page a planté');
    await expect(ecran).toContainText('Le reste de l’app marche toujours.');
    await expect(ecran.getByTestId('page-rescue-retry')).toHaveText(
        /Réessayer/
    );
    await expect(ecran.getByTestId('page-rescue-reload')).toHaveText(
        /Recharger l’app/
    );
    // Le focus que le plantage a perdu revient au titre.
    await expect(ecran.getByRole('heading')).toBeFocused();
    // La page est partie, la barre reste.
    await expect(pageDuShell(page)).toHaveCount(0);
    await expect(onglet(page, 'Films')).toBeVisible();
    expect(page.url()).toBe(adresse);

    // Le détail technique, replié, dit l'erreur.
    const detail = ecran.getByTestId('page-rescue-detail');
    await expect(detail).toBeHidden();
    await ecran.locator('summary').click();
    await expect(detail).toContainText(MESSAGE);

    // Réessayer, la page encore cassée : elle replante, un écran neuf
    // revient (son détail replié de nouveau).
    await ecran.getByTestId('page-rescue-retry').click();
    await expect(secours(page)).toBeVisible();
    await expect(detail).toBeHidden();

    // Réparée : Réessayer la redonne, à la même adresse.
    await reparer(page);
    await secours(page).getByTestId('page-rescue-retry').click();
    await expect(secours(page)).toHaveCount(0);
    await expect(pageDuShell(page)).toHaveCount(1);
    expect(page.url()).toBe(adresse);

    await test.step('un autre écran s’ouvre d’un clic dans la barre', async () => {
        await casser(page);
        await expect(secours(page)).toBeVisible();

        await onglet(page, 'Favoris').click();

        await expect(page).toHaveURL(/\/workspace\/global-favorites/);
        await expect(secours(page)).toHaveCount(0);
        await expect(pageDuShell(page)).toHaveCount(1);
        await capture(page, 'AUTRE-ECRAN');
    });

    // Films garde son gabarit cassé : réparé avant d’y revenir.
    await reparer(page);
    await onglet(page, 'Films').click();
    await page.waitForURL(/\/vod/);
    await expect(page.locator('app-grid-list mat-card').first()).toBeVisible();

    await test.step('« Recharger l’app » recharge la fenêtre', async () => {
        await casser(page);
        await expect(secours(page)).toBeVisible();

        await Promise.all([
            page.waitForEvent('load'),
            secours(page).getByTestId('page-rescue-reload').click(),
        ]);

        await expect(onglet(page, 'Films')).toBeVisible();
        await expect(secours(page)).toHaveCount(0);
        await expect(pageDuShell(page)).toHaveCount(1);
    });
});
