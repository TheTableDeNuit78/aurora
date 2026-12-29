import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { importFini } from './telephone-import.fixture';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * 4-11 (C123 1, Hugo, 24 nov. 2026 : « Un oui » ; le choix : « Une liste
 * neuve se pose sous les filtres, au lieu de remonter sur la vitrine à chaque
 * catégorie ») : une autre catégorie, un mot cherché — la liste neuve commence
 * sous les filtres, la vitrine reste au-dessus, hors de l'écran ; la page
 * encore sur sa vitrine, rien ne bouge (l'ancienne : `VirtualGrid.tsx:386-401`,
 * D559). Au téléphone : la vitrine n'est que là dans le navigateur
 * (`aurora-telephone-films.e2e.ts`, « aucune vitrine » au PC).
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium aurora-telephone-films-liste-neuve`.
 */

const LANGUE = 'iptvnator:preferred-language';
const COMPTE = { username: 'marketing', password: 'marketing' };
const TELEPHONE = { width: 390, height: 844 };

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

/** Le compte ajouté, l'app en français, Films ouvert et son import fini. */
async function ouvrirFilms(page: Page): Promise<void> {
    await addXtreamPortal(page, COMPTE);
    await page.evaluate((langue) => localStorage.setItem(langue, 'fr'), LANGUE);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
    await expect(page.locator('lib-catalog-hero')).toBeVisible({
        timeout: 20_000,
    });
    await expect(page.getByTestId('catalog-result-count')).toHaveText(
        /\d+ résultat/,
        { timeout: 20_000 }
    );
    // Sinon l'écran de chargement des Séries prend les touchers.
    await importFini(page);
}

/** Où sont la vitrine, l'en-tête des filtres et la 1re carte, dans la grille. */
async function places(page: Page) {
    return page.evaluate(() => {
        const grille = document.querySelector('app-grid-list') as HTMLElement;
        const haut = grille.getBoundingClientRect().top;
        const boite = (selecteur: string) => {
            const el = grille.querySelector(selecteur);
            const r = el?.getBoundingClientRect();
            return r ? { haut: r.top - haut, bas: r.bottom - haut } : null;
        };
        return {
            defile: grille.scrollTop,
            // La page au bout : une liste courte l'arrête avant les filtres.
            auBout:
                grille.scrollTop > 0 &&
                grille.scrollTop + grille.clientHeight >=
                    grille.scrollHeight - 1,
            vitrine: boite('lib-catalog-hero'),
            entete: boite('.catalog-showcase-header'),
            carte: boite('.grid-list__grid > mat-card'),
        };
    });
}

/** « Tout » de nouveau choisi, la page remontée sur sa vitrine. */
async function revenirATout(page: Page): Promise<void> {
    await page.getByTestId('catalog-category-pill').first().tap();
    await expect(page.getByTestId('catalog-result-scope')).toHaveText('· Tout');
    await defiler(page, 0);
}

/** La grille défilée à `top` (sa vitrine et son en-tête dedans). */
async function defiler(page: Page, top: number): Promise<void> {
    await page
        .locator('app-grid-list')
        .evaluate((grille, y) => grille.scrollTo({ top: y }), top);
    await expect
        .poll(() => page.locator('app-grid-list').evaluate((g) => g.scrollTop))
        .toBe(top);
}

/**
 * Une catégorie de la page « Catégories », touchée : Films filtré. `rang` :
 * sa place dans la liste, ou « la plus grande » (le plus de titres, « Tout »
 * à part) — une liste de 6 titres ne laisse pas la page descendre jusqu'aux
 * filtres (essai-1129 : la vitrine encore 110 px à l'écran, la page au bout).
 */
async function choisirUneCategorie(
    page: Page,
    rang: number | 'la plus grande'
): Promise<void> {
    await page.getByTestId('catalog-category-pills-all-list').tap();
    const pageCategories = page.locator('app-workspace-shell-context-sidebar');
    await expect(pageCategories).toHaveClass(/drawer-open/);
    const lignes = pageCategories.locator('.category-item');
    let place = rang;
    if (place === 'la plus grande') {
        await expect(
            pageCategories.locator('.item-count--loading')
        ).toHaveCount(0);
        const nombres = await lignes.evaluateAll((items) =>
            items.map((item) =>
                Number(
                    item
                        .querySelector('.item-count')
                        ?.textContent?.replace(/\D/g, '') || 0
                )
            )
        );
        // « Tout » en tête compte tout le compte : pas une liste neuve.
        place = nombres.reduce(
            (meilleure, n, i) =>
                i > 0 && n > nombres[meilleure] ? i : meilleure,
            1
        );
    }
    const ligne = lignes.nth(place);
    const nom = (await ligne.locator('.nav-item-label').innerText()).trim();
    await ligne.tap();
    await expect(pageCategories).not.toHaveClass(/drawer-open/);
    await expect(page.getByTestId('catalog-result-scope')).toHaveText(
        `· ${nom}`
    );
}

/** La liste neuve sous les filtres : la vitrine au-dessus, hors de l'écran. */
async function sousLesFiltres(page: Page): Promise<void> {
    await expect
        .poll(async () => {
            const p = await places(page);
            return (
                p.vitrine !== null &&
                p.entete !== null &&
                p.carte !== null &&
                // La 1re carte de la liste neuve juste dessous, à l'écran.
                p.carte.haut >= p.entete.bas - 1 &&
                p.carte.haut < TELEPHONE.height / 2 &&
                // La vitrine passée, au-dessus de la grille, et les filtres
                // entiers en haut, sous la barre — ou la page descendue
                // aussi loin qu'elle peut (jamais revenue en haut).
                ((p.vitrine.bas <= 1 &&
                    p.entete.haut >= -1 &&
                    p.entete.haut <= 80) ||
                    p.auBout)
            );
        })
        .toBe(true);
}

/** La capture de la case (avant : sur l'ancien code ; après : le neuf). */
async function capture(page: Page, name: string): Promise<void> {
    const dir = process.env['CAPTURE_DIR'];
    if (!dir) return;
    const tag = process.env['CAPTURE_TAG'] ?? 'apres';
    await page
        .screenshot({ path: `${dir}/4-11-LISTE-NEUVE-${name}-${tag}.png` })
        .catch(() => undefined);
}

test.describe('@telephone Films : une liste neuve sous les filtres (4-11)', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({ viewport: TELEPHONE, hasTouch: true, isMobile: true });

    test('une autre catégorie ne bouge pas la page sur sa vitrine ; descendue, une catégorie ou un mot cherché commence sous les filtres', async ({
        page,
    }) => {
        test.setTimeout(120_000);
        await ouvrirFilms(page);

        await test.step('la page encore sur sa vitrine : une autre catégorie ne la bouge pas', async () => {
            await defiler(page, 0);

            await choisirUneCategorie(page, 1);

            // Ni en haut forcé ni plus bas : là où elle était.
            await expect
                .poll(() =>
                    page.locator('app-grid-list').evaluate((g) => g.scrollTop)
                )
                .toBe(0);
            await expect(page.locator('lib-catalog-hero')).toBeInViewport();
            await capture(page, 'VITRINE');
        });

        await test.step('une autre catégorie, la page descendue : la liste commence sous les filtres, pas sur la vitrine', async () => {
            await revenirATout(page);
            // Descendue jusqu'à garder « Catégories (N) » à l'écran : la vitrine
            // passée, l'en-tête au ras du haut.
            const avant = await places(page);
            expect(avant.vitrine).not.toBeNull();
            expect(avant.entete).not.toBeNull();
            await defiler(page, Math.round((avant.entete?.haut ?? 0) + 24));
            await expect(
                page.getByTestId('catalog-category-pills-all-list')
            ).toBeInViewport();

            await choisirUneCategorie(page, 'la plus grande');

            // La capture même rouge : « avant », l'ancien code remonte la vitrine.
            try {
                await sousLesFiltres(page);
            } finally {
                await capture(page, 'CATEGORIE');
            }
        });

        await test.step('un mot cherché, la page descendue : la vitrine partie, la liste sous les filtres', async () => {
            await revenirATout(page);
            const avant = await places(page);
            await defiler(page, Math.round((avant.entete?.haut ?? 0) + 24));
            const champ = page.getByTestId('catalog-list-search');
            await expect(champ).toBeInViewport();

            // `catalog-list-search` est l'<input> lui-même.
            await champ.fill('a');
            await expect(page).toHaveURL(/[?&]q=a\b/);

            // Plus de vitrine pendant une recherche (D558) : le titre seul
            // au-dessus des filtres, et ceux-ci en haut.
            await expect(page.locator('lib-catalog-hero')).toHaveCount(0);
            try {
                await expect
                    .poll(async () => {
                        const p = await places(page);
                        return (
                            p.entete !== null &&
                            p.carte !== null &&
                            p.entete.haut >= -1 &&
                            p.entete.haut <= 80 &&
                            p.carte.haut >= p.entete.bas - 1 &&
                            p.carte.haut < TELEPHONE.height / 2
                        );
                    })
                    .toBe(true);
            } finally {
                await capture(page, 'RECHERCHE');
            }
        });
    });
});
