import type { APIRequestContext, Locator, Page, Route } from '@playwright/test';
import { pictureForCase } from './case-picture.helpers';
import { setSwitch } from './e2e-helpers';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { importFini } from './telephone-import.fixture';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * Les maquettes du téléphone, Films (T-CATALOGUE, 3R-TEL-FILMS) : sur un
 * téléphone tenu debout, Films s'ouvre sur sa vitrine, comme l'Accueil, avec
 * les ajouts les plus récents de CE compte, lus dans le compte (la base du
 * catalogue n'existe que dans l'app du PC) ; dans le navigateur d'un PC, Films
 * s’ouvre sur son titre, sans vitrine (Hugo, 7 déc. 2026 à 19:53, #2170 :
 * « fait les autres ecrans de telephone »).
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium --grep @telephone`.
 */

const LANGUE = 'iptvnator:preferred-language';
const COMPTE = { username: 'marketing', password: 'marketing' };
const TELEPHONE = { width: 390, height: 844 };
/** Le nom de chaque carte de la grille. */
const TITRES =
    'app-grid-list.grid-list--aurora .grid-list__grid > mat-card .title';
/**
 * Où la vitrine prend ses 5 titres (pickCatalogHeroSources) : les plus récents
 * avec une image d'abord, puis ceux que l'Accueil montre déjà (5 au plus) —
 * chaque carte est donc parmi les 10 films avec image les plus récents.
 */
const PREMIERS = 10;

/** Les films du compte qui ont une image, du plus récent au plus ancien. */
async function filmsAvecImageLesPlusRecents(
    request: APIRequestContext
): Promise<string[]> {
    const acces = `username=${COMPTE.username}&password=${COMPTE.password}`;
    const films = (await (
        await request.get(
            `${MOCK_SERVER}/player_api.php?${acces}&action=get_vod_streams`
        )
    ).json()) as Array<{ name: string; added?: string; stream_icon?: string }>;
    const avecImage = films
        .map((film, rang) => ({ film, rang }))
        .filter(({ film }) => Boolean(film.stream_icon));
    // Sans assez de films, l'essai ne distinguerait rien.
    expect(avecImage.length).toBeGreaterThan(PREMIERS);
    return avecImage
        .sort(
            (a, b) =>
                Number(b.film.added ?? 0) - Number(a.film.added ?? 0) ||
                a.rang - b.rang
        )
        .map(({ film }) => film.name);
}

/**
 * Le doigt posé 0,9 s au même endroit, puis levé : l'appui long que Chromium
 * reconnaît lui-même, pas un `contextmenu` fabriqué. Par la souris changée en
 * doigt, le mode téléphone des outils de développement : un toucher injecté
 * (`Input.dispatchTouchEvent`, donc `page.touchscreen`) n'a jamais d'appui
 * long, Chromium y met un délai sans fin (touch_emulator_impl.cc), et
 * `Input.synthesizeTapGesture` n'en a pas donné non plus.
 *
 * Rouge ici : le geste n'est pas arrivé à la page ; rouge après : c'est l'app.
 */
async function doigtAppuye(page: Page, x: number, y: number): Promise<void> {
    await page.evaluate(() => {
        delete document.documentElement.dataset['appuiLong'];
        window.addEventListener(
            'contextmenu',
            () => {
                document.documentElement.dataset['appuiLong'] = 'oui';
            },
            { capture: true, once: true }
        );
    });
    const cdp = await page.context().newCDPSession(page);
    const doigt = {
        x: Math.round(x),
        y: Math.round(y),
        button: 'left',
        clickCount: 1,
    } as const;
    try {
        await cdp.send('Emulation.setEmitTouchEventsForMouse', {
            enabled: true,
            configuration: 'mobile',
        });
        await cdp.send('Input.emulateTouchFromMouseEvent', {
            type: 'mousePressed',
            ...doigt,
        });
        await new Promise((fini) => setTimeout(fini, 900));
        await cdp.send('Input.emulateTouchFromMouseEvent', {
            type: 'mouseReleased',
            ...doigt,
        });
        await expect(
            page.locator('html'),
            "Chromium envoie l'appui long à la page"
        ).toHaveAttribute('data-appui-long', 'oui');
    } finally {
        await cdp.send('Emulation.setEmitTouchEventsForMouse', {
            enabled: false,
        });
        await cdp.detach();
    }
}

/** L'image de l'écran, gardée avec l'essai. */
async function image(page: Page, nom: string): Promise<void> {
    const path = test.info().outputPath(`${nom}.png`);
    await page.screenshot({ path, animations: 'disabled' });
}

/** Le compte ajouté (Films s'ouvre), l'app en français, Films relu. */
async function ouvrirFilms(page: Page): Promise<void> {
    await addXtreamPortal(page, COMPTE);
    await page.evaluate((langue) => localStorage.setItem(langue, 'fr'), LANGUE);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
}

/**
 * Le Retour d'Android quand une feuille est ouverte : le système demande de
 * fermer (`CloseWatcher`). Au clavier, la même demande est Échap, donnée ici
 * sans que la page voie la touche : seule la demande compte.
 * (`page.goBack()` recule dans l'historique, ce que ce Retour ne fait plus.)
 */
async function demanderDeFermer(page: Page): Promise<void> {
    await page.evaluate(() =>
        window.addEventListener(
            'keydown',
            (touche) => touche.stopImmediatePropagation(),
            { capture: true, once: true }
        )
    );
    await page.keyboard.press('Escape');
}

/** Les plateformes que TMDB dit en France : deux connues, une boutique. */
const PLATEFORMES = [
    { provider_id: 337, provider_name: 'Disney Plus' },
    { provider_id: 2, provider_name: 'Apple TV' },
    { provider_id: 8, provider_name: 'Netflix' },
];
/**
 * Ce que Netflix a en France, du plus populaire au moins populaire, par page
 * de TMDB : des titres du compte, un qu'il n'a pas, et la suite à la page 6,
 * que l'app ne demande qu'après les cinq premières.
 */
const CHEZ_NETFLIX = {
    movie: {
        1: ['Quantum Comet', 'Film que le compte n’a pas', 'Crimson Skylark'],
        6: ['Nova Relay'],
    },
    tv: {
        1: ['Neon Sparrow', 'Série que le compte n’a pas', 'Starfall Academy'],
        6: ['Alley Mask'],
    },
};

/** Un faux TMDB : ses plateformes, et Netflix seul a des titres. */
async function servirPlateformes(page: Page): Promise<void> {
    await page.route('https://api.themoviedb.org/**', (route) => {
        const { pathname, searchParams } = new URL(route.request().url());
        const enFrance = searchParams.get('watch_region') === 'FR';
        if (enFrance && pathname.includes('/watch/providers/'))
            return route.fulfill({ json: { results: PLATEFORMES } });
        if (!enFrance || !pathname.includes('/discover/'))
            return route.fulfill({ json: { results: [] } });

        const genre = pathname.endsWith('/tv') ? 'tv' : 'movie';
        const numero = Number(searchParams.get('page') ?? 1);
        const netflix = (searchParams.get('with_watch_providers') ?? '')
            .split('|')
            .includes('8');
        const pages: Record<number, string[]> = CHEZ_NETFLIX[genre];
        return route.fulfill({
            json: {
                page: numero,
                total_pages: netflix ? 6 : 1,
                results: ((netflix && pages[numero]) || []).map(
                    (titre, rang) => ({
                        id: numero * 100 + rang,
                        [genre === 'tv' ? 'name' : 'title']: titre,
                    })
                ),
            },
        });
    });
}

/** Le bord des lettres : le titre de la vitrine a sa marge en dedans. */
async function lettresDe(titre: Locator) {
    return titre.evaluate((element) => {
        const texte = document.createRange();
        texte.selectNodeContents(element);
        const { left, right, top, bottom } = texte.getBoundingClientRect();
        return { left, right, top, bottom };
    });
}

/** « Rafraîchir » : sur la ligne du titre, à sa droite, au bord du champ. */
async function surLaLigneDuTitre(page: Page): Promise<void> {
    const bouton = page.getByTestId('catalog-refresh');
    await expect(bouton).toBeVisible();
    await expect(async () => {
        const lettres = await lettresDe(page.locator('h1.catalog-page-title'));
        const boite = await bouton.boundingBox();
        const champ = await page
            .getByTestId('catalog-list-search')
            .boundingBox();
        if (!boite || !champ) throw new Error('« Rafraîchir » ou le champ');
        expect(boite.x - lettres.right).toBeGreaterThanOrEqual(8);
        expect(
            Math.abs(boite.x + boite.width - (champ.x + champ.width))
        ).toBeLessThanOrEqual(1);
        expect(
            Math.abs(
                boite.y + boite.height / 2 - (lettres.top + lettres.bottom) / 2
            )
        ).toBeLessThanOrEqual(6);
    }).toPass({ timeout: 10_000 });
}

/** La rangée des plateformes : sous le titre, sur son bord gauche, sans le toucher. */
async function sousLeTitre(titre: Locator, bouton: Locator): Promise<void> {
    await expect(async () => {
        const lettres = await lettresDe(titre);
        const boite = await bouton.boundingBox();
        expect(Math.abs((boite?.x ?? -99) - lettres.left)).toBeLessThanOrEqual(
            2
        );
        expect((boite?.y ?? 0) - lettres.bottom).toBeGreaterThanOrEqual(8);
    }).toPass({ timeout: 10_000 });
}

/**
 * TMDB allumé dans les Réglages (sur la largeur du PC), l'app toujours en
 * français : les Réglages enregistrés l'emportent sur la langue du démarrage,
 * et « fr » ne s'y enregistre que s'il change. Puis cet écran.
 */
async function allumerTmdb(
    page: Page,
    ecran: { width: number; height: number }
): Promise<void> {
    await page.evaluate((cle) => localStorage.setItem(cle, 'en'), LANGUE);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/workspace/settings/tmdb');
    const enregistrer = page.getByTestId('save-settings');
    await setSwitch(
        page.locator('[data-test-id="tmdb-enabled"] [role="switch"]'),
        true
    );
    await page.getByTestId('tmdb-api-key').fill('fixture-key');
    await enregistrer.click();
    await expect(enregistrer).toBeHidden();
    await page.goto('/workspace/settings/general');
    await page.getByTestId('select-language').click();
    await page.locator('mat-option[data-test-id="fr"]').click();
    await enregistrer.click();
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
    await expect(enregistrer).toBeHidden();
    await page.setViewportSize(ecran);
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

test.describe('@telephone Films au téléphone tenu debout', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({ viewport: TELEPHONE, hasTouch: true, isMobile: true });

    test('Films de haut en bas : la vitrine, les pastilles, tourné, le tri et le visionnage, le doigt appuyé, la page Catégories, puis Séries', async ({
        page,
        request,
    }) => {
        test.setTimeout(200_000);
        await ouvrirFilms(page);

        await test.step('la vitrine du compte : ses cartes, sur ses ajouts les plus récents', async () => {
            const recents = (await filmsAvecImageLesPlusRecents(request)).slice(
                0,
                PREMIERS
            );

            const vitrine = page.locator(
                'lib-catalog-hero lib-dashboard-hero-phone'
            );
            await expect(vitrine).toBeVisible({ timeout: 20_000 });
            const cartes = vitrine.locator('.hero-phone__card');
            await expect.poll(() => cartes.count()).toBeGreaterThanOrEqual(2);

            // Chaque carte est un des 10 films avec image les plus récents du compte.
            const titres = await vitrine
                .locator('.hero-phone__title')
                .allInnerTexts();
            expect(titres.length).toBeGreaterThanOrEqual(2);
            for (const titre of titres) {
                expect(
                    recents.some(
                        (nom) =>
                            nom.includes(titre.trim()) || titre.includes(nom)
                    ),
                    `« ${titre} » parmi les ajouts récents du compte`
                ).toBe(true);
            }

            // Rien ne dépasse de l'écran.
            expect(
                await page.evaluate(() => document.documentElement.scrollWidth)
            ).toBeLessThanOrEqual(TELEPHONE.width);
        });

        // T-CATALOGUE-B (Hugo, 7 déc. 2026 à 21:10, #2184 : « termine aussi toute
        // la maquette du téléphone » ; 21:36, #2188 : l'inutile au téléphone n'y
        // est pas) : sous la vitrine, comme la maquette.
        await test.step('sous la vitrine : titre, nombre, champ, une ligne de pastilles, 3 colonnes', async () => {
            const titre = page.locator('h1.catalog-page-title');
            const nombre = page.getByTestId('catalog-result-count');
            const champ = page.getByTestId('catalog-list-search');
            const outils = page.getByTestId('catalog-toolbar-tools');
            await expect(outils).toBeVisible({ timeout: 20_000 });
            await expect(nombre).toContainText(/\d/);

            // De haut en bas : le titre, le nombre, le champ, les pastilles.
            const boite = async (l: typeof titre) => {
                const b = await l.boundingBox();
                expect(b).not.toBeNull();
                return b as NonNullable<typeof b>;
            };
            const [t, n, c, o] = [
                await boite(titre),
                await boite(nombre),
                await boite(champ),
                await boite(outils),
            ];
            expect(n.y).toBeGreaterThanOrEqual(t.y + t.height - 1);
            expect(c.y).toBeGreaterThanOrEqual(n.y + n.height - 1);
            expect(o.y).toBeGreaterThanOrEqual(c.y + c.height - 1);
            // Le champ sur toute la largeur, 46 px de haut.
            expect(Math.round(c.height)).toBe(46);
            expect(c.width).toBeGreaterThan(TELEPHONE.width - 64);

            // Une seule ligne de pastilles, qui glisse de côté.
            const lignes = await outils.evaluate((boite) => {
                const montres = [...boite.children].filter(
                    (e) => getComputedStyle(e).display !== 'none'
                );
                const milieux = montres.map((e) => {
                    const r = e.getBoundingClientRect();
                    return r.top + r.height / 2;
                });
                return {
                    montres: montres.length,
                    ecart: Math.max(...milieux) - Math.min(...milieux),
                    glisse: getComputedStyle(boite).overflowX,
                };
            });
            expect(lignes.montres).toBeGreaterThanOrEqual(3);
            expect(lignes.ecart).toBeLessThanOrEqual(2);
            expect(lignes.glisse).toBe('auto');
            // Pas ici : « Rafraîchir » (la page que sert le PC ne peut rien
            // demander ; l'app du téléphone l'a, plus bas), et les tailles des
            // affiches.
            await expect(page.getByTestId('catalog-refresh')).toBeHidden();
            await expect(page.getByTestId('catalog-size-toggle')).toBeHidden();

            // La grille : 3 colonnes, la note en haut à droite ; le nom SOUS
            // l'affiche et la langue en bas à droite, comme le PC (4-C265A ; Hugo,
            // 1 déc. 2026 à 12:29, #1496 : « Le choix 265A » — « comme le PC :
            // titre dessous, langue en bas à droite, sur toutes les pages des
            // maquettes »).
            const cartes = page.locator(
                'app-grid-list.grid-list--aurora .grid-list__grid > mat-card'
            );
            await expect.poll(() => cartes.count()).toBeGreaterThanOrEqual(6);
            const grille = await cartes.evaluateAll((liste) =>
                liste.slice(0, 6).map((carte) => {
                    const affiche = carte
                        .querySelector('.card-thumbnail-container')
                        ?.getBoundingClientRect();
                    const nom = carte
                        .querySelector('.title')
                        ?.getBoundingClientRect();
                    const note = carte
                        .querySelector('.rating')
                        ?.getBoundingClientRect();
                    return {
                        gauche: Math.round(carte.getBoundingClientRect().left),
                        nomSousAffiche:
                            !!affiche &&
                            !!nom &&
                            nom.height > 0 &&
                            nom.top >= affiche.bottom - 1,
                        noteEnHautADroite:
                            !note ||
                            (!!affiche &&
                                note.top - affiche.top <= 12 &&
                                affiche.right - note.right <= 12),
                    };
                })
            );
            expect(new Set(grille.map((c) => c.gauche)).size).toBe(3);
            expect(grille.every((c) => c.nomSousAffiche)).toBe(true);
            expect(grille.every((c) => c.noteEnHautADroite)).toBe(true);
            await expect(
                cartes.first().locator('.grid-card-fav-zone')
            ).toBeHidden();

            // Rien ne dépasse de l'écran.
            expect(
                await page.evaluate(() => document.documentElement.scrollWidth)
            ).toBeLessThanOrEqual(TELEPHONE.width);
        });

        // 3R-TEL-VERTICAL-F5 (C411 B) : couché, plus de colonne du PC au
        // téléphone — l'app lui demande de se redresser ; redressé, les
        // pastilles et le tri du téléphone reviennent.
        await test.step('tourné, « Tourne ton téléphone » ; redressé, les pastilles reviennent', async () => {
            const ligne = page.getByTestId('catalog-category-pills');
            await expect(ligne).toBeVisible({ timeout: 20_000 });
            await expect(page.getByTestId('catalog-sort-pill')).toBeVisible();
            const voile = page.locator('app-phone-turn-back');
            await expect(voile).toBeHidden();
            await page.setViewportSize({ width: 844, height: 390 });
            await expect(voile).toBeVisible();
            await page.setViewportSize(TELEPHONE);
            await expect(voile).toBeHidden();
            await expect(ligne).toBeVisible();
            await expect(page.getByTestId('catalog-sort-pill')).toBeVisible();
            await expect(page.getByTestId('catalog-sort-select')).toBeHidden();
        });

        // T-FEUILLES-OUTILS (Hugo, 7 déc. 2026 à 21:10, #2184 : « termine aussi
        // toute la maquette du téléphone ») : le tri et le visionnage en
        // pastilles « icône, valeur, ▾ » (`films.html:34, 191-192`), chacune
        // ouvrant sa feuille du bas (`films.html:39-60`) au lieu des listes du PC.
        await test.step('le tri et le visionnage : deux pastilles, chacune ouvre sa feuille du bas', async () => {
            const cartes = page.locator(
                'app-grid-list.grid-list--aurora .grid-list__grid > mat-card'
            );
            await expect(cartes.first()).toBeVisible({ timeout: 20_000 });
            await importFini(page);

            // Les pastilles à la place des listes, qui restent cachées.
            const tri = page.getByTestId('catalog-sort-pill');
            const vus = page.getByTestId('catalog-watch-pill');
            await expect(tri).toBeVisible();
            await expect(vus).toBeVisible();
            await expect(page.getByTestId('catalog-sort-select')).toBeHidden();
            await expect(page.getByTestId('catalog-watch-select')).toBeHidden();
            await expect(tri).toHaveText(/^\s*Ajouts récents\s*$/);
            await expect(tri).toHaveAttribute(
                'aria-label',
                /^Ordre de tri\s:\sAjouts récents$/
            );
            await expect(vus).toHaveText(/^\s*Tous les films\s*$/);
            await expect(vus).not.toHaveClass(/is-on/);

            // La feuille du tri : collée en bas, sur toute la largeur, sous le
            // voile ; son titre, les 6 tris, le choisi avec son ✓ et le focus.
            const feuille = page.getByTestId('catalog-choice-sheet');
            const lignes = feuille.getByTestId('catalog-choice-row');
            const voile = page.locator(
                '.cdk-overlay-backdrop.catalog-choice-backdrop'
            );
            const premier = (
                await cartes.first().locator('.title').innerText()
            ).trim();
            await tri.tap();
            await expect(feuille).toBeVisible();
            await expect(feuille.locator('h2')).toHaveText('Trier les films');
            await expect(lignes).toHaveText([
                'Ajouts récents',
                'Ajouts anciens',
                'Nom (A→Z)',
                'Nom (Z→A)',
                'Mieux notés',
                'Moins bien notés',
            ]);
            await expect(lignes.first()).toHaveAttribute(
                'aria-current',
                'true'
            );
            await expect(
                feuille.locator('.catalog-choice-sheet__check')
            ).toHaveCount(1);
            await expect(
                lignes.first().locator('.catalog-choice-sheet__check')
            ).toBeVisible();
            await expect(lignes.first()).toBeFocused();
            await expect
                .poll(async () => {
                    const b = await feuille.boundingBox();
                    return b && [b.x, b.width, Math.round(b.y + b.height)];
                })
                .toEqual([0, TELEPHONE.width, TELEPHONE.height]);
            expect(
                (await lignes.first().boundingBox())?.height
            ).toBeGreaterThanOrEqual(53.5);
            await expect(voile).toBeVisible();
            expect(
                await voile.evaluate((e) => getComputedStyle(e).backgroundColor)
            ).toBe('rgba(0, 0, 0, 0.55)');

            // « Nom (A→Z) » : la feuille se ferme, la pastille le dit, la grille
            // est triée par nom (la liste cachée a le même tri).
            await lignes.nth(2).tap();
            await expect(feuille).toHaveCount(0);
            await expect(tri).toHaveText(/^\s*Nom \(A→Z\)\s*$/);
            await expect(page.getByTestId('catalog-sort-select')).toHaveValue(
                'name-asc'
            );
            await expect
                .poll(async () =>
                    (await cartes.first().locator('.title').innerText()).trim()
                )
                .not.toBe(premier);

            // Le voile touché ferme la feuille sans rien changer.
            await tri.tap();
            await expect(feuille).toBeVisible();
            await expect(lignes.nth(2)).toHaveAttribute('aria-current', 'true');
            await page.touchscreen.tap(TELEPHONE.width / 2, 40);
            await expect(feuille).toHaveCount(0);
            await expect(tri).toHaveText(/^\s*Nom \(A→Z\)\s*$/);

            // Le Retour d'Android aussi, et Films reste dessous
            // (3R-TEL-RETOUR-FEUILLE-QUITTE-LA-PAGE-F8).
            const adresse = page.url();
            await tri.tap();
            await expect(feuille).toBeVisible();
            await demanderDeFermer(page);
            await expect(feuille).toHaveCount(0);
            expect(page.url()).toBe(adresse);
            await expect(tri).toHaveText(/^\s*Nom \(A→Z\)\s*$/);

            // La feuille « Montrer » : « Vus » n'en garde aucun (rien n'est vu
            // sur ce compte), la pastille allumée ; « Tous les films » les rend.
            const avant = await cartes.count();
            await vus.tap();
            await expect(feuille.locator('h2')).toHaveText('Montrer');
            await expect(lignes).toHaveText([
                'Tous les films',
                'Non vus',
                'En cours',
                'Vus',
            ]);
            await expect(lignes.first()).toHaveAttribute(
                'aria-current',
                'true'
            );
            await lignes.nth(3).tap();
            await expect(feuille).toHaveCount(0);
            await expect(vus).toHaveText(/^\s*Vus\s*$/);
            await expect(vus).toHaveClass(/is-on/);
            await expect(cartes).toHaveCount(0);
            await vus.tap();
            await expect(lignes.nth(3)).toHaveAttribute('aria-current', 'true');
            await lignes.first().tap();
            await expect(feuille).toHaveCount(0);
            await expect(vus).not.toHaveClass(/is-on/);
            await expect.poll(() => cartes.count()).toBe(avant);

            // Rien ne dépasse de l'écran.
            expect(
                await page.evaluate(() => document.documentElement.scrollWidth)
            ).toBeLessThanOrEqual(TELEPHONE.width);
        });

        // 3R-TEL-REGLAGES-MOTS-SOURIS-F1 : au téléphone, les Réglages disent
        // « Garde le doigt appuyé sur une affiche…, puis « Masquer ce titre » » ;
        // la ligne « réafficher » remet le titre pour les étapes d'après.
        await test.step('le doigt appuyé sur une affiche : son menu, « Masquer ce titre », puis « réafficher »', async () => {
            const carte = page
                .locator(
                    'app-grid-list.grid-list--aurora .grid-list__grid > mat-card'
                )
                .first();
            await carte.scrollIntoViewIfNeeded();
            const nom = (await carte.getAttribute('title')) ?? '';
            expect(nom).not.toBe('');
            const boite = await carte.boundingBox();
            expect(boite).not.toBeNull();
            const b = boite as NonNullable<typeof boite>;
            const adresse = page.url();

            await doigtAppuye(page, b.x + b.width / 2, b.y + b.height / 3);
            const masquer = page.getByTestId('catalog-card-hide');
            await expect(masquer).toBeVisible();
            // Le doigt levé n'a pas ouvert la fiche dessous.
            expect(page.url()).toBe(adresse);

            await masquer.tap();
            const masques = page.getByTestId('catalog-hidden-titles');
            await expect(masques).toHaveText(/1 titre\(s\) masqué\(s\)/);
            await expect(carte).not.toHaveAttribute('title', nom);
            await masques.tap();
            await expect(masques).toHaveCount(0);
            await expect(carte).toHaveAttribute('title', nom);
        });

        // T-CATEGORIES-PASTILLES (Hugo, 7 déc. 2026 à 21:10, #2184 : « termine
        // aussi toute la maquette du téléphone ») : la colonne prête ses
        // catégories à la page, en une ligne de pastilles entre le champ et les
        // outils — « Catégories (N) », « Tout », puis celles de la colonne.
        await test.step('les catégories en pastilles : « Catégories (N) », « Tout », puis la colonne', async () => {
            const acces = `username=${COMPTE.username}&password=${COMPTE.password}`;
            const idsDuCompte = (
                (await (
                    await request.get(
                        `${MOCK_SERVER}/player_api.php?${acces}&action=get_vod_categories`
                    )
                ).json()) as Array<{ category_id: string | number }>
            ).map((categorie) => String(categorie.category_id));
            expect(idsDuCompte.length).toBeGreaterThan(2);

            const champ = page.getByTestId('catalog-list-search');
            const ligne = page.getByTestId('catalog-category-pills');
            const outils = page.getByTestId('catalog-toolbar-tools');
            await expect(ligne).toBeVisible({ timeout: 20_000 });
            // L'import du compte fini : le nombre est là, pas « Récupération… »
            // (pendant l'import, la page bouge encore sous les mesures).
            const nombre = page.getByTestId('catalog-result-count');
            await expect(nombre).toHaveText(/\d+ résultat/, {
                timeout: 20_000,
            });
            // Les Séries importées aussi : l'écran de chargement, ouvert
            // par-dessus Films pendant qu'elles arrivent, prendrait les touchers.
            await importFini(page);

            // Entre le champ et les outils ; une ligne de 34 px qui glisse. Les
            // trois boîtes lues dans la même image.
            const boite = async (l: typeof ligne) => {
                const b = await l.boundingBox();
                expect(b).not.toBeNull();
                return b as NonNullable<typeof b>;
            };
            await expect(champ).toBeVisible();
            await expect(outils).toBeVisible();
            const [c, l, o] = await page.evaluate(() =>
                [
                    'catalog-list-search',
                    'catalog-category-pills',
                    'catalog-toolbar-tools',
                ].map((id) => {
                    const r = (
                        document.querySelector(
                            `[data-test-id="${id}"]`
                        ) as HTMLElement
                    ).getBoundingClientRect();
                    return { y: r.y, height: r.height };
                })
            );
            expect(l.y).toBeGreaterThanOrEqual(c.y + c.height - 1);
            expect(o.y).toBeGreaterThanOrEqual(l.y + l.height - 1);
            // La place qu'elle prend dans la page : ses 7 px pour le doigt, en
            // haut et en bas, ses marges les rendent.
            const rendu = await ligne.evaluate((e) => {
                const { marginTop, marginBottom } = getComputedStyle(e);
                return parseFloat(marginTop) + parseFloat(marginBottom);
            });
            expect(l.height + rendu).toBeLessThanOrEqual(40);
            expect(
                await ligne.evaluate((e) => getComputedStyle(e).overflowX)
            ).toBe('auto');

            // « Catégories (N) », puis « Tout » choisi, puis les catégories du
            // compte (des objets distincts, chacun une catégorie du compte).
            const pastilles = ligne.getByTestId('catalog-category-pill');
            await expect.poll(() => pastilles.count()).toBeGreaterThan(2);
            const ids = await pastilles.evaluateAll((liste) =>
                liste.map((p) => p.getAttribute('data-category-id'))
            );
            expect(ids[0]).toBe('');
            const categories = ids.slice(1);
            expect(new Set(categories).size).toBe(categories.length);
            for (const id of categories) {
                expect(idsDuCompte).toContain(id);
            }
            const liste = page.getByTestId('catalog-category-pills-all-list');
            await expect(liste).toHaveText(`Catégories (${categories.length})`);
            expect((await boite(liste)).x).toBeLessThan(
                (await boite(pastilles.first())).x
            );
            await expect(pastilles.first()).toHaveText('Tout');
            await expect(pastilles.first()).toHaveAttribute(
                'aria-pressed',
                'true'
            );
            await expect(page.getByTestId('catalog-result-scope')).toHaveText(
                '· Tout'
            );
            // La gestion quitte les outils : « Catégories (N) » l'ouvre.
            await expect(
                page.getByTestId('catalog-manage-categories')
            ).toBeHidden();

            // Une catégorie touchée : choisie, son nom après le nombre, la grille
            // filtrée ; « Tout » revient à tout.
            const total = await nombre.innerText();
            const autre = pastilles.nth(2);
            const nom = (await autre.innerText()).trim();
            await autre.tap();
            await expect(autre).toHaveAttribute('aria-pressed', 'true');
            await expect(pastilles.first()).toHaveAttribute(
                'aria-pressed',
                'false'
            );
            await expect(page.getByTestId('catalog-result-scope')).toHaveText(
                `· ${nom}`
            );
            await expect(nombre).not.toHaveText(total);
            // Re-touchée, elle reste choisie.
            await autre.tap();
            await expect(autre).toHaveAttribute('aria-pressed', 'true');
            await pastilles.first().tap();
            await expect(pastilles.first()).toHaveAttribute(
                'aria-pressed',
                'true'
            );
            await expect(page.getByTestId('catalog-result-scope')).toHaveText(
                '· Tout'
            );
            await expect(nombre).toHaveText(total);

            // Rien ne dépasse de l'écran.
            expect(
                await page.evaluate(() => document.documentElement.scrollWidth)
            ).toBeLessThanOrEqual(TELEPHONE.width);
        });

        // DEFAUT-TELEPHONE-CATEGORIES-PAGE-EN-TROP-F1 (Hugo, 29 déc. 2026 à
        // 16:17 : « pour serie et film j'ai un truc qui me derange quand je fais
        // categorie il me donne pas direct les trucs a enleve il me met une page
        // que je m'en fou completement ») : « Catégories (N) » ouvre d'un coup
        // « Catégories à afficher », comme le bouton du PC. La page de la colonne
        // reste au Direct (aurora-telephone-direct-lecteur.e2e.ts).
        await test.step('« Catégories (N) » ouvre d’un coup « Catégories à afficher », sans page devant', async () => {
            const acces = `username=${COMPTE.username}&password=${COMPTE.password}`;
            const idsDuCompte = (
                (await (
                    await request.get(
                        `${MOCK_SERVER}/player_api.php?${acces}&action=get_vod_categories`
                    )
                ).json()) as Array<{ category_id: string | number }>
            ).map((categorie) => String(categorie.category_id));

            const liste = page.getByTestId('catalog-category-pills-all-list');
            await expect(liste).toBeVisible({ timeout: 20_000 });
            // L'import du compte fini : sinon l'écran de chargement, ouvert
            // par-dessus Films pendant que les Séries arrivent, prend le toucher
            // (rouge 1 fois sur 2, 8 déc. 2026).
            await importFini(page);
            // Éteint tant que les titres ne sont pas comptés, comme au PC.
            await expect(liste).toBeEnabled({ timeout: 20_000 });
            const adresse = page.url();
            await liste.tap();
            const dialogue = page.locator('app-category-management-dialog');
            const lignes = dialogue.locator('.category-item');
            await expect(dialogue).toContainText('Catégories à afficher');
            await expect.poll(() => lignes.count()).toBeGreaterThan(2);
            await expect(
                page.locator('app-workspace-shell-context-sidebar')
            ).not.toHaveClass(/drawer-open/);
            // La fenêtre n'a rien à faire défiler sous la boîte, qui ne le lui
            // demande plus (dialog-size.ts).
            expect(
                await page.evaluate(
                    () => document.documentElement.scrollHeight - innerHeight
                )
            ).toBeLessThanOrEqual(0);
            // La barre du haut n'a plus de bouton vers la page.
            await expect(page.getByTestId('context-drawer-toggle')).toHaveCount(
                0
            );

            // Des catégories distinctes du compte, la boîte entière à l'écran.
            const ids = await lignes.evaluateAll((liste) =>
                liste.map((l) => l.getAttribute('data-category-id') ?? '')
            );
            expect(new Set(ids).size).toBe(ids.length);
            for (const id of ids) {
                expect(idsDuCompte).toContain(id);
            }
            const cadre = await dialogue.boundingBox();
            expect(cadre?.x ?? -1).toBeGreaterThanOrEqual(0);
            expect((cadre?.x ?? 0) + (cadre?.width ?? 0)).toBeLessThanOrEqual(
                TELEPHONE.width
            );

            // Le Retour d'Android la ferme, et rien d'autre ; la barre du bas
            // sert aussitôt : Séries, d'un toucher. Le curseur était dans sa
            // case de recherche : il n'en reste rien dans la page, sinon Chrome
            // recalcule sa place à chaque image qui bouge (forgotten-caret.ts).
            await dialogue.locator('input[type="search"]').focus();
            await demanderDeFermer(page);
            await expect(dialogue).toHaveCount(0);
            expect(page.url()).toBe(adresse);
            // La page est « user-select: none » : une sélection peut s'y dire
            // « None » et y être. « text » remis un instant, elle se montre.
            const reste = await page.evaluate(() => {
                const styles = [document.documentElement, document.body].map(
                    (e) => e.style
                );
                styles.forEach((s) => (s.userSelect = 'text'));
                const type = getSelection()?.type;
                styles.forEach((s) => (s.userSelect = ''));
                return type;
            });
            expect(reste, 'rien du curseur de la boîte').toBe('None');
            await page.getByTestId('bottom-tab-series').tap();
            await expect(page).toHaveURL(/\/series/);
        });

        await test.step('Séries : sa feuille du tri, sans visionnage, et sa boîte « Catégories à afficher »', async () => {
            const tri = page.getByTestId('catalog-sort-pill');
            const vus = page.getByTestId('catalog-watch-pill');
            const feuille = page.getByTestId('catalog-choice-sheet');
            const lignes = feuille.getByTestId('catalog-choice-row');
            // Séries : sa feuille « Trier les séries », sans pastille de
            // visionnage (le filtre n'existe que pour les films).
            await expect(tri).toBeVisible({ timeout: 20_000 });
            await expect(vus).toHaveCount(0);
            await tri.tap();
            await expect(feuille.locator('h2')).toHaveText('Trier les séries');
            await expect(lignes).toHaveCount(6);
            await page.touchscreen.tap(TELEPHONE.width / 2, 40);
            await expect(feuille).toHaveCount(0);

            // Séries a les mêmes : ses pastilles, et la même boîte, sur ses
            // catégories à elle.
            const listeSeries = page.getByTestId(
                'catalog-category-pills-all-list'
            );
            await expect(listeSeries).toBeEnabled({ timeout: 20_000 });
            const pastilles = (
                await page
                    .getByTestId('catalog-category-pill')
                    .evaluateAll((liste) =>
                        liste.map(
                            (p) => p.getAttribute('data-category-id') ?? ''
                        )
                    )
            ).slice(1);
            expect(pastilles.length).toBeGreaterThan(0);
            await listeSeries.tap();
            const dialogue = page.locator('app-category-management-dialog');
            await expect(dialogue).toContainText('Catégories à afficher');
            for (const id of pastilles) {
                await expect(
                    dialogue.locator(`.category-item[data-category-id="${id}"]`)
                ).toHaveCount(1);
            }
            await dialogue.locator('button[mat-button]').tap();
            await expect(dialogue).toHaveCount(0);
        });

        // Idée 65 (Hugo, 22 déc. 2026, #2548 : « Films et séries par
        // plateforme ») : une pastille et sa feuille ; « Netflix » ne garde que
        // ce que le compte a, le plus populaire d'abord.
        await test.step('Séries : la pastille « Plateforme », Netflix dans l’ordre de TMDB, puis « Toutes »', async () => {
            const series = page.url();
            // Sans TMDB, aucune plateforme.
            const pastille = page.getByTestId('catalog-platform-pill');
            await expect(pastille).toHaveCount(0);
            await servirPlateformes(page);
            await allumerTmdb(page, TELEPHONE);
            await page.goto(series);
            const tri = page.getByTestId('catalog-sort-pill');
            const titres = page.locator(TITRES);
            await expect(pastille).toBeVisible({ timeout: 20_000 });
            await expect(titres.first()).toBeVisible({ timeout: 20_000 });
            await importFini(page);
            // Leur texte entier : `innerText` est vide pour une carte que le
            // navigateur n'a pas encore dessinée, sous l'écran.
            const toutes = await titres.allTextContents();
            expect(toutes.length).toBeGreaterThan(3);
            await expect(pastille).toHaveText(/^\s*Plateforme\s*$/);
            await page.screenshot({
                path: test.info().outputPath('plateformes-tel-toutes.png'),
                animations: 'disabled',
            });

            // La feuille : celles que TMDB dit en France, la boutique ôtée.
            const feuille = page.getByTestId('catalog-choice-sheet');
            const lignes = feuille.getByTestId('catalog-choice-row');
            await pastille.tap();
            await expect(lignes).toHaveText(['Toutes', 'Netflix', 'Disney+']);
            await page.screenshot({
                path: test.info().outputPath('plateformes-tel-feuille.png'),
                animations: 'disabled',
            });
            await expect(feuille.locator('h2')).toHaveText('Plateforme');

            // Netflix : ses titres du compte, la 6e page de TMDB comprise,
            // dans son ordre ; plus de tri à choisir.
            await lignes.nth(1).tap();
            await expect(feuille).toHaveCount(0);
            await expect(titres).toHaveText([
                'Neon Sparrow',
                'Starfall Academy',
                'Alley Mask',
            ]);
            await expect(pastille).toHaveText(/^\s*Netflix\s*$/);
            await expect(page.getByTestId('catalog-result-count')).toHaveText(
                /^\s*3 résultat/
            );
            await expect(tri).toBeHidden();
            await page.screenshot({
                path: test.info().outputPath('plateformes-tel-netflix.png'),
                animations: 'disabled',
            });

            // « Toutes » rend la liste d'avant.
            await pastille.tap();
            await expect(lignes.nth(1)).toHaveAttribute('aria-current', 'true');
            await lignes.first().tap();
            await expect(titres).toHaveText(toutes);
            await expect(pastille).toHaveText(/^\s*Plateforme\s*$/);
            await expect(tri).toBeVisible();

            // Sur un grand écran, la même page a la rangée de boutons sous
            // son titre, comme l'app du PC : la vitrine n'est qu'à eux deux.
            await page.setViewportSize({ width: 1440, height: 900 });
            const boutons = page
                .getByTestId('catalog-platforms')
                .getByRole('button');
            await expect(boutons).toHaveText(['Toutes', 'Netflix', 'Disney+']);
            await sousLeTitre(
                page.locator('.catalog-page-title'),
                boutons.first()
            );
            await boutons.nth(1).click();
            await expect(titres).toHaveText([
                'Neon Sparrow',
                'Starfall Academy',
                'Alley Mask',
            ]);
            await image(page, 'plateformes-vitrine-netflix');
        });

        // Hugo, 28 déc. 2026 à 15:28, #3070 : « remet rafraichir dans le tel
        // serie et films stp ». Dans l'app, que son petit serveur dit par
        // `AuroraPhone`, il demande lui-même les listes au fournisseur.
        await test.step('dans l’app, sans PC : « Rafraîchir » à droite du titre, le film neuf arrive sans quitter Films, une liste ratée ne dit jamais « à jour »', async () => {
            await page.setViewportSize(TELEPHONE);
            await page.addInitScript(() => {
                Object.assign(window, {
                    AuroraPhone: { tell: () => undefined },
                });
            });
            // 4.47 : un film qu'il attend, « Me prévenir quand il arrive ».
            await page.evaluate(() => {
                const compte = /\/xtreams\/([^/]+)/.exec(location.pathname);
                if (!compte) throw new Error('aucun compte dans l’adresse');
                localStorage.setItem(
                    'aurora-waited-searches',
                    JSON.stringify([
                        {
                            term: 'harbor lantern',
                            playlistId: decodeURIComponent(compte[1]),
                            types: ['movie'],
                            excludeHidden: false,
                            since: 1,
                        },
                    ])
                );
            });
            await page.reload();
            await page.getByTestId('bottom-tab-movies').tap();
            await expect(page).toHaveURL(/\/vod/);
            const titres = page.locator(TITRES);
            const bouton = page.getByTestId('catalog-refresh');
            const message = (dit: string) =>
                page.locator('mat-snack-bar-container', { hasText: dit });
            await expect(titres.first()).toBeVisible({ timeout: 20_000 });
            await importFini(page);
            await image(page, 'rafraichir-tel-films');
            for (const width of [360, TELEPHONE.width]) {
                await page.setViewportSize({ ...TELEPHONE, width });
                await surLaLigneDuTitre(page);
            }

            // Un film de plus, premier par sa date et par son nom (le tri choisi
            // plus haut est gardé) ; il attend que « Maj… » ait été vu.
            const NEUF = 'A Harbor Lantern';
            let rate = false;
            let repondre: () => void = () => undefined;
            const retenue = new Promise<void>((fin) => {
                repondre = fin;
            });
            const lesFilms = async (route: Route) => {
                const demande = new URL(route.request().url());
                if (demande.searchParams.get('action') !== 'get_vod_streams')
                    return route.fallback();
                if (rate) return route.abort();
                await retenue;
                const adresse = new URL(`${MOCK_SERVER}/xtream`);
                adresse.search = demande.search;
                adresse.searchParams.delete('targetId');
                const response = await route.fetch({ url: adresse.toString() });
                const json = (await response.json()) as {
                    payload: Array<{ added?: string }>;
                };
                const dernier = Math.max(
                    ...json.payload.map((film) => Number(film.added ?? 0))
                );
                json.payload.push({
                    ...json.payload[0],
                    ...{ stream_id: 9_000_001, name: NEUF },
                    added: String(dernier + 60),
                });
                return route.fulfill({ response, json });
            };
            await page.route('**/localhost:3000/xtream**', lesFilms);
            const films = page.url();
            await bouton.tap();
            await expect(bouton).toHaveText(/^\s*Maj…\s*$/);
            await expect(bouton).toBeDisabled();
            await surLaLigneDuTitre(page);
            repondre();
            await expect(message('est à jour : 1 nouveau film')).toBeVisible({
                timeout: 30_000,
            });
            await expect(titres.first()).toHaveText(NEUF);
            expect(page.url()).toBe(films);
            await expect(bouton).toBeEnabled();
            await image(page, 'rafraichir-tel-film-neuf');
            // 4.47 : « à jour » parti, cinq secondes sans doigt, l'app lui dit
            // qu'il est arrivé ; la croix ôte le message.
            const arrive = message('Arrivé');
            await expect(arrive).toContainText(NEUF, { timeout: 30_000 });
            await page.getByTestId('xtream-new-titles-toast-close').tap();
            await expect(arrive).toHaveCount(0);

            // Les films ne viennent plus, les chaînes et les séries oui.
            rate = true;
            await bouton.tap();
            await expect(message('une partie des listes')).toBeVisible({
                timeout: 30_000,
            });
            await expect(message('est à jour')).toHaveCount(0);
            await expect(titres.first()).toHaveText(NEUF);
            await page.unroute('**/localhost:3000/xtream**', lesFilms);

            await page.getByTestId('bottom-tab-series').tap();
            await expect(page).toHaveURL(/\/series/);
            await surLaLigneDuTitre(page);
            await expect(bouton).toBeEnabled();
            await image(page, 'rafraichir-tel-series');
        });

        // Hugo, 30 déc. 2026 à 14:49, #3303 : « sur tablette je n'ai pas la
        // vitrine avec les 5 filmsou serie ». Dans l'app, elle est là à toute
        // largeur : la page relue la demande comme l'app qui s'ouvre.
        await test.step('l’app sur une tablette, couchée puis debout : Films et Séries ont leur vitrine', async () => {
            const cartes = page.locator('app-grid-list mat-card .title');
            const vitrine = page.locator('lib-catalog-hero');
            for (const [nom, ecran] of [
                ['couchee', { width: 1280, height: 800 }],
                ['debout', { width: 800, height: 1280 }],
            ] as const) {
                await page.setViewportSize(ecran);
                for (const genre of ['vod', 'series']) {
                    await page.goto(
                        page.url().replace(/\/(vod|series)\b.*$/, `/${genre}`)
                    );
                    await expect(cartes.first()).toBeVisible({
                        timeout: 20_000,
                    });
                    await importFini(page);
                    const points = vitrine.getByTestId('dashboard-hero-dot');
                    await expect.soft(points.nth(1)).toBeVisible();
                    await pictureForCase(page, `tablette-${nom}-${genre}`);
                    await expect
                        .poll(() =>
                            page.evaluate(
                                () => document.documentElement.scrollWidth
                            )
                        )
                        .toBeLessThanOrEqual(ecran.width);
                }
            }
            await page.setViewportSize(TELEPHONE);
            await page.reload();
        });

        // 4.46 (Hugo, 23 déc. 2026, #2704 : « faudrait adapter le pc aux
        // mobiles ») : Android ferme l'app quand il veut, le PC ne fait que
        // cacher sa fenêtre. Relue, la page a la même étape de l'historique que
        // celle que l'app rouvre, et plus rien d'autre en mémoire.
        await test.step('l’app rouverte par Android : Films a encore « Non vus » et Netflix', async () => {
            await page.getByTestId('bottom-tab-movies').tap();
            await expect(page).toHaveURL(/\/vod/);
            const vus = page.getByTestId('catalog-watch-pill');
            const plateforme = page.getByTestId('catalog-platform-pill');
            const lignes = page.getByTestId('catalog-choice-row');
            const titres = page.locator(TITRES);
            const gardes = ['Quantum Comet', 'Crimson Skylark', 'Nova Relay'];
            await expect(plateforme).toBeVisible({ timeout: 20_000 });
            await expect(titres.first()).toBeVisible({ timeout: 20_000 });
            await importFini(page);
            await vus.tap();
            await lignes.nth(1).tap();
            await expect(vus).toHaveText(/^\s*Non vus\s*$/);
            await expect(lignes).toHaveCount(0);
            await plateforme.tap();
            await lignes.nth(1).tap();
            await expect(titres).toHaveText(gardes);

            await page.reload();
            await expect.soft(titres).toHaveText(gardes, { timeout: 20_000 });
            await pictureForCase(page, 'tel-films-rouvert');
            await expect(vus).toHaveText(/^\s*Non vus\s*$/);
            await expect(vus).toHaveClass(/is-on/);
            await expect(plateforme).toHaveText(/^\s*Netflix\s*$/);
        });
    });

    test('pendant l’import : l’écran de chargement ne couvre jamais Films rempli, la vitrine garde sa place ; les cartes disent leur langue', async ({
        page,
    }) => {
        test.setTimeout(120_000);
        const seriesEnRetard = async (route: Route) => {
            if (/[?&]action=get_series(&|$)/.test(route.request().url())) {
                await new Promise((fin) => setTimeout(fin, 2000));
            }
            await route.fallback();
        };

        // 3R-CHARGEMENT-PAR-DESSUS-FILMS-F5 : un compte neuf, Films rempli, puis
        // l'import des Séries — l'écran de chargement montait par-dessus Films
        // (5 fois sur 8), 1,4 s pour dire « Tout est là ». Il ne monte plus sur
        // une page déjà remplie.
        await test.step('l’écran de chargement ne couvre jamais Films rempli', async () => {
            type Image = { cartes: boolean; ecran: boolean };
            await page.addInitScript(() => {
                const vus: Image[] = [];
                (window as unknown as { __images: Image[] }).__images = vus;
                const releve = () => {
                    vus.push({
                        cartes: !!document.querySelector(
                            'app-grid-list .grid-list__grid > mat-card'
                        ),
                        ecran: !!document.querySelector(
                            '.aurora-loading, .aurora-loading-placeholder'
                        ),
                    });
                    requestAnimationFrame(releve);
                };
                requestAnimationFrame(releve);
            });
            // Les Séries (pas leurs catégories) répondent 2 s plus tard : l'import
            // dure assez, après Films rempli, pour que l'écran (450 ms après le
            // début du travail du fournisseur) monte à chaque fois sans le
            // correctif — la course ne dépend plus de la charge de la machine
            // (5 fois sur 8 sinon). Les catégories retardées, l'écran monte sur
            // Films encore vide, et c'est juste.
            await page.route('**/localhost:3000/xtream**', seriesEnRetard);
            await ouvrirFilms(page);
            // Le geste de la sonde : l'onglet Films touché après le rechargement.
            await page.getByTestId('bottom-tab-movies').tap();
            await expect(page).toHaveURL(/\/vod/);
            await expect(
                page
                    .locator('app-grid-list .grid-list__grid > mat-card')
                    .first()
            ).toBeVisible({ timeout: 20_000 });
            await importFini(page);
            const vus = await page.evaluate(
                () => (window as unknown as { __images: Image[] }).__images
            );
            // Dès la première image de Films rempli sans l'écran, l'écran ne
            // vient plus. Un écran monté avant, sur Films encore vide (une
            // machine chargée : Films arrive après le début de l'import), reste
            // jusqu'au bout pendant que Films se remplit dessous — voulu.
            const premiere = vus.findIndex((v) => v.cartes && !v.ecran);
            expect(
                premiere,
                'Films rempli, vu sans l’écran'
            ).toBeGreaterThanOrEqual(0);
            expect(
                vus.slice(premiere).filter((v) => v.ecran).length,
                'images où l’écran de chargement vient sur Films rempli'
            ).toBe(0);
        });

        // 3R-TEL-FILMS-SAUT-IMPORT-F5 (10 déc. 2026) : l'app rouverte sur Films
        // pendant l'import du compte, la vitrine tient sa place dès la première
        // image — la place réservée tant que son code arrive, puis son squelette,
        // puis ses cartes, à la même taille. Avant : 90 px, puis 480 d'un coup à
        // l'arrivée du nombre (+416 px pour tout ce qui est dessous) ; puis, la
        // vitrine en chargement, +393 px quand son code arrivait.
        await test.step('la vitrine garde sa place : rien ne saute dessous', async () => {
            type Releve = {
                texte: string;
                hVitrine: number | null;
                yPastilles: number | null;
            };
            // Un relevé à chaque image, dès le rechargement.
            await page.addInitScript(() => {
                const vus: Releve[] = [];
                (window as unknown as { __releves: Releve[] }).__releves = vus;
                const hauteur = (e: Element | null) =>
                    e ? Math.round(e.getBoundingClientRect().height) : 0;
                const releve = () => {
                    const vitrine = hauteur(
                        document.querySelector('lib-catalog-hero')
                    );
                    const reservee = hauteur(
                        document.querySelector(
                            '[data-test-id="catalog-showcase-placeholder"]'
                        )
                    );
                    const pastilles = document.querySelector(
                        '[data-test-id="catalog-category-pills"]'
                    );
                    vus.push({
                        texte:
                            document
                                .querySelector<HTMLElement>(
                                    '.category-subtitle'
                                )
                                ?.innerText.trim() ?? '',
                        hVitrine: vitrine || reservee || null,
                        yPastilles: pastilles
                            ? Math.round(pastilles.getBoundingClientRect().top)
                            : null,
                    });
                    requestAnimationFrame(releve);
                };
                requestAnimationFrame(releve);
            });
            await page.unroute('**/localhost:3000/xtream**', seriesEnRetard);
            await page.reload();
            await expect(page.locator('.category-subtitle')).toContainText(
                /\d+ résultat/,
                { timeout: 20_000 }
            );
            await expect(
                page.locator('lib-catalog-hero lib-dashboard-hero-phone')
            ).toBeVisible();
            // 60 images de plus (une seconde) : un glissement après l'arrivée
            // compte aussi.
            const deja = await page.evaluate(
                () =>
                    (window as unknown as { __releves: Releve[] }).__releves
                        .length
            );
            await page.waitForFunction(
                (n) =>
                    (window as unknown as { __releves: Releve[] }).__releves
                        .length >=
                    n + 60,
                deja
            );
            const vus = await page.evaluate(
                () => (window as unknown as { __releves: Releve[] }).__releves
            );
            const finale = Number(vus[vus.length - 1].hVitrine);
            expect(finale).toBeGreaterThan(300);
            // L'import vu, la place de la vitrine déjà là, à sa taille finale.
            const pendant = vus.filter(
                (v) => /Récupération/.test(v.texte) && v.yPastilles !== null
            );
            expect(pendant.length).toBeGreaterThan(0);
            expect(
                pendant
                    .map((v) => Math.abs(Number(v.hVitrine) - finale))
                    .filter((ecart) => ecart > 2),
                'écarts de la vitrine pendant l’import (px)'
            ).toEqual([]);
            // Dès que les pastilles sont là, elles ne sautent plus : jamais plus
            // de 6 px d'une image à l'autre (l'entrée de la page : 6 px en 220 ms).
            const pastilles = vus
                .map((v) => v.yPastilles)
                .filter((y): y is number => y !== null);
            expect(
                pastilles
                    .slice(1)
                    .map((y, i) => Math.round(Math.abs(y - pastilles[i])))
                    .filter((saut) => saut > 6),
                'sauts des pastilles de plus de 6 px'
            ).toEqual([]);
        });

        // 4-C265A (Hugo, 1 déc. 2026 à 12:29, #1496 : « Le choix 265A » — « comme
        // le PC : titre dessous, langue en bas à droite, sur toutes les pages des
        // maquettes ») : chaque film du compte porte « FR - » chez le fournisseur
        // (une autre langue, la case « Français seulement » la cacherait) ; sa
        // carte dit « FR » dans le coin bas droit de l'affiche, le nom dessous,
        // sans l'étiquette.
        await test.step('les cartes : le nom sous l’affiche, la langue en bas à droite, comme le PC', async () => {
            await page.route(
                '**/localhost:3000/xtream**',
                async (route: Route) => {
                    const original = new URL(route.request().url());
                    if (
                        original.searchParams.get('action') !==
                        'get_vod_streams'
                    )
                        return route.fallback();
                    const url = new URL(`${MOCK_SERVER}/xtream`);
                    original.searchParams.forEach((value, key) => {
                        if (key !== 'targetId')
                            url.searchParams.set(key, value);
                    });
                    const response = await route.fetch({ url: url.toString() });
                    const body = await response.json();
                    for (const film of body.payload as Array<{ name: string }>)
                        film.name = `FR - ${film.name}`;
                    await route.fulfill({ response, json: body });
                }
            );
            await page.reload();

            const cartes = page.locator(
                'app-grid-list.grid-list--aurora .grid-list__grid > mat-card'
            );
            await expect
                .poll(() => cartes.count(), { timeout: 20_000 })
                .toBeGreaterThanOrEqual(6);
            await expect(
                cartes.first().locator('.grid-card-language')
            ).toHaveText('FR');
            const grille = await cartes.evaluateAll((liste) =>
                liste.slice(0, 6).map((carte) => {
                    const affiche = carte
                        .querySelector('.card-thumbnail-container')
                        ?.getBoundingClientRect();
                    const nom = carte.querySelector('.title');
                    const boiteNom = nom?.getBoundingClientRect();
                    const langue = carte
                        .querySelector('.grid-card-language')
                        ?.getBoundingClientRect();
                    if (!affiche || !boiteNom || !langue) {
                        return {
                            nomSousAffiche: false,
                            nomSansEtiquette: false,
                            bas: -1,
                            droite: -1,
                        };
                    }
                    return {
                        nomSousAffiche:
                            boiteNom.height > 0 &&
                            boiteNom.top >= affiche.bottom - 1,
                        nomSansEtiquette: !/^FR\b/.test(
                            (nom?.textContent ?? '').trim()
                        ),
                        bas: Math.round(affiche.bottom - langue.bottom),
                        droite: Math.round(affiche.right - langue.right),
                    };
                })
            );
            for (const carte of grille) {
                expect(carte.nomSousAffiche).toBe(true);
                expect(carte.nomSansEtiquette).toBe(true);
                // Le cadre du PC : 6 px du coin, dans le trait de 1 px de l'affiche.
                expect(carte.bas).toBeGreaterThanOrEqual(5);
                expect(carte.bas).toBeLessThanOrEqual(8);
                expect(carte.droite).toBeGreaterThanOrEqual(5);
                expect(carte.droite).toBeLessThanOrEqual(8);
            }
        });
    });
});

test.describe('@telephone Films dans le navigateur du PC', () => {
    test('aucune vitrine : Films s’ouvre sur son titre', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await ouvrirFilms(page);
        await expect(
            page
                .locator('app-category-content-view, .category-content-layout')
                .first()
        ).toBeVisible({ timeout: 20_000 });
        await expect(page.locator('lib-catalog-hero')).toHaveCount(0);
        await expect(
            page.getByTestId('catalog-showcase-placeholder')
        ).toHaveCount(0);
        const titre = page.locator('h1.catalog-page-title');
        await expect(titre).toHaveText('Films');
        // Ni pastilles ni « · Tout » : la colonne est à côté de la grille.
        await expect(page.getByTestId('catalog-category-pills')).toHaveCount(0);
        await expect(page.getByTestId('catalog-result-scope')).toHaveCount(0);
        // Les listes du tri et du visionnage, sans les pastilles du téléphone.
        await expect(page.getByTestId('catalog-sort-select')).toBeVisible();
        await expect(page.getByTestId('catalog-watch-select')).toBeVisible();
        await expect(page.getByTestId('catalog-sort-pill')).toBeHidden();
        await expect(page.getByTestId('catalog-watch-pill')).toBeHidden();

        // Idée 65 : sans TMDB, aucune plateforme ; avec lui, une rangée de
        // boutons sous le titre.
        const rangee = page.getByTestId('catalog-platforms');
        await expect(rangee).toHaveCount(0);
        await test.step('Films avec TMDB : la rangée des plateformes, Netflix, puis une sans rien ici', async () => {
            const films = page.url();
            await servirPlateformes(page);
            await allumerTmdb(page, { width: 1440, height: 900 });
            await page.goto(films);
            const boutons = rangee.getByRole('button');
            const choisi = rangee.locator('button[aria-pressed="true"]');
            const titres = page.locator(
                'app-grid-list .grid-list__grid > mat-card .title'
            );
            await expect(boutons).toHaveText(['Toutes', 'Netflix', 'Disney+'], {
                timeout: 20_000,
            });
            await expect(choisi).toHaveText('Toutes');
            await expect(titres.first()).toBeVisible({ timeout: 20_000 });
            await importFini(page);
            const toutes = await titres.allTextContents();
            expect(toutes.length).toBeGreaterThan(3);
            await sousLeTitre(titre, boutons.first());
            await page.screenshot({
                path: test.info().outputPath('plateformes-pc-toutes.png'),
                animations: 'disabled',
            });
            // Rien que les boutons : aucune source nommée (Hugo, #3068).
            await expect(rangee).toHaveText(
                /^\s*Toutes\s*Netflix\s*Disney\+\s*$/
            );

            await boutons.nth(1).click();
            await expect(choisi).toHaveText('Netflix');
            await expect(titres).toHaveText([
                'Quantum Comet',
                'Crimson Skylark',
                'Nova Relay',
            ]);
            await expect(page.getByTestId('catalog-sort-select')).toBeHidden();
            await page.screenshot({
                path: test.info().outputPath('plateformes-pc-netflix.png'),
                animations: 'disabled',
            });

            // Une plateforme sans rien dans ce compte le dit, et rend tout.
            await boutons.nth(2).click();
            const rien = page.getByTestId('catalog-empty-platform');
            await expect(rien).toContainText(
                'Rien de Disney+ dans cette liste.'
            );
            await page.screenshot({
                path: test.info().outputPath('plateformes-pc-rien.png'),
                animations: 'disabled',
            });
            await rien.getByRole('button', { name: 'Tout afficher' }).click();
            await expect(choisi).toHaveText('Toutes');
            await expect(titres).toHaveText(toutes);
        });
    });
});
