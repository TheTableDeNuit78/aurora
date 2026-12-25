import type { BrowserContext, Page, Route } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { waitForSheetHeadSettled } from './sheet-head.helpers';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * 3R-FICHE-HORS-LIGNE-F5 (C487 C ; Hugo, 10 déc. 2026 à 16:48 : « C » ;
 * 20:54 : « impossible de charger cette fiche. C'est quand je n'ai pas de
 * connexion. Attention, hein. ») : sans connexion, la fiche d'un film ou
 * d'une série disait seulement « Impossible de charger cette fiche ». Elle
 * garde ce qu'elle sait du titre (sa tête, celle de la carte), dit pourquoi
 * le reste manque, et la fiche complète revient seule avec le réseau — sans
 * un geste.
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium xtream-fiche-hors-ligne`
 * (avec `PLAYWRIGHT_BROWSERS_PATH=.outils/ms-playwright` sur ce PC).
 */

const LANGUE = 'iptvnator:preferred-language';
const COMPTE = { username: 'marketing', password: 'marketing' };
const PROXY = '**/localhost:3000/xtream**';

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

/** Les cartes de la grille ouverte. */
const lesCartes = (page: Page) => page.locator('app-grid-list mat-card');

/** L'adresse d'une fiche de `section`. */
const adresseDeFiche = (section: 'vod' | 'series') =>
    new RegExp(`/${section}/[^/]+/[^/]+`);

/**
 * Le compte ajouté, en français, sur `section` (films ou séries) ; un premier
 * titre ouvert EN LIGNE, puis la grille : le code de la fiche est alors chargé,
 * comme sur le PC où il est sur le disque (sans lui, hors ligne, la fiche ne
 * s'ouvrirait pas du tout — une autre panne).
 */
async function ouvrirEnLigne(
    page: Page,
    section: 'vod' | 'series'
): Promise<void> {
    const cartes = lesCartes(page);
    await addXtreamPortal(page, COMPTE);
    await page.evaluate((cle) => localStorage.setItem(cle, 'fr'), LANGUE);
    const base = page.url().replace(/\/vod.*$/, '');
    await page.goto(`${base}/${section}`);
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
    await expect(cartes.first()).toBeVisible({ timeout: 20_000 });

    await cartes.first().click();
    await page.waitForURL(adresseDeFiche(section), { timeout: 15_000 });
    await waitForSheetHeadSettled(page);
    await page.goBack();
}

/**
 * La connexion coupée, puis la carte de `rang` ouverte, de la grille. Rend le
 * nom de cette carte et de quoi rendre le réseau.
 */
async function couperPuisOuvrir(
    page: Page,
    context: BrowserContext,
    section: 'vod' | 'series',
    rang: number
): Promise<{ titre: string; rendreLeReseau: () => Promise<void> }> {
    const carte = lesCartes(page).nth(rang);
    await expect(carte).toBeVisible({ timeout: 20_000 });
    // Le pointeur hors des cartes : leur survol demande leur fiche d'avance
    // (C145 d2, `sheet-prefetch.directive.ts`) ; celle de `rang`, jamais
    // survolée, n'est pas gardée — si elle l'était, elle s'ouvrirait entière
    // et l'essai le dirait (pas de faux vert).
    await page.mouse.move(1, 1);

    // La connexion coupée : le navigateur le sait (navigator.onLine faux),
    // et plus rien ne répond à /xtream (au cas où l'émulation laisserait
    // passer l'adresse locale).
    const couper = (route: Route) => route.abort('internetdisconnected');
    await page.route(PROXY, couper);
    await context.setOffline(true);
    expect(await page.evaluate(() => navigator.onLine)).toBe(false);

    const titre =
        (
            await carte.locator('mat-card-actions .title').textContent()
        )?.trim() ?? '';
    expect(titre).toBeTruthy();
    await carte.click();
    await page.waitForURL(adresseDeFiche(section), { timeout: 15_000 });
    return {
        titre,
        rendreLeReseau: async () => {
            await page.unroute(PROXY, couper);
            await context.setOffline(false);
        },
    };
}

/**
 * L'état hors ligne, capturé dès qu'il est posé, quel que soit le code : sur
 * l'ancien, la même capture est l'« avant » (C495 C), et la suite tombe — la
 * preuve que l'essai voit le défaut. Puis la ligne, ses mots, la tête gardée.
 */
async function verifierHorsLigne(
    page: Page,
    prefixe: 'vod' | 'series',
    titre: string,
    capture: string
): Promise<void> {
    const ligne = page.locator(`[data-testid="${prefixe}-detail-failure"]`);
    await expect(
        ligne.or(page.getByText('Impossible de charger cette fiche'))
    ).toBeVisible({ timeout: 15_000 });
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
    await page.screenshot({ path: test.info().outputPath(capture) });
    await expect(ligne).toBeVisible();
    const texte = page.locator(
        `[data-testid="${prefixe}-detail-failure-text"]`
    );
    await expect(texte).toContainText('Pas de connexion Internet');
    await expect(texte).toContainText(
        'la fiche complète revient seule avec le réseau'
    );
    await expect(
        page.locator(`[data-testid="${prefixe}-detail-failure-retry"]`)
    ).toHaveText('Réessayer');
    // La tête que la fiche connaît, gardée : le nom du titre, sans les lignes
    // grises de l'attente (plus rien n'est en route).
    const nom = page.locator('.details__title');
    await expect(nom).toBeVisible();
    await expect(nom).toContainText(titre);
    await expect(
        page.locator('[data-test-id="hero-pending-description"]')
    ).toHaveCount(0);
    await expect(
        page.getByText('Impossible de charger cette fiche')
    ).toHaveCount(0);
}

/** LA SONDE : ce que la page entend du réseau, et chaque demande de la fiche. */
async function ecouter(page: Page) {
    const debut = Date.now();
    let trace: string[] = [];
    const noter = (quoi: string) =>
        void trace.push(`${Date.now() - debut} ${quoi}`);
    await page.exposeFunction('noterSonde', noter);
    await page.addInitScript(() => {
        const dire = (window as unknown as { noterSonde(q: string): void })
            .noterSonde;
        for (const quoi of ['online', 'offline'])
            window.addEventListener(quoi, () =>
                dire(
                    `page:${quoi} onLine=${navigator.onLine} ligne=${!!document.querySelector('[data-testid="vod-detail-failure"]')}`
                )
            );
    });
    const nom = (url: string) =>
        /[?&]action=([a-z_]+)/.exec(url)?.[1] ??
        new URL(url).pathname.split('/').slice(0, 3).join('/');
    const suivie = (url: string) => /localhost:3000|get_vod_info/.test(url);
    page.on('request', (r) => {
        if (suivie(r.url())) noter(`demande ${nom(r.url())}`);
    });
    page.on('requestfailed', (r) => {
        if (suivie(r.url()))
            noter(`RATEE ${nom(r.url())} ${r.failure()?.errorText}`);
    });
    page.on('response', (r) => {
        if (suivie(r.url())) noter(`reponse ${nom(r.url())} ${r.status()}`);
    });
    return {
        noter,
        vider: () => (trace = []),
        lue: () => trace.join(' | '),
    };
}

/** Le bandeau du téléphone (Material), le dernier ouvert. */
const leBandeau = (page: Page) =>
    page.locator('mat-snack-bar-container').last();

test('un film sans connexion : la fiche garde sa tête, dit pourquoi, et revient entière seule avec le réseau, le bandeau de la panne parti avec elle', async ({
    page,
    context,
}) => {
    test.setTimeout(90_000);
    const sonde = await ecouter(page);
    await ouvrirEnLigne(page, 'vod');

    await test.step('la fiche garde sa tête, dit pourquoi, et revient entière seule avec le réseau', async () => {
        const { titre, rendreLeReseau } = await couperPuisOuvrir(
            page,
            context,
            'vod',
            3
        );
        await verifierHorsLigne(page, 'vod', titre, 'fiche-hors-ligne.png');
        // « Lire » grisé : le film n'est pas téléchargé, rien à lire sans sa
        // fiche ; il ne reste pas appuyé jusqu'au retour du réseau.
        await expect(
            page.locator('button[data-testid="vod-primary-action"]')
        ).toBeDisabled();

        // Le réseau revient : la fiche complète arrive seule — à l'événement
        // `online` quand Chromium l'envoie, sinon au prochain essai espacé
        // (15 s) ; aucun clic.
        sonde.noter('RENDRE');
        await rendreLeReseau();
        const rendu = Date.now();
        sonde.noter('RENDU');
        await expect(
            page.locator('[data-testid="vod-detail-failure"]')
        ).toHaveCount(0, { timeout: 20_000 });
        sonde.noter('REVENUE');
        console.log(`SONDE 1 ${sonde.lue()}`);
        expect
            .soft(Date.now() - rendu, `SONDE 1 ${sonde.lue()}`)
            .toBeLessThan(2_500);
        await waitForSheetHeadSettled(page);
        await expect(
            page.locator('app-content-hero .details__description')
        ).toBeVisible();
        await expect(
            page.locator('button[data-testid="vod-primary-action"]')
        ).toBeEnabled();
        await page.screenshot({
            path: test.info().outputPath('fiche-revenue.png'),
        });
    });

    // 3R-TEL-BANDEAU-RESTE-APRES-RETOUR-F5 (la 5, 11 déc. 2026, vu sur les mêmes
    // captures) : le réseau revenu, la fiche revient seule, mais le bandeau de la
    // panne restait jusqu'à 5 s à côté d'elle, faux. Il part avec la réponse qui
    // la ramène.
    await test.step('le réseau revenu, le bandeau de la panne part avec la fiche revenue', async () => {
        // La carte d'à côté : celle d'avant est gardée, elle s'ouvrirait entière. Et
        // plus aucun bandeau de la 1re panne, qu'on prendrait pour celui de la 2e.
        await page.goBack();
        await expect(page.locator('mat-snack-bar-container')).toHaveCount(0);
        sonde.vider();
        const { rendreLeReseau } = await couperPuisOuvrir(
            page,
            context,
            'vod',
            4
        );
        await expect(leBandeau(page)).toBeVisible({ timeout: 15_000 });
        const vu = Date.now();
        sonde.noter('BANDEAU VU, RENDRE');
        await rendreLeReseau();
        sonde.noter('RENDU');
        await expect(
            page.locator('[data-testid="vod-detail-failure"]')
        ).toHaveCount(0, { timeout: 20_000 });
        sonde.noter('REVENUE');
        console.log(`SONDE 2 ${sonde.lue()}`);
        // Pas de faux vert : revenue tard, le bandeau serait parti de lui-même
        // (5 s), sur l'ancien code aussi.
        expect(
            Date.now() - vu,
            `la fiche revient avant la fin du bandeau (5 s) — SONDE 2 ${sonde.lue()}`
        ).toBeLessThan(2_500);
        await expect(page.locator('mat-snack-bar-container')).toHaveCount(0, {
            timeout: 1_500,
        });
        await waitForSheetHeadSettled(page);
        await page.screenshot({
            path: test.info().outputPath('fiche-revenue-sans-bandeau.png'),
        });
    });
});

test('une série sans connexion : le bandeau dit la connexion, comme la fiche — pas le PC ; la ligne à la place des épisodes, puis les épisodes seuls avec le réseau', async ({
    page,
    context,
}) => {
    test.setTimeout(60_000);
    await ouvrirEnLigne(page, 'series');
    const { titre, rendreLeReseau } = await couperPuisOuvrir(
        page,
        context,
        'series',
        3
    );

    // 3R-TEL-BANDEAU-HORS-LIGNE-F5 (la 5, 11 déc. 2026, vu sur les captures de
    // 3R-FICHE-HORS-LIGNE-F5) : sans connexion, le bandeau disait « Ton PC ne
    // répond pas » à côté de la fiche qui dit « Pas de connexion Internet » —
    // deux raisons pour une seule panne. Il dit la connexion, comme la fiche.
    // Lu d'abord : il ne reste que 5 s.
    await test.step('le bandeau dit la connexion, comme la fiche — pas le PC', async () => {
        const bandeau = leBandeau(page);
        await expect(bandeau).toBeVisible({ timeout: 15_000 });
        await page.screenshot({
            path: test.info().outputPath('bandeau-hors-ligne.png'),
        });
        await expect(bandeau).toContainText('Pas de connexion Internet');
        await expect(bandeau).toContainText('réessaie quand elle revient');
        await expect(bandeau).not.toContainText('Ton PC');
    });

    await test.step('la ligne à la place des épisodes, puis les épisodes seuls avec le réseau', async () => {
        await verifierHorsLigne(page, 'series', titre, 'serie-hors-ligne.png');
        await expect(page.locator('app-season-container')).toHaveCount(0);

        await rendreLeReseau();
        await expect(
            page.locator('[data-testid="series-detail-failure"]')
        ).toHaveCount(0, { timeout: 20_000 });
        await expect(page.locator('app-season-container')).toBeVisible({
            timeout: 10_000,
        });
        await page.screenshot({
            path: test.info().outputPath('serie-revenue.png'),
        });
    });
});
