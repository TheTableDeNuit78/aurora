import type { Locator, Page } from '@playwright/test';
import { pictureForCase } from './case-picture.helpers';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { settleDialog } from './sources-pwa.helpers';
import { importFini } from './telephone-import.fixture';
import { tropPetits } from './touch-target.fixture';
import { showM3uPlaylists } from './workspace-bar.helpers';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * Comptes au téléphone tenu debout, comme sa maquette
 * (`notes/maquettes-appareils/maquettes/comptes.html` ; Hugo, 7 déc. 2026 à
 * 19:53, #2170 : « fait les autres ecrans de telephone » ; 21:10, #2184 :
 * « termine aussi toute la maquette du téléphone ») — ce que la note du
 * codeur (T-TEL-COMPTES § 9) demande de mesurer : le compte dans une carte à
 * 16 px des bords, ses chiffres deux par ligne puis le Catalogue sur toute la
 * largeur, rien qui déborde, même à 360 px ; tourné, la page du PC revient ;
 * le PC ne change pas.
 *
 * Ici, le téléphone d'essai garde ses comptes dans le navigateur (le faux
 * fournisseur dit `storage: 'none'`, `provider-target-route.ts`) : les quatre
 * boutons restent, sans note ni ligne « Les comptes de ton PC. » ; dans l'app
 * (4.15), « Préparer » recharge le catalogue. Le cas
 * « à travers le PC » (boutons cachés, la note au cadenas) est prouvé par
 * `account-poster-phone.spec.ts` (le faux stockage `server`).
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium --grep @telephone`.
 */

const LANGUE = 'iptvnator:preferred-language';
const COMPTE = { username: 'marketing', password: 'marketing' };
const TELEPHONE = { width: 390, height: 844 };
const AUTRE_COMPTE = 'Compte du salon';

async function boite(locator: Locator) {
    const b = await locator.boundingBox();
    if (!b) throw new Error('élément sans boîte');
    return b;
}

async function style(locator: Locator, nom: string): Promise<string> {
    return locator.evaluate(
        (e, nom) => getComputedStyle(e).getPropertyValue(nom),
        nom
    );
}

async function sansDebordement(page: Page, largeur: number): Promise<void> {
    const large = await page.evaluate(
        () => document.scrollingElement?.scrollWidth ?? 0
    );
    expect(large).toBeLessThanOrEqual(largeur);
}

/** Le numéro du compte dont une page est ouverte. */
function numeroDuCompte(page: Page): string {
    const numero = /\/xtreams\/([^/]+)/.exec(new URL(page.url()).pathname)?.[1];
    if (!numero) throw new Error('aucun compte dans cette adresse');
    return decodeURIComponent(numero);
}

/**
 * Le compte ajouté, l'import fini, l'app en français, la page Comptes ; rend
 * le numéro du compte.
 */
async function preparer(page: Page): Promise<string> {
    await addXtreamPortal(page, COMPTE);
    const numero = numeroDuCompte(page);
    await importFini(page);
    await page.evaluate((cle) => localStorage.setItem(cle, 'fr'), LANGUE);
    await page.goto('/workspace/sources');
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
    return numero;
}

/** La carte, ses chiffres et ses bords, à la largeur donnée. */
async function mesurerCarte(page: Page, largeur: number): Promise<void> {
    const poster = page.locator('app-account-poster').first();
    const carte = page.getByTestId('account-phone-card');
    await expect(carte).toBeVisible({ timeout: 30_000 });
    const p = await boite(poster);
    const c = await boite(carte);
    expect(Math.round(c.x - p.x)).toBe(16);
    expect(Math.round(p.x + p.width - (c.x + c.width))).toBe(16);
    expect(await style(carte, 'border-top-left-radius')).toBe('22px');
    expect(await style(carte, 'padding-left')).toBe('16px');
    expect(await style(carte, 'border-top-width')).toBe('1px');

    // Connexions et Serveur côte à côte, de même largeur ; le Catalogue
    // dessous, sur toute la largeur intérieure de la carte.
    const connexions = await boite(carte.getByTestId('account-connections'));
    const serveur = await boite(carte.getByTestId('account-server'));
    const catalogue = await boite(carte.getByTestId('account-catalogue'));
    const interieur = c.width - 2 - 32;
    expect(Math.abs(connexions.y - serveur.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(connexions.width - serveur.width)).toBeLessThanOrEqual(1);
    expect(
        Math.abs(connexions.width - (interieur - 8) / 2)
    ).toBeLessThanOrEqual(1);
    expect(catalogue.y).toBeGreaterThanOrEqual(
        connexions.y + connexions.height + 8 - 1
    );
    expect(Math.abs(catalogue.width - interieur)).toBeLessThanOrEqual(1);

    // Chaque enfant de la carte reste dans sa marge de 16 px.
    const droites = await carte.evaluate((e) =>
        Array.from(e.children).map((x) => x.getBoundingClientRect().right)
    );
    for (const droite of droites) {
        expect(droite).toBeLessThanOrEqual(c.x + c.width - 16 + 1);
    }
    await sansDebordement(page, largeur);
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

test.describe('@telephone Comptes, téléphone tenu debout', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({ viewport: TELEPHONE, hasTouch: true, isMobile: true });

    // 4.18 (Hugo, 23 déc. 2026 à 03:22 : « Je ne veux plus du tout que
    // l'application mobile passe par le PC ») : dans l'app, l'écran de
    // chargement d'un compte est celui de sa maquette
    // (`maquettes-appareils/maquettes/chargement.html`), mis de côté le
    // 8 déc. « tant que le téléphone passe par le PC ».
    test('dans l’app, un autre compte touché, puis Films : l’écran de chargement de la maquette, qui s’arrête et se reprend', async ({
        page,
    }, info) => {
        test.setTimeout(120_000);
        await preparer(page);
        await addXtreamPortal(page, { name: AUTRE_COMPTE });
        await importFini(page);

        // L'app, que son petit serveur dit par `AuroraPhone` : elle n'a encore
        // gardé les listes d'aucun des deux comptes. Les films du fournisseur
        // attendent qu'on les laisse venir.
        await page.addInitScript(() => {
            Object.assign(window, { AuroraPhone: { tell: () => undefined } });
        });
        let laisserVenir: () => void = () => undefined;
        const films = new Promise<void>((resolve) => (laisserVenir = resolve));
        await page.route('**/localhost:3000/xtream**', async (route) => {
            if (route.request().url().includes('action=get_vod_streams')) {
                await films;
            }
            // Une demande arrêtée n'a plus personne à qui répondre.
            await route.fallback().catch(() => undefined);
        });
        await page.goto('/workspace/sources');
        const nom = page.locator('.poster__name');
        await expect(nom).toHaveText(AUTRE_COMPTE);

        await test.step('la carte touchée devient le compte ouvert, sans rien charger', async () => {
            await page
                .getByTestId('account-card')
                .filter({ hasNotText: AUTRE_COMPTE })
                .tap();
            await expect(nom).not.toHaveText(AUTRE_COMPTE);
        });

        const ecran = page.getByTestId('aurora-loading-screen');
        const continuer = page.getByTestId('aurora-loading-continue');
        await test.step('Films ouvre l’écran de chargement : 16 px de marge, le bouton sur toute la largeur', async () => {
            await page.getByTestId('bottom-tab-movies').tap();
            await expect(
                ecran.locator('[data-step="vod:current"]')
            ).toBeVisible({ timeout: 20_000 });
            for (const largeur of [360, TELEPHONE.width]) {
                await page.setViewportSize({
                    width: largeur,
                    height: TELEPHONE.height,
                });
                for (const bloc of [
                    continuer,
                    ecran.locator('.aurora-loading__bar'),
                ]) {
                    const b = await boite(bloc);
                    expect(Math.round(b.x)).toBe(16);
                    expect(Math.round(b.width)).toBe(largeur - 32);
                }
                expect(Math.round((await boite(continuer)).height)).toBe(50);
                await sansDebordement(page, largeur);
            }
            // La phrase est grise comme « 1 étape sur 3 », pas blanche.
            const [phrase, etapes] = await Promise.all(
                ['phrase', 'where'].map((nom) =>
                    ecran
                        .locator(`.aurora-loading__${nom}`)
                        .evaluate((e) => getComputedStyle(e).color)
                )
            );
            expect(phrase).toBe(etapes);
            await page.screenshot({
                path: info.outputPath('tel-chargement-compte.png'),
            });
        });

        await test.step('trop haut pour le téléphone (un grand texte), il glisse au lieu d’être coupé', async () => {
            await page.setViewportSize({ width: 360, height: 420 });
            await expect
                .poll(() =>
                    ecran.evaluate((e) => [
                        getComputedStyle(e).overflowY,
                        e.scrollHeight > e.clientHeight,
                    ])
                )
                .toEqual(['auto', true]);
            await page.setViewportSize(TELEPHONE);
        });

        // 4.63 : « Continuer sans attendre » ne laissait au téléphone aucun
        // signe de ce qui charge encore, ni de quoi l'arrêter.
        await test.step('« Continuer sans attendre » laisse un anneau dans la barre ; touché, l’écran revient ; « Retour » le quitte sans quitter Films', async () => {
            const anneau = page.getByTestId('workspace-work-ring');
            const loupe = page.getByTestId('workspace-search-loupe');
            for (const largeur of [360, TELEPHONE.width]) {
                await page.setViewportSize({
                    width: largeur,
                    height: TELEPHONE.height,
                });
                const place = (await boite(loupe)).x;
                await continuer.tap();
                await expect(ecran).toHaveCount(0);
                // `soft` jusqu'à l'image : le code d'avant y arrive aussi.
                await expect.soft(anneau).toBeVisible();
                if (largeur === 360) {
                    await pictureForCase(page, 'tel-anneau-mise-a-jour');
                }
                await expect(anneau).toBeVisible();
                const a = await boite(anneau);
                const l = await boite(loupe);
                expect([a.width, a.height].map(Math.round)).toEqual([40, 40]);
                expect(Math.round(a.y)).toBe(Math.round(l.y));
                // Il vient à gauche de tous les ronds : aucun ne bouge.
                expect(a.x + a.width).toBeLessThan(l.x);
                expect(Math.round(l.x)).toBe(Math.round(place));
                const nomApp = await boite(page.locator('.bar-brand'));
                expect(nomApp.x + nomApp.width).toBeLessThanOrEqual(a.x);
                await sansDebordement(page, largeur);
                await anneau.tap();
                await expect(ecran).toBeVisible();
            }

            // Le « Retour » d'Android, tel que l'app le demande à la page.
            await expect
                .poll(() =>
                    page.evaluate(
                        () =>
                            !window.dispatchEvent(
                                new CustomEvent('aurora:app', {
                                    cancelable: true,
                                    detail: { order: 'takeBack', args: [] },
                                })
                            )
                    )
                )
                .toBe(true);
            await expect(ecran).toHaveCount(0);
            await expect(page).toHaveURL(/\/vod\b/);
            await anneau.tap();
            await expect(ecran).toBeVisible();
        });

        await test.step('« Arrêter la synchronisation » l’arrête ; « Réessayer » fait venir les films', async () => {
            const arreter = ecran.getByRole('button', {
                name: 'Arrêter la synchronisation',
            });
            await arreter.tap();
            await expect(ecran).toHaveCount(0);
            await expect(page.getByText('Importation annulée')).toBeVisible();
            laisserVenir();
            await page
                .getByRole('button', { name: 'Réessayer', exact: true })
                .tap();
            await expect(page.getByText('Importation annulée')).toHaveCount(0);
            await importFini(page);
            await expect(
                page
                    .locator('app-grid-list .grid-list__grid > mat-card')
                    .first()
            ).toBeVisible({ timeout: 20_000 });
        });
    });

    test('le compte dans sa carte à 16 px ; tourné puis redressé ; « Ajouter un compte » ouvre notre écran', async ({
        page,
    }, info) => {
        test.setTimeout(180_000);
        const premier = await preparer(page);

        await test.step('le compte dans sa carte à 16 px, ses chiffres, rien qui déborde ; sans PC, les quatre boutons', async () => {
            await mesurerCarte(page, TELEPHONE.width);

            // Sans PC : les boutons restent, ni note ni ligne du haut.
            await expect(page.getByTestId('account-edit')).toBeVisible();
            await expect(page.getByTestId('account-delete')).toBeVisible();
            await expect(page.getByTestId('account-add')).toBeVisible();
            await expect(page.getByTestId('account-pc-note')).toHaveCount(0);
            await expect(page.getByTestId('account-pc-summary')).toHaveCount(0);

            // Un téléphone plus étroit : 360 px.
            await page.setViewportSize({ width: 360, height: 800 });
            await mesurerCarte(page, 360);
        });

        await page.setViewportSize(TELEPHONE);
        // 3R-TEL-VERTICAL-F5 (C411 B) : couché, plus de page du PC au
        // téléphone — l'app lui demande de se redresser ; redressé, sa carte.
        await test.step('tourné, « Tourne ton téléphone » ; redressé, la carte revient', async () => {
            const carte = page.getByTestId('account-phone-card');
            await expect(carte).toBeVisible({ timeout: 30_000 });
            const voile = page.locator('app-phone-turn-back');
            await expect(voile).toBeHidden();
            await page.setViewportSize({ width: 844, height: 390 });
            await expect(voile).toBeVisible();
            await page.setViewportSize(TELEPHONE);
            await expect(voile).toBeHidden();
            await expect(carte).toBeVisible();
        });

        // 3R-AJOUTER-COMPTE-NOTRE-ECRAN-F5 (Hugo, 19 déc. 2026 à 01:17 : « On
        // n'avait pas créé un écran, nous? ») : « Ajouter un compte » ouvre notre
        // Bienvenue dans une boîte, à la taille du téléphone, jamais la boîte
        // aux six tuiles d'IPTVnator.
        await test.step('« Ajouter un compte » ouvre notre écran, à la largeur du téléphone', async () => {
            // Xtream | M3U côte à côte : « Playlists M3U » allumé (#3309).
            await showM3uPlaylists(page);
            await page.getByTestId('account-add').tap();
            const fenetre = page.getByRole('dialog');
            const bloc = fenetre.getByTestId('welcome-account');
            await expect(bloc).toBeVisible();
            // La boîte monte de 6 px en s'ouvrant : lues avant la fin, deux
            // cartes d'une rangée sont à 1,6 px l'une de l'autre, et un bouton de
            // 44 px fait 43,99999 (n2, 20 déc. 2026).
            await settleDialog(fenetre);
            await expect(page.locator('app-add-playlist')).toHaveCount(0);
            await expect(fenetre.getByRole('heading')).toHaveText([
                'Ajouter un compte',
            ]);

            for (const largeur of [TELEPHONE.width, 360]) {
                await page.setViewportSize({ width: largeur, height: 800 });
                await sansDebordement(page, largeur);
                const contenu = fenetre.locator('mat-dialog-content');
                expect(
                    await contenu.evaluate((e) => e.scrollWidth - e.clientWidth)
                ).toBeLessThanOrEqual(0);

                // Les cartes prennent toute la largeur de la boîte ; Xtream | M3U
                // côte à côte, hauts d'un doigt ; le bouton sur toute la carte.
                const b = await boite(bloc);
                const carte = await boite(fenetre.locator('.welcome-card'));
                expect(Math.abs(carte.width - b.width)).toBeLessThanOrEqual(1);
                const xtream = await boite(
                    fenetre.getByTestId('welcome-kind-xtream')
                );
                const m3u = await boite(
                    fenetre.getByTestId('welcome-kind-m3u')
                );
                expect(Math.abs(xtream.y - m3u.y)).toBeLessThanOrEqual(1);
                expect(xtream.height).toBeGreaterThanOrEqual(44);
                const bouton = await boite(
                    fenetre.getByTestId('welcome-connect')
                );
                expect(bouton.height).toBeGreaterThanOrEqual(48);
                expect(
                    Math.abs(bouton.width - (carte.width - 34))
                ).toBeLessThanOrEqual(2);
            }
            await page.screenshot({
                path: info.outputPath('tel-ajouter-un-compte.png'),
            });
        });

        // 4.15 (Hugo, 22 déc. 2026 à 16:29) : dans l'app du téléphone, que son
        // petit serveur dit par `AuroraPhone`, « Préparer » demande les listes
        // au fournisseur, sans le PC ; elles sont gardées, « Catalogue » les
        // compte.
        await test.step('dans l’app, sans PC : « Préparer » tient sur la carte, demande les trois listes, et « Catalogue » se remplit', async () => {
            await page.setViewportSize(TELEPHONE);
            await page.addInitScript(() => {
                Object.assign(window, {
                    AuroraPhone: { tell: () => undefined },
                });
            });
            await page.goto('/workspace/sources');
            const carte = page.getByTestId('account-phone-card');
            await expect(carte).toBeVisible({ timeout: 30_000 });
            await expect(carte.getByTestId('account-edit')).toBeVisible();
            await page.screenshot({
                path: info.outputPath('tel-comptes-preparer.png'),
            });
            const bouton = carte.getByTestId('account-prepare');
            await expect(bouton).toBeEnabled();

            // Les trois boutons dans la carte, même à 360 px : « Préparer » en
            // haut, à droite du nom (comptes.html), ou, le nom trop long, à
            // côté de « Modifier » ; jamais seul entre les deux lignes.
            for (const largeur of [360, TELEPHONE.width]) {
                await page.setViewportSize({ width: largeur, height: 800 });
                await sansDebordement(page, largeur);
                const c = await boite(carte);
                const milieu: Record<string, number> = {};
                for (const id of ['state', 'prepare', 'edit', 'delete']) {
                    const b = await boite(carte.getByTestId(`account-${id}`));
                    expect(b.x).toBeGreaterThanOrEqual(c.x + 16);
                    expect(b.x + b.width).toBeLessThanOrEqual(
                        c.x + c.width - 16 + 1
                    );
                    milieu[id] = b.y + b.height / 2;
                }
                expect(
                    Math.abs(milieu['edit'] - milieu['delete'])
                ).toBeLessThanOrEqual(1);
                expect(
                    Math.min(
                        Math.abs(milieu['prepare'] - milieu['state']),
                        Math.abs(milieu['prepare'] - milieu['edit'])
                    )
                ).toBeLessThanOrEqual(1);
            }

            const demandes = new Set<string>();
            page.on('request', (demande) => {
                const action =
                    /action=(get_live_streams|get_vod_streams|get_series)(?:&|$)/.exec(
                        demande.url()
                    )?.[1];
                if (action) demandes.add(action);
            });
            await bouton.tap();
            await expect(
                page.locator('mat-snack-bar-container', {
                    hasText: 'est à jour',
                })
            ).toBeVisible({ timeout: 30_000 });
            await expect(bouton).toBeEnabled();
            await expect(carte.getByTestId('account-catalogue')).toContainText(
                /[1-9]\d* films?/
            );
            expect([...demandes].sort()).toEqual([
                'get_live_streams',
                'get_series',
                'get_vod_streams',
            ]);
            await page.screenshot({
                path: info.outputPath('tel-comptes-prepare.png'),
            });
        });

        // 4.53 : aucun fichier à glisser au téléphone, et l'app lit la liste
        // elle-même, sans le serveur dont l'avis parlait.
        await test.step('dans l’app, une playlist : un fichier se choisit, aucun avis sur un serveur', async () => {
            await page.setViewportSize(TELEPHONE);
            await page.getByTestId('account-add').tap();
            await page.getByTestId('welcome-kind-m3u').tap();
            await page.getByTestId('welcome-m3u-file').tap();
            const ajout = page
                .getByRole('dialog')
                .filter({ has: page.locator('app-add-playlist') });
            await settleDialog(ajout);
            await pictureForCase(page, 'tel-playlist-fichier');
            await expect
                .soft(ajout.locator('.file-drop span'))
                .toHaveText(['Parcourir les fichiers']);
            await ajout.getByRole('radio', { name: 'URL M3U' }).tap();
            await expect(ajout.locator('app-url-upload form')).toBeVisible();
            await pictureForCase(page, 'tel-playlist-lien');
            await expect(ajout.locator('.url-server-info')).toHaveCount(0);
            // 4.54 : l'app n'a pas de guide pour une playlist.
            await expect(ajout.locator('.apd-epg-option')).toHaveCount(0);
        });

        // 4.69 : l'idée 159 dans l'app, sans PC. Trois favoris du premier
        // compte : une série que son nom prouve, un film sans année, qui se
        // vérifie, et un film que l'autre compte n'a pas.
        await test.step('dans l’app, à deux comptes : « Reprendre depuis un autre compte » sous « Ajouter un compte », sa boîte au doigt, et ses favoris continuent', async () => {
            await page.evaluate((id) => {
                const favoris = [
                    ['movie', 62000, 'Crimson Skylark'],
                    ['series', 72000, 'Skyline Sentinels'],
                    ['movie', 62001, 'Un film parti du fournisseur'],
                ] as const;
                const fiches: Record<string, unknown> = {};
                favoris.forEach(([type, numero, title], rang) => {
                    fiches[`${type}:${numero}`] = {
                        id: numero,
                        xtream_id: numero,
                        type,
                        title,
                        poster_url: '',
                        added_at: '2026-12-01',
                        position: rang,
                        catalog_status: 'present',
                    };
                });
                localStorage.setItem(
                    'xtream-favorites',
                    JSON.stringify({ [id]: Object.keys(fiches) })
                );
                localStorage.setItem(
                    'xtream-collection-items',
                    JSON.stringify({ [id]: fiches })
                );
            }, premier);
            // Le même catalogue, sous un autre compte.
            await addXtreamPortal(page, {
                name: AUTRE_COMPTE,
                username: 'marketing2',
                password: 'marketing2',
            });
            const second = numeroDuCompte(page);
            await importFini(page);
            await page.goto('/workspace/sources');
            await expect(page.locator('.poster__name')).toHaveText(
                AUTRE_COMPTE
            );
            const carte = page.getByTestId('account-phone-card');
            await carte.getByTestId('account-prepare').tap();
            const pret = page.locator('mat-snack-bar-container', {
                hasText: 'est à jour',
            });
            await expect(pret).toBeVisible({ timeout: 30_000 });
            await expect(pret).toHaveCount(0, { timeout: 15_000 });
            await expect(carte.getByTestId('account-catalogue')).toContainText(
                /[1-9]\d* films?/
            );
            const ajouter = page.getByTestId('account-add');
            await ajouter.evaluate((e) =>
                e.scrollIntoView({ block: 'center' })
            );
            await pictureForCase(page, 'tel-reprendre-compte-bouton');

            const bouton = page.getByTestId('account-takeover');
            await expect(bouton).toBeEnabled();
            for (const largeur of [360, TELEPHONE.width]) {
                await page.setViewportSize({ width: largeur, height: 800 });
                await sansDebordement(page, largeur);
                // L'un sous l'autre, à la même marge, chacun sur une ligne.
                const a = await boite(ajouter);
                const b = await boite(bouton);
                expect(Math.round(b.x)).toBe(Math.round(a.x));
                expect(b.y).toBeGreaterThanOrEqual(a.y + a.height);
                expect(b.height).toBeLessThan(30);
            }
            await expect.poll(() => tropPetits(page)).toEqual([]);

            await bouton.tap();
            const fenetre = page.getByRole('dialog');
            await expect(fenetre.getByTestId('takeover-found')).toContainText(
                'Skyline Sentinels'
            );
            await expect(
                fenetre.getByTestId('takeover-doubtful')
            ).toContainText('Crimson Skylark');
            await expect(fenetre.getByTestId('takeover-missing')).toContainText(
                'Un film parti du fournisseur'
            );
            await settleDialog(fenetre);
            for (const largeur of [360, TELEPHONE.width]) {
                await page.setViewportSize({ width: largeur, height: 800 });
                await sansDebordement(page, largeur);
                await expect
                    .poll(() =>
                        fenetre
                            .locator('mat-dialog-content')
                            .evaluate((e) => e.scrollWidth - e.clientWidth)
                    )
                    .toBeLessThanOrEqual(0);
            }
            await expect.poll(() => tropPetits(page)).toEqual([]);
            await pictureForCase(page, 'tel-reprendre-compte-boite');

            await fenetre.getByTestId('takeover-take').tap();
            await expect(fenetre).toHaveCount(0);
            await expect(
                page.locator('mat-snack-bar-container', {
                    hasText: 'continue ici',
                })
            ).toBeVisible();
            const favoris = await page.evaluate(() =>
                JSON.parse(localStorage.getItem('xtream-favorites') ?? '{}')
            );
            // Son film était au 62000 : l'autre compte l'a au 62035, après les
            // 35 films de `POSTER_SHOWCASE_MOVIES`. Le nom le retrouve, jamais
            // le numéro, qui est ici celui d'un autre film.
            expect(favoris[second]).toEqual(['movie:62035', 'series:72000']);
            expect(favoris[premier]).toHaveLength(3);
        });
    });
});
