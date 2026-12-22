import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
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
    await page.route('https://**', (route) => route.abort());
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

test.describe('@telephone le PC garde ses barres et son Direct', () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test('les barres de défilement, les 4 tailles, le haut du Direct au-dessus des chaînes, rien après le nom', async ({
        page,
    }) => {
        await preparer(page);
        await page.goto(page.url().replace(/\/vod.*$/, '/live'));
        const grille = page.locator('app-grid-list#live-channel-tiles');
        await expect(grille.locator('mat-card').first()).toBeVisible();
        await expect(page.getByTestId('live-size-toggle')).toBeVisible();
        await expect(grille.locator('> .live-page-header')).toHaveCount(0);
        await expect(
            page.locator('.live-all-items-content > .live-page-header')
        ).toHaveCount(1);
        expect(
            await grille.evaluate((g) => getComputedStyle(g).scrollbarWidth)
        ).not.toBe('none');
        await page.goto('/workspace/global-recent');
        await expect(page.locator('main .hist-clear')).toBeVisible();
        await expect(page.locator('.header-phone-action')).toHaveCount(0);
    });
});
