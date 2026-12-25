import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * La barre du haut de l'ancien Aurora, à la place des deux barres d'IPTVnator
 * (Hugo, 17 nov. 2026 à 14:09 : « les trucs en haut de l'iptvnator tableau de
 * bord sources ect tu enlèves tu mets les trucs de mon ancien projet avec le
 * nom de l'app accueil ect tu fais vraiment comme avant » ; ses mesures :
 * `notes/ecrans-ancien/barre.md` § 1.5) : une seule rangée de 90 px —
 * « Aurora », les écrans écrits tant qu'ils tiennent, la loupe, « ⋯ », la roue.
 * Sous « ⋯ », rien que des écrans : le « + » d'IPTVnator et son compte en
 * sont partis pour de bon (R3, Hugo, 29 nov. 2026 à 20:15), puis sa liste des
 * raccourcis clavier (18 déc. 2026 à 23:19).
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium --grep @barre`
 * (avec `PLAYWRIGHT_BROWSERS_PATH=.outils/ms-playwright` sur ce PC).
 */

const LANGUE = 'iptvnator:preferred-language';
const COMPTE = { username: 'marketing', password: 'marketing' };
/** Les écrans de la barre en web, avec un compte Xtream (sans Téléchargements,
 * qui vit dans l'app de bureau ; Bibliothèque et Enregistrements n'existent
 * plus : R3c, C125).
 * Sans « Guide TV » : le guide n'a pas d'écran à lui, il vit dans « Direct »
 * (Hugo, 18 nov. 2026 à 02:34 : « sup guide tv en haut car il n'y a pas
 * d'ecrna dedie a lui »). */
const ECRANS_WEB = [
    'Accueil',
    'Films',
    'Séries',
    'Direct',
    'Favoris',
    'Historique',
    'Comptes',
];

/**
 * Les écrans du cadre, ceux qui passent dans « ⋯ » faute de place : tous,
 * sauf « Comptes », épinglé juste après lui et toujours visible ; « Playlists
 * M3U » a quitté la barre pour « ⋯ » (Hugo, 3 déc. 2026 à 11:47,
 * 3B-COMPTES-VISIBLE).
 */
const ECRANS_DU_CADRE = ECRANS_WEB.filter((nom) => nom !== 'Comptes');

/** L'adresse de chaque écran du cadre, sur le compte de `preparer`. */
const ADRESSES: Record<string, RegExp> = {
    Accueil: /\/workspace\/dashboard/,
    Films: /\/vod/,
    Séries: /\/series/,
    Direct: /\/live/,
    Favoris: /\/workspace\/global-favorites/,
    Historique: /\/workspace\/global-recent/,
};

/**
 * Une fenêtre où des écrans du cadre ne tiennent plus. 900 px n'y suffit
 * plus à coup sûr depuis que « Playlists M3U » a quitté la barre (environ
 * 136 px de moins) : 780 px garde la même pression sur le cadre.
 */
const ETROITE = { width: 780, height: 800 };

async function boite(locator: Locator) {
    const b = await locator.boundingBox();
    if (!b) throw new Error('élément sans boîte');
    return b;
}

const onglets = (page: Page) => page.locator('.bar-tab');
const plus = (page: Page) => page.locator('[data-test-id="rail-more"]');
const panneau = (page: Page) =>
    page.locator('[data-test-id="rail-more-panel"]');

/**
 * « Comptes » dans la barre, entier dans la fenêtre, jamais sous « ⋯ »
 * (3B-COMPTES-VISIBLE), quelle que soit la largeur.
 */
async function comptesEntier(page: Page): Promise<void> {
    await expect(
        page.locator('[data-test-id="bar-tab-accounts"]')
    ).toBeInViewport({ ratio: 1 });
    await expect(page.locator('[data-test-id="bar-tab-accounts"]')).toHaveCount(
        1
    );
    await expect(page.getByTestId('bar-tab-accounts')).not.toHaveClass(
        /is-overflowing/
    );
    await expect(
        page.locator('.rail-scroller [data-test-id="bar-tab-accounts"]')
    ).toHaveCount(0);
    await expect(
        panneau(page).locator('.rail-more-link', { hasText: 'Comptes' })
    ).toHaveCount(0);
}

/** Le compte ajouté, l'app en français, sur la page des films du compte. */
async function preparer(page: Page): Promise<void> {
    await addXtreamPortal(page, COMPTE);
    await page.evaluate((cle) => localStorage.setItem(cle, 'fr'), LANGUE);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
    await expect(onglets(page).first()).toBeVisible();
}

// The app's templates mark their elements with `data-test-id` (like
// m3u-epg-import, playlist-editor and server-settings).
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

test('@barre la barre du haut : ses écrans, « ⋯ » à la souris et au clavier, « Playlists M3U », la fenêtre étroite, le téléphone', async ({
    page,
}) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1600, height: 900 });
    await preparer(page);

    await test.step('une seule barre en haut : « Aurora », les écrans écrits, la roue au bout', async () => {
        const barre = await boite(page.locator('.app-rail'));
        expect(barre.x).toBe(0);
        expect(barre.y).toBe(0);
        expect(barre.width).toBe(1600);
        expect(barre.height).toBe(90);

        // Dans l'ordre de l'ancienne : le nom, les écrans, la loupe (l'en-tête de
        // la page, posé dans la barre), « ⋯ », la roue.
        const ordre = await page
            .locator('.app-rail')
            .evaluate((rail) =>
                [...rail.children].map(
                    (e) =>
                        e.getAttribute('data-test-id') ||
                        e.tagName
                            .toLowerCase()
                            .replace(/^app-workspace-shell-/, '') ||
                        ''
                )
            );
        expect(ordre[0]).toBe('bar-brand');
        expect(ordre[1]).toBe('nav');
        expect(ordre).toContain('header');
        expect(ordre.at(-1)).toBe('bar-settings');
        await expect(page.getByTestId('bar-brand')).toHaveText('Aurora');
        await expect(page.locator('.app-rail .search-loupe')).toBeVisible();

        // Chaque écran écrit, sans icône, dans l'ordre de l'ancienne ; tout tient.
        await expect(onglets(page)).toHaveText(ECRANS_WEB);
        for (const onglet of await onglets(page).all()) {
            await expect(onglet).toBeVisible();
            await expect(onglet.locator('mat-icon')).toHaveCount(0);
        }
        await expect(page.locator('.bar-tab.is-overflowing')).toHaveCount(0);
        await expect(page.getByText('Guide TV', { exact: true })).toHaveCount(
            0
        );

        // L'écran ouvert (les films du compte) : marqué, et seul à l'être.
        const actif = page.locator('.bar-tab[aria-current="page"]');
        await expect(actif).toHaveCount(1);
        await expect(actif).toHaveText('Films');
        await expect(actif.locator('.bar-pastille')).toHaveCount(1);

        // « Comptes » finit la barre, juste après le cadre, entier ; « Playlists
        // M3U » n'y est plus (3B-COMPTES-VISIBLE).
        await comptesEntier(page);
        await expect(page.locator('.rail-pinned').getByRole('link')).toHaveText(
            'Comptes'
        );
        await expect(
            page.locator('.app-rail .bar-tab', { hasText: 'Playlists M3U' })
        ).toHaveCount(0);

        // La barre d'IPTVnator est partie : ni « Tableau de bord » ni « Sources »,
        // ni son « + », son sélecteur de compte ou son bouton clavier en vue.
        await expect(
            page.getByRole('link', { name: 'Tableau de bord', exact: true })
        ).toHaveCount(0);
        await expect(
            page.getByRole('link', { name: 'Sources', exact: true })
        ).toHaveCount(0);
        await expect(
            page.getByRole('button', { name: 'Ajouter une source' })
        ).toHaveCount(0);
        await expect(page.getByTestId('playlist-switcher-trigger')).toHaveCount(
            0
        );
        await expect(
            page.getByRole('button', { name: 'Ouvrir les raccourcis clavier' })
        ).toHaveCount(0);
    });

    await test.step('un écran s’allume dès l’appui de la souris ; glissé ailleurs, rien ne s’ouvre', async () => {
        // 5-ONGLET-ALLUME-DES-L-APPUI-F3 : la page part au clic, sans attendre
        // que l'onglet s'allume. L'écran ouvert, lui, reste Films.
        const films = page.getByTestId('bar-tab-movies');
        const series = page.getByTestId('bar-tab-series');
        await series.hover();
        await page.mouse.down();
        await expect(series).toHaveClass(/is-active/);
        await expect(films).not.toHaveClass(/is-active/);
        await expect(films).toHaveAttribute('aria-current', 'page');

        // Le lien part avec la souris : le navigateur annule l'appui.
        await page.mouse.move(800, 500, { steps: 5 });
        await expect(films).toHaveClass(/is-active/);
        await expect(series).not.toHaveClass(/is-active/);
        await page.mouse.up();
        await expect(page).toHaveURL(ADRESSES['Films']);

        // Enfoncé le temps d'un vrai clic, relâché sur place : il s'ouvre.
        await series.click({ delay: 80 });
        await expect(page).toHaveURL(ADRESSES['Séries']);
        await expect(series).toHaveAttribute('aria-current', 'page');
        await films.click({ delay: 80 });
        await expect(page).toHaveURL(ADRESSES['Films']);
        await expect(films).toHaveAttribute('aria-current', 'page');
    });

    await test.step('Ctrl+K n’ouvre plus rien', async () => {
        // La palette de commandes est partie de l'app avec sa touche (Hugo,
        // 14 déc. 2026 à 13:28, C546 : « De commande, on peut le supprimer
        // aussi » — 3R-PALETTE-CTRL-K-SUPPRIMER-F1) ; R3 (29 nov. 2026 à 20:42,
        // « Je veux pas qu'on retombe par pur hasard dessus ») en avait déjà ôté
        // les portes parties de « ⋯ ». Ctrl+K et Cmd+K restent à la page : nul
        // ne les retient (`defaultPrevented`, lu après tous les écouteurs).
        await page.evaluate(() => {
            const ici = window as unknown as { touchesK: boolean[] };
            ici.touchesK = [];
            window.addEventListener('keydown', (event) => {
                if (event.key.toLowerCase() === 'k') {
                    ici.touchesK.push(event.defaultPrevented);
                }
            });
        });
        const adresse = page.url();
        for (const touche of ['Control+k', 'Meta+k']) {
            await page.keyboard.press(touche);
            // Une touche qui agit le fait en une image ou deux.
            await page.waitForTimeout(300);
            await expect(
                page.locator('.workspace-command-palette-overlay'),
                touche
            ).toHaveCount(0);
            await expect(
                page.locator('mat-dialog-container'),
                touche
            ).toHaveCount(0);
            expect(page.url(), touche).toBe(adresse);
        }
        expect(
            await page.evaluate(
                () => (window as unknown as { touchesK: boolean[] }).touchesK
            )
        ).toEqual([false, false]);
    });

    await test.step('« ⋯ » ne garde que des écrans : ni raccourcis, ni compte, ni ajout, ni recherches', async () => {
        await plus(page).click();
        await expect(panneau(page)).toBeVisible();
        // R3 (Hugo, 29 nov. 2026 à 20:15, 20:42 et 20:48 ; C206 a, C215 a) : en
        // partent « Ajouter une source », « Recherche avancée », « Récemment
        // ajoutés », « Recherche globale » et le compte en tête ; puis
        // « Raccourcis clavier » (18 déc. 2026 à 23:19). Restent les écrans qui
        // débordent (aucun à 1600 px) et « Playlists M3U », qui vit là (Hugo,
        // 3 déc. 2026 à 11:47).
        const liens = panneau(page).locator('.rail-more-link');
        await expect(liens).toHaveCount(1);
        await expect(liens.first()).toHaveAccessibleName('Playlists M3U');
        await expect(
            page.locator(
                '[data-test-id="playlist-switcher-trigger"], app-playlist-switcher, app-playlist-switcher-panel'
            )
        ).toHaveCount(0);
        for (const parti of [
            'Ajouter une source',
            'Recherche avancée',
            'Récemment ajoutés',
            'Recherche globale',
            'Raccourcis clavier',
        ]) {
            await expect(panneau(page).getByText(parti), parti).toHaveCount(0);
        }
        await page.keyboard.press('Escape');
        await expect(panneau(page)).toBeHidden();
    });

    await test.step('la barre ne défile jamais : les premiers écrans restent à leur place', async () => {
        await page.setViewportSize(ETROITE);
        await expect(page.locator('.bar-tab.is-overflowing')).not.toHaveCount(
            0
        );
        const premier = onglets(page).first();
        await expect(premier).toBeVisible();
        const avant = await boite(premier);

        // Une barre qui défile (un lien amené à l'écran, la recherche dans la
        // page, un outil qui clique) poussait les premiers écrans hors du cadre,
        // donc dans « Plus », pour de bon (e2e Electron activity-sync, 17 nov.
        // 2026 à 06:24).
        const defile = await page.evaluate(() => {
            const cadre = document.querySelector<HTMLElement>('.rail-scroller');
            const barre = document.querySelector<HTMLElement>('.app-rail');
            // Le dernier écran du cadre (« Comptes », épinglé après lui, tient
            // toujours).
            const liens = document.querySelectorAll<HTMLElement>(
                '.rail-scroller .bar-tab'
            );
            if (!cadre || !barre || liens.length === 0) return null;
            cadre.scrollLeft = 10_000;
            liens[liens.length - 1].scrollIntoView({ inline: 'end' });
            return { cadre: cadre.scrollLeft, barre: barre.scrollLeft };
        });
        expect(defile).toEqual({ cadre: 0, barre: 0 });
        await expect(premier).toBeVisible();
        await expect(premier).not.toHaveClass(/is-overflowing/);
        const apres = await boite(premier);
        expect(apres.x).toBe(avant.x);
    });

    /**
     * 4-23 (l'idée 29, D602 de l'ancien Aurora) : « ⋯ » ouvert, ↓ va à son
     * premier écran ; dedans, ↓ ↑ Début Fin vont d'une entrée à l'autre sans en
     * sortir, jusqu'à la dernière, « Playlists M3U ».
     */
    await test.step('au clavier, ↓ ↑ Début Fin parcourent « ⋯ » ouvert sans en sortir', async () => {
        await page.setViewportSize(ETROITE);
        const caches = page.locator('.bar-tab.is-overflowing');
        await expect(caches).not.toHaveCount(0);
        const premier = (await caches.allTextContents())[0].trim();

        // Fermé, ↓ ne l'ouvre pas : le clavier reste sur « ⋯ ».
        await plus(page).focus();
        await page.keyboard.press('ArrowDown');
        await expect(panneau(page)).toBeHidden();
        await expect(plus(page)).toBeFocused();

        // Ouvert au clavier, comme sans souris.
        await page.keyboard.press('Enter');
        await expect(panneau(page)).toBeVisible();
        const entrees = panneau(page).locator('a.rail-more-link[href]');
        const n = await entrees.count();
        expect(n).toBeGreaterThanOrEqual(2);
        await expect(entrees.last()).toHaveAccessibleName('Playlists M3U');

        const pas: [string, number][] = [
            ['ArrowDown', 0],
            ['ArrowDown', 1],
            ['End', n - 1],
            ['ArrowDown', n - 1],
            ['ArrowUp', n - 2],
            ['Home', 0],
            ['ArrowUp', 0],
        ];
        for (const [touche, rang] of pas) {
            await page.keyboard.press(touche);
            await expect(entrees.nth(rang)).toBeFocused();
        }
        await expect(panneau(page)).toBeVisible();

        // Entrée ouvre l'écran visé, et la liste se ferme.
        await page.keyboard.press('Enter');
        await expect(panneau(page)).toBeHidden();
        await expect(page).toHaveURL(ADRESSES[premier]);

        // Rouvert, puis Échap : le clavier revient à « ⋯ ».
        await plus(page).focus();
        await page.keyboard.press('Enter');
        await expect(panneau(page)).toBeVisible();
        await page.keyboard.press('ArrowDown');
        await expect(entrees.first()).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(panneau(page)).toBeHidden();
        await expect(plus(page)).toBeFocused();
    });

    await test.step('« Playlists M3U » sous « ⋯ » ouvre les sources M3U, « Comptes » reste dans la barre', async () => {
        await page.setViewportSize({ width: 1600, height: 900 });
        await comptesEntier(page);

        // « ⋯ » → « Playlists M3U » : la page Sources, filtrée M3U ; la liste se
        // ferme, « ⋯ » se marque ouvert, « Comptes » non (3B-COMPTES-VISIBLE).
        await plus(page).click();
        await expect(panneau(page)).toBeVisible();
        await panneau(page)
            .getByRole('link', { name: 'Playlists M3U', exact: true })
            .click();
        await expect(panneau(page)).toBeHidden();
        await expect(page).toHaveURL(/\/workspace\/sources/);
        await expect(page.locator('.sources-page')).toHaveClass(
            /sources-page--m3u/
        );
        await expect(plus(page)).toHaveClass(/is-active/);
        await expect(page.getByTestId('bar-tab-accounts')).not.toHaveAttribute(
            'aria-current',
            'page'
        );
        await comptesEntier(page);

        // « Comptes » : la même page, sans le filtre, et lui marqué ouvert.
        await page.getByTestId('bar-tab-accounts').click();
        await expect(page.locator('.sources-page')).not.toHaveClass(
            /sources-page--m3u/
        );
        await expect(page.getByTestId('bar-tab-accounts')).toHaveAttribute(
            'aria-current',
            'page'
        );
        await expect(plus(page)).not.toHaveClass(/is-active/);

        // Ouverte et fermée plusieurs fois, « ⋯ » ne double rien.
        for (let tour = 0; tour < 3; tour++) {
            await plus(page).click();
            await expect(panneau(page)).toBeVisible();
            await expect(
                panneau(page).getByRole('link', {
                    name: 'Playlists M3U',
                    exact: true,
                })
            ).toHaveCount(1);
            await page.keyboard.press('Escape');
            await expect(panneau(page)).toBeHidden();
        }
        await expect(page.getByTestId('bar-tab-accounts')).toHaveCount(1);
    });

    await test.step('ce qui ne tient pas passe dans « ⋯ », et en revient', async () => {
        await page.setViewportSize(ETROITE);

        const caches = page.locator('.bar-tab.is-overflowing');
        // The bar measures itself after the resize (ResizeObserver): wait for it.
        await expect(caches).not.toHaveCount(0);
        const nCaches = await caches.count();
        expect(nCaches).toBeGreaterThan(0);
        // Les derniers écrans du cadre partent les premiers : l'ordre de la barre
        // reste ; « Comptes » ne part jamais.
        const nomsCaches = (await caches.allTextContents()).map((t) =>
            t.trim()
        );
        expect(nomsCaches).toEqual(ECRANS_DU_CADRE.slice(-nCaches));

        // Les écrans restés dans la barre y tiennent en entier ; les autres ne se
        // voient pas et ne prennent pas le clavier.
        const cadre = await boite(page.locator('.rail-scroller'));
        for (const onglet of await page
            .locator('.rail-scroller .bar-tab:not(.is-overflowing)')
            .all()) {
            const b = await boite(onglet);
            expect(b.x).toBeGreaterThanOrEqual(cadre.x - 0.5);
            expect(b.x + b.width).toBeLessThanOrEqual(
                cadre.x + cadre.width + 0.5
            );
        }
        await expect(caches.first()).toBeHidden();
        // « Comptes » reste, entier, juste après le cadre (3B-COMPTES-VISIBLE).
        await comptesEntier(page);
        const comptes = await boite(page.getByTestId('bar-tab-accounts'));
        expect(comptes.x).toBeGreaterThanOrEqual(cadre.x + cadre.width - 0.5);

        // « ⋯ » les liste d'abord, dans l'ordre, sous son bouton.
        await plus(page).click();
        await expect(panneau(page)).toBeVisible();
        const liens = panneau(page).locator('a.rail-more-link');
        const noms = await liens.evaluateAll((els) =>
            els.map((e) => e.querySelector('span')?.textContent?.trim())
        );
        expect(noms.slice(0, nCaches)).toEqual(nomsCaches);
        // Puis « Playlists M3U », qui vit là.
        expect(noms[nCaches]).toBe('Playlists M3U');
        const bPlus = await boite(plus(page));
        const bPanneau = await boite(panneau(page));
        expect(bPanneau.y).toBeGreaterThanOrEqual(bPlus.y + bPlus.height);
        expect(bPanneau.x + bPanneau.width).toBeLessThanOrEqual(ETROITE.width);

        // Échap le ferme.
        await page.keyboard.press('Escape');
        await expect(panneau(page)).toBeHidden();

        // Un écran choisi dans la liste s'ouvre, la liste se ferme, et « ⋯ » se
        // marque ouvert.
        await plus(page).click();
        await liens.nth(nCaches - 1).click();
        await expect(panneau(page)).toBeHidden();
        await expect(page).toHaveURL(ADRESSES[nomsCaches[nCaches - 1]]);
        await expect(page.locator('.bar-tab[aria-current="page"]')).toHaveText(
            nomsCaches[nCaches - 1]
        );
        await expect(plus(page)).toHaveClass(/is-active/);

        // La fenêtre rouverte en grand : tout revient dans la barre.
        await page.setViewportSize({ width: 1600, height: 900 });
        await expect(page.locator('.bar-tab.is-overflowing')).toHaveCount(0);
        await expect(plus(page)).not.toHaveClass(/is-active/);
    });

    await test.step('au téléphone, les écrans sur une ligne, l’en-tête dessous', async () => {
        // De nouveau sur les films du compte.
        await onglets(page).filter({ hasText: 'Films' }).click();
        await page.waitForURL(ADRESSES['Films']);
        await page.setViewportSize({ width: 390, height: 844 });

        await expect(page.getByTestId('bar-brand')).toBeHidden();
        const cadre = await boite(page.locator('.rail-scroller'));
        const premier = await boite(onglets(page).first());
        // Les écrans tiennent en hauteur dans leur cadre (avec trop de marge,
        // tous passaient dans « Plus » : relevé du 17 nov. 2026, 05:10).
        expect(premier.height).toBeLessThanOrEqual(cadre.height);
        await expect(
            page.locator('.rail-scroller .bar-tab:not(.is-overflowing)')
        ).not.toHaveCount(0);
        await expect(plus(page)).toBeVisible();
        await expect(page.getByTestId('bar-settings')).toBeVisible();

        // « ⋯ » et la roue restent sur la ligne des écrans, l'en-tête seul dessous :
        // deux lignes, jamais trois (à 135 px, le guide du Direct perdait 15 px à
        // 568 × 320 ; les deux barres d'IPTVnator faisaient 108 px, 52 + 56).
        for (const [width, height] of [
            [390, 844],
            [568, 320],
            [320, 568],
        ]) {
            await page.setViewportSize({ width, height });
            await expect
                .poll(async () => (await boite(plus(page))).y)
                .toBeCloseTo(
                    (await boite(page.locator('.rail-scroller'))).y,
                    0
                );
            const ligne = await boite(page.locator('.rail-scroller'));
            for (const bouton of [
                plus(page),
                page.getByTestId('bar-settings'),
            ]) {
                const b = await boite(bouton);
                expect(b.y).toBeCloseTo(ligne.y, 0);
                expect(b.x + b.width).toBeLessThanOrEqual(width + 0.5);
            }
            // « Comptes », entier, sur la ligne des écrans, avant « ⋯ »
            // (3B-COMPTES-VISIBLE) — jusqu'à 320 px, la plus étroite.
            await comptesEntier(page);
            const comptes = await boite(page.getByTestId('bar-tab-accounts'));
            expect(comptes.y).toBeGreaterThanOrEqual(ligne.y - 0.5);
            expect(comptes.y + comptes.height).toBeLessThanOrEqual(
                ligne.y + ligne.height + 0.5
            );
            expect(comptes.x + comptes.width).toBeLessThanOrEqual(
                (await boite(plus(page))).x + 0.5
            );
            const enTete = await boite(
                page.locator('app-workspace-shell-header')
            );
            expect(enTete.y).toBeGreaterThanOrEqual(
                ligne.y + ligne.height - 0.5
            );
            expect(
                (await boite(page.locator('.app-rail'))).height
            ).toBeLessThan(108);
        }
    });
});
