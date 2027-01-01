import type { Locator, Page, Response } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { importFini } from './telephone-import.fixture';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * Les maquettes du téléphone, 1re pièce (M0, 3R-TEL-BARRE-BAS) : sur un
 * téléphone tenu debout, la barre en bas, au pouce — Accueil, Direct, Films,
 * Séries —, ces 4 onglets partis de la barre du haut ; sur le PC, rien ne
 * change (Hugo, 1 déc. 2026, #1622 : « j'ai pas un onglet film ou série sur
 * mon téléphone […] tu le règles là quand on va importer les maquettes du
 * téléphone » ; 7 déc. 2026 à 17:05 et 17:47).
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium --grep @telephone`.
 */

const LANGUE = 'iptvnator:preferred-language';
const COMPTE = { username: 'marketing', password: 'marketing' };
const EN_BAS = ['Accueil', 'Direct', 'Films', 'Séries'];
const CLES_DU_BAS = ['home', 'live', 'movies', 'series'];
const CLES_RANGEES = ['favorites', 'history', 'accounts'];
const TELEPHONE = { width: 390, height: 844 };

async function boite(locator: Locator) {
    const b = await locator.boundingBox();
    if (!b) throw new Error('élément sans boîte');
    return b;
}

const barreDuBas = (page: Page) => page.locator('nav.bottom-bar');
const ongletsDuBas = (page: Page) => page.locator('a.bottom-tab');
const ongletsDuHaut = (page: Page) => page.locator('.app-rail .bar-tab');

/** Ce qu'un rechargement a reçu : l'adresse, le statut, le type, le début. */
async function recu(page: Page, reponse: Response | null): Promise<string> {
    if (!reponse) return `${page.url()} : aucune réponse`;
    const corps = await reponse.text().catch(() => '(illisible)');
    const debut = corps.replace(/\s+/g, ' ').trim().slice(0, 120);
    const type = reponse.headers()['content-type'] ?? '?';
    return `${page.url()} : ${reponse.status()} ${type} « ${debut} »`;
}

/**
 * Recharge l'app après la langue posée. Notre index.html porte `lang="fr"`
 * en dur : une page sans `lang` n'est pas Aurora. En e2e statique
 * (web:serve-static), l'adresse profonde du compte passe par le proxy de
 * http-server vers lui-même (le repli SPA de @nx/web) ; sous la charge, une
 * fois, la page reçue est restée sans `lang` 5 s (#830 2a, 16 déc. 2026,
 * 3R-E2E-TELEPHONE-BARRE-730-LANG-APRES-RELOAD-INSTABLE-F2). Le rechargement
 * dit alors ce qu'il a reçu — sur la sortie et dans le rapport — et se refait
 * une fois ; un 2e raté tombe en disant les deux.
 */
async function rechargerAurora(page: Page): Promise<void> {
    const premiere = await page.reload();
    if ((await page.locator('html').getAttribute('lang')) !== null) return;
    const avant = await recu(page, premiere);
    console.warn(`RECHARGEMENT REPRIS (3R-E2E-TELEPHONE-BARRE-730) : ${avant}`);
    test.info().annotations.push({
        type: 'rechargement-repris',
        description: avant,
    });
    const seconde = await page.reload();
    if ((await page.locator('html').getAttribute('lang')) !== null) return;
    throw new Error(
        `Le rechargement ne rend pas Aurora, deux fois — 1re : ${avant} ; 2e : ${await recu(page, seconde)}`
    );
}

/**
 * Le compte ajouté, l'app en français. `avantDeRecharger` : ce qui ne doit
 * toucher que le rechargement, pas l'ouverture du compte (elle aussi charge un
 * document à l'adresse du compte).
 */
async function preparer(
    page: Page,
    avantDeRecharger?: () => Promise<unknown>
): Promise<void> {
    await addXtreamPortal(page, COMPTE);
    await avantDeRecharger?.();
    await page.evaluate((cle) => localStorage.setItem(cle, 'fr'), LANGUE);
    await rechargerAurora(page);
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
}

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

test.describe('@telephone le téléphone tenu debout', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({ viewport: TELEPHONE, hasTouch: true, isMobile: true });

    test('la barre du bas et ses écrans, tourné, l’étoile, « ‹ » et le nom, puis la loupe', async ({
        page,
    }) => {
        test.setTimeout(120_000);
        await preparer(page);

        await test.step('la barre du bas : Accueil, Direct, Films, Séries, au pouce, et chacun ouvre son écran', async () => {
            expect(
                await page.evaluate(
                    () =>
                        matchMedia('(hover: none) and (pointer: coarse)')
                            .matches
                )
            ).toBe(true);

            // En bas, dans l'ordre de la maquette, collée au bord, sur toute la
            // largeur ; la page s'arrête au-dessus d'elle.
            await expect(ongletsDuBas(page)).toHaveText(EN_BAS);
            const barre = await boite(barreDuBas(page));
            const largeur = await page.evaluate(() => innerWidth);
            const hauteur = await page.evaluate(() => innerHeight);
            expect(barre.x).toBe(0);
            expect(Math.round(barre.width)).toBe(largeur);
            expect(Math.round(barre.y + barre.height)).toBe(hauteur);
            expect(barre.height).toBeGreaterThanOrEqual(74);
            const page_ = await boite(page.locator('.workspace-body'));
            expect(page_.y + page_.height).toBeLessThanOrEqual(barre.y + 1);
            for (const onglet of await ongletsDuBas(page).all()) {
                await expect(onglet.locator('svg')).toHaveCount(1);
                await expect(onglet).toBeInViewport({ ratio: 1 });
            }

            // En haut : « Aurora », l'étoile et la roue ; plus aucun onglet écrit
            // (ni sous « Plus ») : les 4 du bas, Favoris et Historique (derrière
            // l'étoile), Comptes (dans les Réglages) — M1.
            await expect(page.getByTestId('bar-brand')).toBeVisible();
            for (const cle of [...CLES_DU_BAS, ...CLES_RANGEES]) {
                await expect(page.getByTestId(`bar-tab-${cle}`)).toHaveCount(0);
                await expect(
                    page.getByTestId(`rail-more-tab-${cle}`)
                ).toHaveCount(0);
            }
            await expect(ongletsDuHaut(page)).toHaveCount(0);
            await expect(page.getByTestId('bar-favorites')).toBeInViewport({
                ratio: 1,
            });
            await expect(page.getByTestId('bar-settings')).toBeInViewport({
                ratio: 1,
            });

            // Chaque onglet ouvre son écran et s'allume, seul.
            const etapes: Array<[string, string, RegExp]> = [
                ['live', 'Direct', /\/live/],
                ['series', 'Séries', /\/series/],
                ['movies', 'Films', /\/vod/],
                ['home', 'Accueil', /\/workspace\/dashboard/],
            ];
            for (const [cle, nom, adresse] of etapes) {
                await page.getByTestId(`bottom-tab-${cle}`).tap();
                await expect(page).toHaveURL(adresse);
                const actif = page.locator('a.bottom-tab[aria-current="page"]');
                await expect(actif).toHaveCount(1);
                await expect(actif).toHaveText(nom);
                await expect(
                    page.locator('a.bottom-tab.is-active')
                ).toHaveCount(1);
            }
        });

        // 3R-TEL-VERTICAL-F5 (C411 B) : couché, plus de barre du PC au
        // téléphone — l'app lui demande de se redresser ; redressé, sa barre.
        await test.step('tourné, « Tourne ton téléphone » ; redressé, la barre du bas revient', async () => {
            await expect(ongletsDuBas(page)).toHaveCount(4);
            const voile = page.locator('app-phone-turn-back');
            await expect(voile).toBeHidden();
            await page.setViewportSize({ width: 844, height: 390 });
            await expect(voile).toBeVisible();
            await page.setViewportSize(TELEPHONE);
            await expect(voile).toBeHidden();
            await expect(ongletsDuBas(page)).toHaveText(EN_BAS);
            await expect(page.getByTestId('bar-favorites')).toHaveCount(1);
        });

        await test.step('l’étoile ouvre Favoris et Historique ; Comptes s’ouvre depuis les Réglages', async () => {
            const etoile = page.getByTestId('bar-favorites');
            const titre = page.getByTestId('workspace-header-title');
            await etoile.tap();
            await expect(page).toHaveURL(/\/workspace\/global-favorites/);
            // La barre dit « ‹ Favoris » seule (favoris.html) : l'étoile part.
            await expect(titre).toHaveText('Favoris');
            await expect(etoile).toHaveCount(0);

            // Les segments « Favoris | Historique », en haut de la page, sur la
            // largeur ; la page s'arrête au-dessus de la barre du bas.
            const segments = page.locator('nav.collection-switch a');
            await expect(segments).toHaveText(['Favoris', 'Historique']);
            await expect(segments.nth(0)).toHaveAttribute(
                'aria-current',
                'page'
            );
            const nav = await boite(page.locator('nav.collection-switch'));
            const largeur = await page.evaluate(() => innerWidth);
            expect(nav.width).toBeGreaterThan(largeur * 0.8);
            for (const segment of await segments.all()) {
                await expect(segment).toBeInViewport({ ratio: 1 });
            }
            await segments.nth(1).tap();
            await expect(page).toHaveURL(/\/workspace\/global-recent/);
            await expect(segments.nth(1)).toHaveAttribute(
                'aria-current',
                'page'
            );
            await expect(segments.nth(0)).not.toHaveAttribute(
                'aria-current',
                /.*/
            );
            await expect(titre).toHaveText('Historique');
            await expect(etoile).toHaveCount(0);
            const corps = await boite(page.locator('.workspace-body'));
            const barre = await boite(barreDuBas(page));
            expect(corps.y + corps.height).toBeLessThanOrEqual(barre.y + 1);

            // Ailleurs, l'étoile s'éteint.
            await page.getByTestId('bottom-tab-movies').tap();
            await expect(page).toHaveURL(/\/vod/);
            await expect(etoile).not.toHaveAttribute('aria-current', /.*/);

            // Comptes, rangé dans les Réglages.
            await page.getByTestId('bar-settings').tap();
            const comptes = page.getByTestId('settings-overview-accounts');
            await expect(comptes).toBeVisible();
            await expect(comptes).toContainText('Comptes');
            await comptes.tap();
            await expect(page).toHaveURL(/\/workspace\/sources/);
        });

        // Les maquettes du téléphone, l'en-tête, 2e pas (T-ENTETE-2 ; Hugo, 7 déc.
        // 2026 à 19:53, #2170 ; 21:10, #2184) : hors de la barre du bas, l'écran
        // est nommé dans la barre, après « ‹ », et rien d'autre — ni « Aurora »,
        // ni loupe, ni étoile, ni roue (favoris.html, historique.html,
        // reglages.html, comptes.html). « ‹ » revient d'où l'on vient ; ouvert
        // en premier, il mène à l'Accueil (aux Réglages depuis Comptes).
        await test.step('un écran hors de la barre du bas : « ‹ » et son nom seuls, et « ‹ » le quitte', async () => {
            const titre = page.getByTestId('workspace-header-title');
            const retour = page.getByTestId('workspace-header-back');
            const sansRien = async () => {
                await expect(page.getByTestId('bar-brand')).toBeHidden();
                await expect(
                    page.locator('.app-rail .search-loupe')
                ).toHaveCount(0);
                await expect(page.getByTestId('bar-favorites')).toHaveCount(0);
                await expect(page.getByTestId('bar-settings')).toHaveCount(0);
                await expect(page.getByTestId('rail-more')).toBeHidden();
            };
            const tiroir = page.getByTestId('context-drawer-toggle');

            // Sur la barre du bas, aucun nom.
            await page.getByTestId('bottom-tab-movies').tap();
            await expect(page).toHaveURL(/\/vod/);
            await expect(titre).toHaveCount(0);

            // Favoris, depuis Films : « ‹ Favoris », sur la ligne de 56 px, le nom
            // à droite de « ‹ », en 18 px gras ; la page ne le redit pas.
            await page.getByTestId('bar-favorites').tap();
            await expect(page).toHaveURL(/\/workspace\/global-favorites/);
            await expect(titre).toHaveText('Favoris');
            await sansRien();
            const barre = await boite(page.locator('.app-rail'));
            expect(Math.round(barre.height)).toBe(56);
            const r = await boite(retour);
            const t = await boite(titre);
            expect(Math.round(r.x)).toBe(16);
            expect(t.x).toBeGreaterThan(r.x + r.width);
            expect(t.y).toBeGreaterThanOrEqual(barre.y);
            expect(t.y + t.height).toBeLessThanOrEqual(barre.y + barre.height);
            expect(
                await titre.evaluate((h) => {
                    const s = getComputedStyle(h);
                    return [s.fontSize, s.fontWeight];
                })
            ).toEqual(['18px', '700']);
            await expect(page.locator('.collection-title')).toBeHidden();
            // Favoris n'a pas de tiroir (ni Historique, ni les Réglages).
            await expect(tiroir).toHaveCount(0);

            // Historique par son segment, puis « ‹ » : retour à Films, pas à
            // Favoris (le segment remplace l'adresse).
            await page.getByTestId('collection-switch-recent').tap();
            await expect(page).toHaveURL(/\/workspace\/global-recent/);
            await expect(titre).toHaveText('Historique');
            await retour.tap();
            await expect(page).toHaveURL(/\/vod/);
            await expect(titre).toHaveCount(0);
            await expect(page.getByTestId('bar-favorites')).toBeVisible();

            // Réglages : « ‹ Réglages », le grand titre de la page caché, son
            // résumé à gauche ; « Comptes » : « ‹ Comptes », dont « ‹ » ramène aux
            // Réglages ; une section garde sa propre tête.
            await page.getByTestId('bar-settings').tap();
            await expect(page).toHaveURL(/\/workspace\/settings\/overview$/);
            await expect(titre).toHaveText('Réglages');
            await sansRien();
            await expect(tiroir).toHaveCount(0);
            await expect(page.locator('h1.settings-title')).toBeHidden();
            const resume = await boite(
                page.locator('.settings-overview__summary')
            );
            expect(resume.x).toBeLessThan(40);
            await page.getByTestId('settings-overview-accounts').tap();
            await expect(page).toHaveURL(/\/workspace\/sources/);
            await expect(titre).toHaveText('Comptes');
            await sansRien();
            // Un seul compte : pas de tiroir, la page porte son bouton d'ajout
            // (deux comptes : l'essai suivant).
            await expect(tiroir).toHaveCount(0);
            await expect(
                page.getByRole('button', { name: 'Ajouter un second compte' })
            ).toBeVisible();
            await retour.tap();
            await expect(page).toHaveURL(/\/workspace\/settings\/overview$/);
            await page.getByTestId('settings-section-appearance').tap();
            await expect(page).toHaveURL(/\/workspace\/settings\/appearance$/);
            await expect(titre).toHaveCount(0);
            // « ‹ » d'une section ramène au résumé, celui du résumé quitte les
            // Réglages vers l'écran d'avant (Films) : le retour des Réglages.
            await retour.tap();
            await expect(page).toHaveURL(/\/workspace\/settings\/overview$/);
            await expect(titre).toHaveText('Réglages');
            await retour.tap();
            await expect(page).toHaveURL(/\/vod/);
            await expect(titre).toHaveCount(0);

            // Ouvert en premier (un lien, un rechargement) : « ‹ » mène à
            // l'Accueil, et l'historique ne garde pas l'écran quitté.
            await page.goto('/workspace/global-favorites');
            await expect(titre).toHaveText('Favoris');
            await retour.tap();
            await expect(page).toHaveURL(/\/workspace\/dashboard/);
            await expect(titre).toHaveCount(0);
        });

        // Les maquettes du téléphone, l'en-tête (Hugo, 7 déc. 2026 à 19:53,
        // #2170 : « fait les autres ecrans de telephone ») : une ligne de 56 px,
        // « Aurora » à gauche, puis des ronds de 40 px ; la loupe à droite, qui
        // ouvre la page de recherche (3R-TEL-LOUPE-DROITE, 8 déc. 2026) ; sur
        // une fiche, le retour tout à gauche.
        await test.step('l’en-tête : une ligne, la loupe à droite ouvre la recherche, et sur une fiche le retour à gauche', async () => {
            await page.getByTestId('bottom-tab-movies').tap();
            await expect(page).toHaveURL(/\/vod/);
            // L'import du compte fini (Direct, Films, puis Séries) : son écran
            // de chargement, ouvert par-dessus Films déjà affiché pendant que les
            // Séries arrivaient, prenait le toucher de la loupe et le focus
            // (3 fois sur 8, diagnostics du 7 déc. 2026 à 22:36 et 22:40).
            await expect(
                page
                    .locator('app-grid-list .grid-list__grid > mat-card')
                    .first()
            ).toBeVisible({ timeout: 20_000 });
            await importFini(page);
            const largeur = await page.evaluate(() => innerWidth);

            // Une ligne de 56 px ; « ⋯ » absent (rien dedans sur un compte
            // Xtream), « Aurora » à 16 px du bord, la roue à 16 px de l'autre.
            const barre = await boite(page.locator('.app-rail'));
            expect(Math.round(barre.height)).toBe(56);
            await expect(page.getByTestId('rail-more')).toBeHidden();
            const marque = await boite(page.getByTestId('bar-brand'));
            expect(Math.round(marque.x)).toBe(16);
            const roue = await boite(page.getByTestId('bar-settings'));
            expect(Math.round(roue.x + roue.width)).toBe(largeur - 16);
            const loupe = page.locator('.app-rail .search-loupe');
            await expect(loupe).toBeVisible();
            const rond = await boite(loupe);
            expect(Math.round(rond.width)).toBe(40);
            expect(Math.round(rond.height)).toBe(40);
            expect(rond.y).toBeGreaterThanOrEqual(barre.y);
            expect(rond.y + rond.height).toBeLessThanOrEqual(
                barre.y + barre.height
            );
            // Dans l'ordre de la maquette : la loupe, l'étoile, la roue — toutes
            // à droite (le champ replié grandissait sur la barre et posait la
            // loupe juste après « Aurora », 3R-TEL-LOUPE-DROITE).
            const etoile = await boite(page.getByTestId('bar-favorites'));
            expect(rond.x).toBeGreaterThan(largeur / 2);
            expect(rond.x).toBeLessThan(etoile.x);
            expect(etoile.x).toBeLessThan(roue.x);

            // La loupe touchée ouvre la page de recherche du compte (ce
            // qu'ouvrait Entrée) : sa barre, « ‹ » puis le champ ouvert jusqu'au
            // bord ; « ‹ » ramène à Films.
            await page.touchscreen.tap(
                rond.x + rond.width / 2,
                rond.y + rond.height / 2
            );
            await expect(page).toHaveURL(/\/xtreams\/[^/]+\/search/);
            const champ = page.locator('#workspace-shell-search-input');
            await expect(champ).toBeVisible();
            const ouvert = await boite(
                page.locator('app-workspace-shell-header .search-box')
            );
            expect(Math.round(ouvert.x + ouvert.width)).toBe(largeur - 16);
            expect(ouvert.y).toBeGreaterThanOrEqual(barre.y);
            expect(ouvert.y + ouvert.height).toBeLessThanOrEqual(
                barre.y + barre.height
            );
            await page.getByTestId('workspace-header-back').tap();
            await expect(page).toHaveURL(/\/vod/);
            await expect(loupe).toBeVisible();

            // Sur une fiche : le retour, rond, tout à gauche ; ni « Aurora » ni
            // l'étoile (la maquette : ‹, puis les ronds).
            await page.locator('app-grid-list mat-card').first().tap();
            await page.waitForURL(/\/vod\/[^/]+\/[^/]+/);
            const retour = page.getByTestId('workspace-header-back');
            await expect(retour).toBeVisible();
            const r = await boite(retour);
            expect(Math.round(r.x)).toBe(16);
            expect(Math.round(r.width)).toBe(40);
            expect(Math.round(r.height)).toBe(40);
            await expect(page.getByTestId('bar-brand')).toBeHidden();
            await expect(page.getByTestId('bar-favorites')).toHaveCount(0);
            expect(
                Math.round((await boite(page.locator('.app-rail'))).height)
            ).toBe(56);

            // Le retour ramène à Films, où « Aurora » et l'étoile reviennent.
            await retour.tap();
            await expect(page.getByTestId('bar-brand')).toBeVisible();
            await expect(page.getByTestId('bar-favorites')).toBeVisible();
        });

        // 3R-TEL-LOUPE-DROITE (la 5, 8 déc. 2026, sur les maquettes du
        // téléphone : accueil.html:23-27, recherche.html:75-80) : sur l'Accueil,
        // la loupe à droite, juste avant l'étoile et la roue, au même rond ; un
        // toucher ouvre la page de recherche — sa barre : « ‹ » puis le champ,
        // ouvert (la page n'a pas de champ à elle), rien dedans : l'éclair de la
        // palette est parti avec elle (3R-PALETTE-CTRL-K-SUPPRIMER-F1), comme la
        // maquette (`maquettes-appareils/maquettes/recherche.html:80-83`) ; la
        // page se nomme dessous — et « ‹ » ramène à l'Accueil. Deux touchers : une seule
        // page de recherche dans l'historique.
        await test.step('la loupe, à droite avant l’étoile et la roue, ouvre la page de recherche ; « ‹ » ramène à l’Accueil', async () => {
            await page.getByTestId('bottom-tab-home').tap();
            await expect(page).toHaveURL(/\/workspace\/dashboard/);
            await importFini(page);

            // Les expect d'acceptation de la 5. Le nom de la roue est « Ouvrir
            // les réglages » (fr.json, WORKSPACE.SHELL.OPEN_SETTINGS, comme la
            // maquette) ; « exact » : aucun autre bouton ni titre ne s'y mêle.
            const loupe = page.getByRole('button', {
                name: 'Rechercher',
                exact: true,
            });
            await expect(loupe).toBeVisible();
            const boiteLoupe = await loupe.boundingBox();
            const reglages = page.getByRole('link', {
                name: 'Ouvrir les réglages',
                exact: true,
            });
            const boiteReglages = await reglages.boundingBox();
            expect(boiteLoupe).not.toBeNull();
            expect(boiteReglages).not.toBeNull();
            if (!boiteLoupe || !boiteReglages) return;
            expect(boiteLoupe.x).toBeGreaterThan(390 / 2); // à droite
            expect(boiteLoupe.x).toBeLessThan(boiteReglages.x); // avant ⚙
            expect(
                Math.abs(boiteLoupe.y - boiteReglages.y)
            ).toBeLessThanOrEqual(2); // même ligne

            // Le même rond que l'étoile et la roue, au même écart : juste avant
            // l'étoile, la roue au bord (16 px).
            const etoile = await boite(page.getByTestId('bar-favorites'));
            expect(Math.round(boiteLoupe.width)).toBe(Math.round(etoile.width));
            expect(Math.round(boiteLoupe.height)).toBe(
                Math.round(etoile.height)
            );
            expect(Math.round(boiteLoupe.width)).toBe(40);
            expect(
                Math.round(etoile.x - (boiteLoupe.x + boiteLoupe.width))
            ).toBe(Math.round(boiteReglages.x - (etoile.x + etoile.width)));
            expect(Math.round(boiteReglages.x + boiteReglages.width)).toBe(
                390 - 16
            );

            // Deux touchers coup sur coup : la page s'ouvre une fois.
            await loupe.tap();
            await page.touchscreen.tap(
                boiteLoupe.x + boiteLoupe.width / 2,
                boiteLoupe.y + boiteLoupe.height / 2
            );
            await expect(page).toHaveURL(/search/);
            // Le titre de la page (son h2), seul « Rechercher » de l'écran.
            await expect(
                page.getByRole('heading', { name: 'Rechercher', exact: true })
            ).toBeVisible();

            // Sa barre : « ‹ » à gauche, puis le champ ouvert jusqu'au bord, sans
            // l'éclair (parti avec la palette) ; ni loupe, ni « Aurora », ni
            // étoile, ni roue. Sa capture, pour la case de TESTS.md.
            await page.locator('.app-rail').screenshot({
                path: test.info().outputPath('telephone-recherche-barre.png'),
            });
            const barre = await boite(page.locator('.app-rail'));
            expect(Math.round(barre.height)).toBe(56);
            const retour = page.getByTestId('workspace-header-back');
            await expect(retour).toBeVisible();
            const r = await boite(retour);
            expect(Math.round(r.x)).toBe(16);
            await expect(
                page.locator('#workspace-shell-search-input')
            ).toBeVisible();
            const champ = await boite(
                page.locator('app-workspace-shell-header .search-box')
            );
            expect(champ.x).toBeGreaterThanOrEqual(r.x + r.width);
            expect(Math.round(champ.x + champ.width)).toBe(390 - 16);
            expect(champ.y).toBeGreaterThanOrEqual(barre.y);
            expect(champ.y + champ.height).toBeLessThanOrEqual(
                barre.y + barre.height
            );
            await expect(
                page.locator('app-workspace-shell-header .search-box button')
            ).toHaveCount(0);
            await expect(page.locator('.command-trigger')).toHaveCount(0);
            await expect(page.locator('.app-rail .search-loupe')).toBeHidden();
            await expect(page.getByTestId('bar-brand')).toBeHidden();
            await expect(page.getByTestId('bar-favorites')).toHaveCount(0);
            await expect(page.getByTestId('bar-settings')).toHaveCount(0);

            // « ‹ » : l'Accueil d'un coup (une seule page de recherche empilée).
            await retour.tap();
            await expect(page).toHaveURL(/\/workspace\/dashboard/);
            await expect(loupe).toBeVisible();

            // Sur un téléphone lent, le champ se dessine avant sa page : un mot
            // collé dès qu'il est là, elle le prend en arrivant
            // (5-TEL-OUVRIR-RECHERCHE-LENT-F5).
            const pageAbsente = await page.evaluate(async () => {
                localStorage.setItem('phone-search:page-ms', '100');
                document
                    .querySelector<HTMLElement>('.app-rail .search-loupe')
                    ?.click();
                for (let image = 0; image < 600; image++) {
                    const champ = document.querySelector<HTMLInputElement>(
                        '#workspace-shell-search-input'
                    );
                    if (champ) {
                        champ.value = 'mock';
                        champ.dispatchEvent(
                            new Event('input', { bubbles: true })
                        );
                        return !document.querySelector('app-search-results');
                    }
                    await new Promise((dessinee) =>
                        requestAnimationFrame(dessinee)
                    );
                }
                return null;
            });
            expect(pageAbsente).toBe(true);
            await expect(page).toHaveURL(/\/search\?(.*&)?q=mock/);
            await expect(
                page.locator('#workspace-shell-search-input')
            ).toHaveValue('mock');
            await retour.tap();
            await expect(page).toHaveURL(/\/workspace\/dashboard/);
            await expect(loupe).toBeVisible();
        });
    });

    test('les Réglages : leurs lignes, une section, l’utile seul, puis Comptes à deux comptes', async ({
        page,
    }) => {
        test.setTimeout(120_000);
        await preparer(page);

        // Les Réglages du téléphone, comme sa maquette (T-REGLAGES ; Hugo, 7 déc.
        // 2026 à 21:10, #2184 : « termine aussi toute la maquette du
        // téléphone ») : des lignes groupées sous leur titre, « Comptes » en
        // dernier dans « Bibliothèque » ; la grille du PC n'y est plus.
        await test.step('les Réglages : des lignes groupées, « Comptes » au bout de « Bibliothèque », une ligne ouvre sa section', async () => {
            const avant = page.url();
            await page.getByTestId('bar-settings').tap();
            await expect(page).toHaveURL(/\/workspace\/settings\/overview$/);
            await expect(page.locator('.settings-overview__grid')).toHaveCount(
                0
            );

            // Les groupes, dans l'ordre de la maquette (reglages.html:72-107) :
            // « Connexion au PC » est sous « Appareils » (T-REGLAGES-APPAREILS ;
            // la télécommande a quitté l'app : 3R-TELECOMMANDE-SUPPRIMER-F5), et « Données »,
            // sans ligne au téléphone, n'est plus dessiné.
            await expect(
                page.locator('.settings-overview__group-title')
            ).toHaveText(['Application', 'Appareils', 'Bibliothèque']);
            const appareils = page.locator('.settings-overview__list').nth(1);
            await expect(
                appareils.locator('.settings-overview__row')
            ).toHaveCount(1);
            await expect(
                appareils.getByTestId('settings-section-server')
            ).toContainText('Connexion au PC');
            // Dessinée comme la maquette : un PC et un téléphone.
            await expect(
                appareils.locator('mat-icon[data-mat-icon-name="devices"] svg')
            ).toHaveCount(1);

            // « Comptes » est la dernière ligne de la boîte de « Bibliothèque ».
            const bibliotheque = page
                .locator('.settings-overview__list')
                .nth(2);
            const comptes = bibliotheque
                .locator('.settings-overview__row')
                .last();
            await expect(comptes).toHaveAttribute(
                'data-test-id',
                'settings-overview-accounts'
            );
            // Sa ligne dit les comptes (reglages.html:104, T-REGLAGES-SOUS-LIGNES) :
            // ici le téléphone garde sa bibliothèque (aucun serveur choisi), donc
            // « 1 compte », sans « celui de ton PC », et « Connexion au PC » ne
            // dit ni « relié » ni « pas relié ».
            await expect(
                comptes.getByTestId('settings-overview-accounts-count')
            ).toHaveText('1 compte');
            await expect(
                appareils.getByTestId('settings-overview-pc-link')
            ).toHaveCount(0);

            // Chaque ligne : 54 px au moins, sur toute la largeur de sa boîte,
            // l'icône, le nom et le chevron ; rien ne dépasse de l'écran.
            const lignes = page.locator('.settings-overview__row');
            const n = await lignes.count();
            expect(n).toBeGreaterThanOrEqual(5);
            const boiteApp = await boite(
                page.locator('.settings-overview__list').first()
            );
            const premiere = await boite(lignes.first());
            expect(premiere.height).toBeGreaterThanOrEqual(54);
            expect(
                Math.abs(premiere.width - boiteApp.width)
            ).toBeLessThanOrEqual(2);
            await expect(
                lignes.first().locator('.settings-overview__row-chevron')
            ).toBeVisible();
            expect(
                await page.evaluate(() => document.documentElement.scrollWidth)
            ).toBeLessThanOrEqual(TELEPHONE.width);

            // Toucher « Apparence » ouvre sa section ; le retour du téléphone
            // rend les lignes, puis un autre quitte les Réglages, « ‹ » touché
            // entre-temps ou non (Hugo, 29 déc. 2026, #3217 : « il met direct
            // a l'accueil alors que je veux quil me met sur regalge »).
            const apparence = page.getByTestId('settings-section-appearance');
            for (const retour of [
                () => page.goBack(),
                () => page.getByTestId('workspace-header-back').tap(),
            ]) {
                await apparence.tap();
                await expect(page).toHaveURL(/\/settings\/appearance$/);
                await retour();
                await expect(page).toHaveURL(/\/settings\/overview$/);
            }
            await page.goBack();
            await expect(page).toHaveURL(avant);
            await page.getByTestId('bar-settings').tap();
            await apparence.tap();
            await expect(page).toHaveURL(/\/workspace\/settings\/appearance$/);
        });

        // Les Réglages ne gardent au téléphone que ce qui y sert (C395 c ; Hugo,
        // 7 déc. 2026 à 21:36, #2188 : « les trucs utiles pour letel pour les
        // reglages ») : ni « Sauvegarde et données » (l'export, l'import et
        // « Supprimer tous les comptes » sont ceux du PC), ni « Nouveautés » (une
        // option de l'app du PC) ; « Serveur » s'y appelle « Connexion au PC ».
        await test.step('les Réglages ne gardent que l’utile : ni Sauvegarde ni Nouveautés, « Connexion au PC »', async () => {
            await page.getByTestId('workspace-header-back').tap();
            await expect(page).toHaveURL(/\/workspace\/settings\/overview$/);
            await expect(
                page.locator('.settings-overview__row')
            ).not.toHaveCount(0);
            await expect(
                page.getByTestId('settings-section-backup')
            ).toHaveCount(0);
            const serveur = page.getByTestId('settings-section-server');
            await expect(
                serveur.locator('.settings-overview__row-name')
            ).toHaveText('Connexion au PC');
            expect(
                await page.evaluate(() => document.documentElement.scrollWidth)
            ).toBeLessThanOrEqual(TELEPHONE.width);

            // La recherche des réglages ne propose rien de ce qui est caché.
            const recherche = page.getByTestId('settings-page-search');
            const caches = page.locator(
                [
                    'remove-all-playlists',
                    'import-export-data',
                    'xtream-update-period',
                ]
                    .map(
                        (id) => `[data-test-id="settings-search-result-${id}"]`
                    )
                    .join(', ')
            );
            // Les mêmes mots trouvent la Sauvegarde sur le PC (l'essai du PC,
            // plus bas) : leur absence ici vient du téléphone, pas des mots.
            for (const mot of [
                'export',
                'remove',
                'sauvegarde',
                'nouveautés',
            ]) {
                await recherche.fill(mot);
                // « Aucun résultat » est dans ce bloc : il est là dans les deux cas.
                await expect(
                    page.getByTestId('settings-search-results')
                ).toBeVisible();
                await expect(caches).toHaveCount(0);
            }
            await recherche.fill('serveur');
            await expect(
                page.getByTestId('settings-search-result-source-server')
            ).toContainText('Connexion au PC');
            // Les résultats sont les lignes de la maquette du téléphone, comme son
            // sommaire (3R-ECRAN-REGLAGES-RECHERCHE-RESULTATS-F1) : le nom de la
            // section, petit et gris, puis une boîte de lignes de 54 px au moins,
            // chacune sur toute la largeur de sa boîte.
            const groupe = page.getByTestId('settings-search-group-server');
            await expect(groupe.locator('h3')).toHaveText('Connexion au PC');
            await expect(groupe.locator('h3')).toHaveCSS('font-size', '14px');
            const liste = groupe.locator('.settings-search-results__cards');
            await expect(liste).toHaveCSS('border-top-left-radius', '22px');
            const ligne = await boite(
                groupe.locator('.settings-search-result').first()
            );
            expect(ligne.height).toBeGreaterThanOrEqual(54);
            expect(
                Math.abs(ligne.width - (await boite(liste)).width)
            ).toBeLessThanOrEqual(2);
            await page.screenshot({
                animations: 'disabled',
                path: test.info().outputPath('recherche-telephone.png'),
            });
            await recherche.fill('');

            // La section : sa tête dit « Connexion au PC », une seule fois, sans
            // pastilles (la maquette du téléphone, 3R-TEL-REGLAGES-F5).
            await serveur.tap();
            await expect(page).toHaveURL(/\/workspace\/settings\/server$/);
            await expect(page.getByTestId('settings-page-header')).toHaveText(
                'Connexion au PC'
            );
            await expect(
                page.locator('h1').filter({ hasText: 'Connexion au PC' })
            ).toHaveCount(1);
            await expect(page.locator('.settings-pills')).toHaveCount(0);
            await expect(
                page.getByTestId('settings-section-backup')
            ).toHaveCount(0);

            // « Général » sans « Nouveautés » ; l'adresse de la Sauvegarde tapée
            // à la main retombe sur « Général ».
            await page.goto('/workspace/settings/general');
            await expect(
                page.locator('[data-setting-id]').first()
            ).toBeVisible();
            await expect(
                page.locator('[data-setting-id="xtream-update-period"]')
            ).toHaveCount(0);
            await page.goto('/workspace/settings/backup');
            await expect(page).toHaveURL(/\/workspace\/settings\/general$/);
        });

        // Comptes à deux comptes, ouvert en premier (comptes.html) : « ‹ Comptes »
        // seuls, comme la maquette — un compte Xtream replie le tiroir des
        // sources (`account-poster.ts`, `showsAccountPoster`), la page porte
        // « Ajouter un compte » — et « ‹ » mène aux Réglages.
        await test.step('Comptes à deux comptes, ouvert en premier : « ‹ Comptes », l’ajout dans la page, « ‹ » vers les Réglages', async () => {
            // L'aide qui ajoute un compte lit des libellés anglais.
            await page.evaluate(
                (cle) => localStorage.setItem(cle, 'en'),
                LANGUE
            );
            await page.goto('/');
            await addXtreamPortal(page, { ...COMPTE, name: 'Second compte' });
            await importFini(page);
            await page.evaluate(
                (cle) => localStorage.setItem(cle, 'fr'),
                LANGUE
            );
            await page.goto('/workspace/sources');
            await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);

            const titre = page.getByTestId('workspace-header-title');
            const retour = page.getByTestId('workspace-header-back');
            const tiroir = page.getByTestId('context-drawer-toggle');
            await expect(titre).toHaveText('Comptes');
            await expect(retour).toBeVisible();
            const r = await boite(retour);
            const nom = await boite(titre);
            expect(Math.round(r.x)).toBe(16);
            expect(nom.x).toBeGreaterThanOrEqual(r.x + r.width);
            await expect(tiroir).toHaveCount(0);
            await expect(
                page.getByRole('region', { name: 'Second compte' })
            ).toBeVisible();
            await expect(
                page.getByRole('button', { name: 'Ajouter un compte' })
            ).toBeVisible();

            await retour.tap();
            await expect(page).toHaveURL(/\/workspace\/settings/);
            await expect(titre).toHaveText('Réglages');
        });
    });
});

test.describe('@telephone le PC, même dans une fenêtre étroite', () => {
    test.use({ viewport: TELEPHONE, hasTouch: false, isMobile: false });

    test('un rechargement raté se refait, les onglets restent en haut, le champ de recherche et les Réglages du PC', async ({
        page,
    }) => {
        test.setTimeout(120_000);

        // 3R-E2E-TELEPHONE-BARRE-730 : la page rechargée n'est pas Aurora (le
        // proxy de http-server raté sous la charge, simulé ici une fois). Son
        // jeu de caractères dit, comme http-server le dit : sans lui, Chromium lit
        // ce texte en Windows-1252 et rend « ratÃ© » (le passage du bloc des 24,
        // 17 déc. 2026, 2 fois sur 2).
        await test.step('un rechargement qui ne rend pas Aurora se refait une fois, et dit ce qu’il a reçu', async () => {
            let ratees = 0;
            await preparer(page, () =>
                page.route('**/xtreams/**', async (route) => {
                    if (
                        route.request().resourceType() === 'document' &&
                        ratees === 0
                    ) {
                        ratees++;
                        await route.fulfill({
                            status: 200,
                            contentType: 'text/plain; charset=utf-8',
                            body: 'proxy raté (simulé)',
                        });
                        return;
                    }
                    await route.fallback();
                })
            );

            expect(ratees).toBe(1);
            expect(test.info().annotations).toContainEqual({
                type: 'rechargement-repris',
                description: expect.stringContaining(
                    '200 text/plain; charset=utf-8 « proxy raté (simulé) »'
                ),
            });
            await expect(page.getByTestId('bar-tab-home')).toHaveCount(1);
        });

        await test.step('aucune barre en bas ; les onglets restent en haut', async () => {
            await expect(page.getByTestId('bar-tab-home')).toHaveCount(1);
            await expect(page.getByTestId('bar-tab-movies')).toHaveCount(1);
            await expect(barreDuBas(page)).toHaveCount(0);
            await expect(
                page.locator('app-workspace-shell-bottom-bar a')
            ).toHaveCount(0);

            // Ni étoile, ni segments, ni Comptes dans les Réglages : le PC garde
            // ses onglets (à 390 px, Favoris est sous « Plus », comme avant :
            // la fenêtre s'élargit pour le toucher).
            await expect(page.getByTestId('bar-favorites')).toHaveCount(0);
            await page.setViewportSize({ width: 1280, height: 800 });
            await expect(page.getByTestId('bar-favorites')).toHaveCount(0);
            await expect(page.getByTestId('bar-tab-favorites')).toHaveCount(1);
            await expect(page.getByTestId('bar-tab-accounts')).toHaveCount(1);
            await page.getByTestId('bar-tab-favorites').click();
            await expect(page).toHaveURL(/\/workspace\/global-favorites/);
            await expect(page.locator('nav.collection-switch')).toBeHidden();
            // Ni nom dans la barre (T-ENTETE-2) : la page garde son titre.
            await expect(
                page.getByTestId('workspace-header-title')
            ).toHaveCount(0);
            await expect(page.locator('.collection-title')).toBeVisible();
            await page.getByTestId('bar-settings').click();
            await expect(page).toHaveURL(/\/settings/);
            await expect(
                page.getByTestId('settings-overview-accounts')
            ).toBeHidden();
        });

        // Le tri de l'utile du téléphone (C395 c) ne touche pas au PC : la
        // Sauvegarde reste, « Serveur » garde son nom.
        // 3R-TEL-LOUPE-DROITE : le PC ne change pas — le champ de sa barre, replié
        // dans sa loupe, et aucune loupe qui ouvre une page.
        await test.step('le PC garde le champ de recherche de sa barre', async () => {
            await page.setViewportSize({ width: 1280, height: 800 });
            await page.getByTestId('bar-tab-home').click();
            await expect(page).toHaveURL(/\/workspace\/dashboard/);
            await expect(
                page.locator('#workspace-shell-search-input')
            ).toBeVisible();
            await expect(
                page.locator('label.search-field #workspace-shell-search-input')
            ).toHaveCount(1);
            await expect(
                page.getByTestId('workspace-search-loupe')
            ).toHaveCount(0);
        });

        await test.step('les Réglages du PC gardent la Sauvegarde et « Serveur »', async () => {
            await page.setViewportSize({ width: 1280, height: 800 });
            await page.getByTestId('bar-settings').click();
            await expect(page).toHaveURL(/\/workspace\/settings\/overview$/);
            await expect(
                page.getByTestId('settings-section-backup')
            ).toHaveCount(1);
            await expect(
                page.getByTestId('settings-section-server')
            ).toContainText('Serveur');
            await expect(
                page.getByTestId('settings-section-server')
            ).not.toContainText('Connexion au PC');

            // Les mots que l'essai du téléphone cherche trouvent bien la
            // Sauvegarde ici.
            const recherche = page.getByTestId('settings-page-search');
            await recherche.fill('export');
            await expect(
                page.getByTestId('settings-search-result-import-export-data')
            ).toBeVisible();
            await recherche.fill('remove');
            await expect(
                page.getByTestId('settings-search-result-remove-all-playlists')
            ).toBeVisible();
            await recherche.fill('');

            await page.goto('/workspace/settings/backup');
            await expect(page).toHaveURL(/\/workspace\/settings\/backup$/);
        });
    });
});
