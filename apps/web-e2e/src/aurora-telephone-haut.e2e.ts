import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { importFini } from './telephone-import.fixture';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * Le haut des écrans du téléphone tenu debout (Hugo, 8 déc. 2026 à 01:33,
 * sur son vrai téléphone : « la barre de defilement a droit jen veux pas sur
 * le tel » ; « DANS Direct quand je defile el gros bloc direct recherche
 * categoris ect reste il prend plus de la moitier du tel » ; « la grandeur des
 * fiches pour le direct quand je change ca ne change pas donc en vrai enleve
 * cette option nan ? » ; 01:38 : « les enlever au téléphone ») et le haut de
 * Favoris et d'Historique comme leurs maquettes (favoris.html,
 * historique.html) : « Tout vider » dans la barre, à droite du nom.
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium --grep @telephone`.
 */

const LANGUE = 'iptvnator:preferred-language';
const COMPTE = { username: 'marketing', password: 'marketing' };
const TELEPHONE = { width: 390, height: 844 };

async function boite(locator: Locator) {
    const b = await locator.boundingBox();
    if (!b) throw new Error('élément sans boîte');
    return b;
}

/**
 * Le compte ajouté, un film dans son historique (comme
 * `xtream-favorites-availability.e2e.ts`), l'app en français ; `favori`, le
 * même film en favori aussi (favoris.html : une liste qui en a ; vide, ni
 * champ ni pastilles, favoris-vide.html ; Historique et Direct ne le montrent
 * pas).
 */
async function preparer(page: Page, favori = false): Promise<void> {
    await addXtreamPortal(page, COMPTE);
    const chemin = new URL(page.url()).pathname.replace(/\/vod.*$/, '');
    const id = decodeURIComponent(chemin.split('/').pop() ?? '');
    expect(id).not.toBe('');
    await page.evaluate(
        ({ id, langue, favori }) => {
            const cle = 'movie:99999';
            localStorage.setItem(
                'xtream-recent-items',
                JSON.stringify({ [id]: [{ id: cle, viewedAt: '2026-12-07' }] })
            );
            if (favori) {
                localStorage.setItem(
                    'xtream-favorites',
                    JSON.stringify({ [id]: [cle] })
                );
            }
            localStorage.setItem(
                'xtream-collection-items',
                JSON.stringify({
                    [id]: {
                        [cle]: {
                            id: 99999,
                            xtream_id: 99999,
                            type: 'movie',
                            title: 'Film vu hier',
                            poster_url: '/assets/icons/icon-192x192.png',
                            added_at: '2026-12-01',
                            position: 1,
                            catalog_status: 'present',
                        },
                    },
                })
            );
            localStorage.setItem(langue, 'fr');
        },
        { id, langue: LANGUE, favori }
    );
    await page.reload();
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

test.describe('@telephone le haut des écrans, téléphone tenu debout', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({ viewport: TELEPHONE, hasTouch: true, isMobile: true });

    test('Direct défile avec son haut, aucune barre de défilement, Favoris et ses pastilles, Historique et « Tout vider »', async ({
        page,
    }) => {
        test.setTimeout(120_000);
        await preparer(page, true);

        await test.step('Direct : le haut défile avec les chaînes, sans les 4 tailles ; grille / liste restent', async () => {
            await page.getByTestId('bottom-tab-live').tap();
            await expect(page).toHaveURL(/\/live/);
            const grille = page.locator('app-grid-list#live-channel-tiles');
            await expect(grille.locator('mat-card').first()).toBeVisible();

            // Les tailles parties, grille / liste gardés (01:21 : « on garde
            // grille /liste pour letel »).
            await expect(page.getByTestId('live-size-toggle')).toBeHidden();
            await expect(page.getByTestId('live-view-grid')).toBeVisible();

            // Le haut est dans la grille : il part quand on défile.
            const haut = grille.locator('> .live-page-header');
            await expect(haut).toHaveCount(1);
            await expect(
                page.locator('.live-all-items-content > .live-page-header')
            ).toHaveCount(0);
            await expect(haut).toBeInViewport();
            // Il monte d'autant que les chaînes (la liste du faux fournisseur
            // ne défile que d'une centaine de pixels, vu le 8 déc. à 02:18).
            expect(
                await grille.evaluate((g) => g.scrollHeight - g.clientHeight)
            ).toBeGreaterThanOrEqual(100);
            // La page entre en montant de 6 px (220 ms, `live-page-fade-up`) :
            // lue pendant, sa place donnait 102 px pour 100.
            await expect
                .poll(() =>
                    page
                        .locator('app-live-stream-layout')
                        .evaluate((direct) => direct.getAnimations().length)
                )
                .toBe(0);
            const avant = await boite(haut);
            await grille.evaluate((g) => g.scrollTo({ top: 100 }));
            await expect
                .poll(async () => Math.round(avant.y - (await boite(haut)).y))
                .toBe(100);
            await expect(grille.locator('mat-card').first()).toBeAttached();
        });

        await test.step('aucune barre de défilement : Films, Direct, Historique', async () => {
            const sansBarre = async (zone: Locator) => {
                await expect(zone).toBeVisible();
                expect(
                    await zone.evaluate((z) => ({
                        largeur: getComputedStyle(z).scrollbarWidth,
                        place: (z as HTMLElement).offsetWidth - z.clientWidth,
                    }))
                ).toEqual({ largeur: 'none', place: 0 });
            };
            await page.getByTestId('bottom-tab-movies').tap();
            await expect(page).toHaveURL(/\/vod/);
            await sansBarre(page.locator('app-grid-list').first());
            await page.getByTestId('bottom-tab-live').tap();
            await sansBarre(page.locator('app-grid-list#live-channel-tiles'));
            await page.goto('/workspace/global-recent');
            await sansBarre(page.locator('.workspace-content'));
        });

        await test.step('Favoris : rien dans la barre après le nom ; les pastilles sur une ligne, 34 px', async () => {
            await page.getByTestId('bottom-tab-movies').tap();
            await page.getByTestId('bar-favorites').tap();
            await expect(page).toHaveURL(/\/workspace\/global-favorites/);
            await expect(page.getByTestId('workspace-header-title')).toHaveText(
                'Favoris'
            );
            await expect(
                page.locator('.app-rail .header-phone-action')
            ).toHaveCount(0);
            const pastilles = page.locator('.fav-pills .fav-pill');
            expect(await pastilles.count()).toBeGreaterThan(1);
            const hauts = new Set<number>();
            for (const p of await pastilles.all()) {
                const b = await boite(p);
                expect(Math.round(b.height)).toBe(34);
                hauts.add(Math.round(b.y));
            }
            expect([...hauts]).toHaveLength(1);
        });

        await test.step('Historique : « Tout vider » dans la barre, à droite du nom ; il demande, vide, puis s’en va', async () => {
            await page.getByTestId('collection-switch-recent').tap();
            await expect(page).toHaveURL(/\/workspace\/global-recent/);
            await expect(page.getByTestId('workspace-header-title')).toHaveText(
                'Historique'
            );

            // Dans la barre (pas dans la page), après le nom, rouge, 36 px.
            const vider = page.locator(
                '.app-rail [data-test-id="history-clear-all"]'
            );
            await expect(vider).toBeVisible();
            await expect(vider).toHaveAccessibleName('Tout vider');
            const nom = await boite(page.getByTestId('workspace-header-title'));
            const b = await boite(vider);
            expect(b.x).toBeGreaterThan(nom.x + nom.width);
            expect(Math.round(b.height)).toBe(36);
            expect(b.x + b.width).toBeLessThanOrEqual(TELEPHONE.width);
            await expect(page.locator('main .hist-clear')).toBeHidden();

            // Le champ de la maquette : 46 px, toute la largeur moins 16 px de
            // chaque côté.
            const champ = await boite(page.locator('.hist-search__box'));
            expect(Math.round(champ.height)).toBe(46);
            expect(Math.round(champ.x)).toBe(16);
            expect(Math.round(champ.x + champ.width)).toBe(
                TELEPHONE.width - 16
            );

            // Il demande avant d'effacer ; vidé, il part de la barre.
            await vider.tap();
            const dialogue = page.locator('mat-dialog-container');
            await expect(dialogue).toBeVisible();
            await dialogue.getByRole('button', { name: 'Tout vider' }).tap();
            await expect(dialogue).toHaveCount(0);
            await expect(page.getByText('Film vu hier')).toHaveCount(0);
            await expect(vider).toHaveCount(0);
            await expect(page.getByTestId('workspace-header-title')).toHaveText(
                'Historique'
            );
        });
    });
});

// One walk through the PC's screens: each keeps its own look and takes nothing
// of the phone's (3O-CHASSE-3E-TOUR-VERIFICATIONS-DOUBLES-F4; before, a test
// and a start of the app for each).
test.describe('@telephone le PC ne prend rien du téléphone', () => {
    const PC = { width: 1280, height: 800 };
    test.use({ viewport: PC });

    test('Direct, Historique, Favoris, Accueil, Recherche, Réglages, puis Comptes et une fenêtre basse', async ({
        page,
    }) => {
        test.setTimeout(120_000);
        await preparer(page, true);
        await importFini(page);
        const portail = new URL(page.url()).pathname.replace(/\/vod.*$/, '');
        const tourner = page.locator('app-phone-turn-back');
        await expect(page.getByTestId('bar-tab-home')).toBeVisible();
        // Jamais chargé : son code et sa feuille restent hors du
        // démarrage du PC (le cliquet des octets).
        await expect(tourner).toHaveCount(0);

        await test.step('Direct : sa barre de défilement, ses 4 tailles, son haut au-dessus des chaînes, des tuiles de 78 px', async () => {
            await page.goto(`${portail}/live`);
            const grille = page.locator('app-grid-list#live-channel-tiles');
            const tuiles = grille.locator('mat-card.grid-card--tile');
            await expect(tuiles.nth(3)).toBeVisible();
            await expect(page.getByTestId('live-size-toggle')).toBeVisible();
            await expect(grille.locator('> .live-page-header')).toHaveCount(0);
            await expect(
                page.locator('.live-all-items-content > .live-page-header')
            ).toHaveCount(1);
            await expect(grille).not.toHaveCSS('scrollbar-width', 'none');
            const colonnes = new Set<number>();
            for (let i = 0; i < 4; i++) {
                const b = await boite(tuiles.nth(i));
                expect(Math.round(b.height)).toBe(78);
                colonnes.add(Math.round(b.x));
            }
            expect(colonnes.size).toBeGreaterThan(1);
            await expect(tuiles.first()).toHaveCSS(
                'border-top-left-radius',
                '14px'
            );
        });

        await test.step('Historique : rien après le nom, ses lignes encadrées', async () => {
            await page.goto('/workspace/global-recent');
            await expect(page.locator('main .hist-clear')).toBeVisible();
            await expect(page.locator('.header-phone-action')).toHaveCount(0);
            const ligne = page.locator('li.hist-row').first();
            await expect(ligne).toHaveCSS('padding', '8px 12px 8px 8px');
            await expect(ligne).toHaveCSS('border-top-width', '1px');
            await expect(page.locator('.hist-days')).toHaveCSS(
                'padding-left',
                '0px'
            );
        });

        await test.step('Favoris : le nom sous l’affiche', async () => {
            await page.goto('/workspace/global-favorites');
            const carte = page
                .locator('.fav-family__covers app-content-card')
                .first();
            await expect(carte).toBeVisible();
            const affiche = await boite(carte.locator('.thumbnail-wrapper'));
            const nom = await boite(carte.locator('.card-info h3'));
            expect(nom.y).toBeGreaterThanOrEqual(affiche.y + affiche.height);
        });

        await test.step('Accueil : la barre garde son fond dès le haut', async () => {
            await page.goto('/workspace/dashboard');
            await expect(page.locator('.workspace-shell')).toHaveClass(
                /content-under-bar/
            );
            await expect
                .poll(() =>
                    page.locator('aside.app-rail').evaluate((rail) => {
                        const { backgroundColor, backdropFilter } =
                            getComputedStyle(rail);
                        const surVitrine =
                            rail.classList.contains('is-over-showcase') &&
                            getComputedStyle(rail, '::before').opacity === '1';
                        return (
                            rail.classList.contains('is-over-content') &&
                            (surVitrine ||
                                (backgroundColor !== 'rgba(0, 0, 0, 0)' &&
                                    backdropFilter !== 'none'))
                        );
                    })
                )
                .toBe(true);
        });

        await test.step('Recherche : ses cases, ni pastilles ni groupes', async () => {
            await page.setViewportSize({ width: 1440, height: 900 });
            await page.goto(`${portail}/search?q=atl`);
            await expect(page.locator('app-content-card').first()).toBeVisible({
                timeout: 30_000,
            });
            await expect(
                page.locator('[data-test-id^="search-phone-"]')
            ).toHaveCount(0);
            await expect(
                page.locator('app-search-layout mat-checkbox')
            ).toHaveCount(4);
        });

        await test.step('Réglages : une section garde leur titre, leur champ et leurs pastilles', async () => {
            await page.setViewportSize(PC);
            await page.goto('/workspace/settings/general');
            await expect(page.getByTestId('settings-page-header')).toHaveText(
                'Réglages'
            );
            await expect(page.locator('.settings-pills')).toBeVisible();
            await expect(
                page.getByTestId('settings-page-search')
            ).toBeVisible();
            await expect(page.getByTestId('settings-phone-head')).toHaveCount(
                0
            );
            await expect(
                page
                    .locator('.setting-item[data-setting-id="language"]')
                    .locator('.mdc-notched-outline')
            ).toBeVisible();
        });

        await test.step('Comptes, étroit à la souris : ni carte ni note, ses boutons', async () => {
            await page.setViewportSize(TELEPHONE);
            await page.goto('/workspace/sources');
            await expect(page.getByTestId('account-edit')).toBeVisible({
                timeout: 30_000,
            });
            await expect(page.getByTestId('account-phone-card')).toHaveCount(0);
            await expect(page.getByTestId('account-pc-note')).toHaveCount(0);
            await expect(page.getByTestId('account-pc-summary')).toHaveCount(0);
        });

        await test.step('l’app démarrée dans une fenêtre aussi basse qu’un téléphone couché : pas de « Tourne ton téléphone »', async () => {
            await page.setViewportSize({ width: 844, height: 390 });
            await page.reload();
            await expect(page.getByTestId('bar-tab-home')).toBeVisible();
            await expect(tourner).toHaveCount(0);
        });
    });
});
