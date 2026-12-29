import type { Locator, Page } from '@playwright/test';
import { pictureForCase } from './case-picture.helpers';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { waitForSheetHeadSettled } from './sheet-head.helpers';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

/**
 * 3R-TEL-FAVORIS-INVISIBLES-F5 (Hugo, 8 déc. 2026 à 14:35, son téléphone
 * tenu debout : « il me dit 1 favori mais je ne vois pas […] c'est ecrit 1
 * films en fav et 2 serie en fav mais je ne vois pas les fiches » ; en
 * « version ordinateur », il les voit). Les pastilles des Favoris prenaient,
 * au téléphone, toute la hauteur de la page : le contenu dessous restait à
 * 0 px et coupait chaque fiche (`unified-collection-page-phone.scss`).
 *
 * `toBeVisible()` ne voit pas une fiche coupée par un parent (une boîte non
 * nulle lui suffit) : chaque fiche est donc aussi amenée comme un doigt le
 * ferait, puis doit couper l'écran et répondre au doigt.
 *
 * Lancer : `pnpm nx run web-e2e:e2e -- --project=chromium --grep @telephone`.
 */

const LANGUE = 'iptvnator:preferred-language';
const COMPTE = { username: 'marketing', password: 'marketing' };
const TELEPHONE = { width: 390, height: 844 };
const PC = { width: 1280, height: 800 };

/**
 * La 1re vue après un chargement entier de la page (l'app qui redémarre, puis
 * ses données) : 5 s ne suffisaient pas sous la charge
 * (3R-E2E-TEL-FAVORIS-218-INSTABLE-F5 : 33 e2e sur 8 workers, le 12 déc.
 * 2026, la 1re tuile du Direct absente ; verte 3 fois sur 3 seule). 20 s,
 * comme ses voisins (`aurora-telephone-direct-cadenas`,
 * `aurora-telephone-direct-lecteur-stalker-favoris`) : seul un passage qui
 * tombe les attend. Un parcours, qui charge la page jusqu'à douze fois (le
 * compte, le Direct, puis chaque liste de favoris reposée), a 120 s en tout,
 * au lieu des 30 s de Playwright : sinon ces attentes tomberaient sur la fin
 * du test.
 */
const APRES_CHARGEMENT = { timeout: 20_000 } as const;
const PARCOURS = 120_000;

type Genre = 'live' | 'movie' | 'series';
type Favori = { cle: string; type: Genre; titre: string };

/** Un film et deux séries, comme Hugo (14:35). */
const FILM_ET_SERIES: readonly Favori[] = [
    { cle: 'movie:99001', type: 'movie', titre: 'Film du soir' },
    { cle: 'series:99101', type: 'series', titre: 'Série une' },
    { cle: 'series:99102', type: 'series', titre: 'Série deux' },
];

/** Les fiches qu'un genre dessine sous sa pastille (onglets d'IPTVnator). */
function fichesDe(page: Page, genre: Genre): Locator {
    return genre === 'live'
        ? page.locator('app-unified-live-tab app-channel-list-item')
        : page.locator('app-unified-grid-tab app-content-card');
}

/**
 * Amène la fiche comme un doigt : seuls ses parents qui défilent au toucher
 * (`overflow-y: auto | scroll`) défilent jusqu'à elle — jamais un `overflow:
 * hidden`, qu'aucun doigt ne bouge (`scrollIntoViewIfNeeded` le ferait
 * défiler, lui, et cacherait le défaut). Puis elle coupe l'écran
 * (IntersectionObserver, qui compte les coupes de ses parents).
 */
async function atteinteAuDoigt(fiche: Locator): Promise<void> {
    await fiche.evaluate((e) => {
        for (let p = e.parentElement; p; p = p.parentElement) {
            const defile = getComputedStyle(p).overflowY;
            if (defile !== 'auto' && defile !== 'scroll') continue;
            const r = e.getBoundingClientRect();
            const c = p.getBoundingClientRect();
            if (r.bottom > c.bottom) p.scrollTop += r.bottom - c.bottom;
            if (r.top < c.top) p.scrollTop -= c.top - r.top;
        }
    });
    await expect(fiche).toBeInViewport();
}

/** …et elle répond au doigt au milieu de ce qui s'en voit : rien ne la couvre. */
async function sousLeDoigt(fiche: Locator): Promise<void> {
    await atteinteAuDoigt(fiche);
    const touchee = await fiche.evaluate((e) => {
        const r = e.getBoundingClientRect();
        // Le milieu de ce qui s'en voit, coupé par l'écran et par chaque
        // parent qui coupe ou défile : couché, l'affiche (323 px) est plus
        // haute que la grille (156 px) et défile dedans, comme à la main
        // (la 5, 8 déc. 2026 à 20:49).
        let haut = Math.max(r.top, 0);
        let bas = Math.min(r.bottom, window.innerHeight);
        for (let p = e.parentElement; p; p = p.parentElement) {
            if (getComputedStyle(p).overflowY === 'visible') continue;
            const c = p.getBoundingClientRect();
            haut = Math.max(haut, c.top);
            bas = Math.min(bas, c.bottom);
        }
        if (bas <= haut) return false;
        const sous = document.elementFromPoint(
            r.left + r.width / 2,
            haut + (bas - haut) / 2
        );
        return sous !== null && e.contains(sous);
    });
    expect(touchee).toBe(true);
}

/** Le compte ajouté ; son adresse, que « /vod » ou « /live » suit. */
async function ajouterLeCompte(page: Page): Promise<string> {
    await addXtreamPortal(page, COMPTE);
    return page.url().replace(/\/vod.*$/, '');
}

/**
 * Ces favoris-là et aucun autre (comme `xtream-favorites-*.e2e.ts`), puis un
 * chargement entier qui les lit. Par Films : rechargée sur place, la page des
 * Favoris garderait la pastille d'avant (`history.state`).
 */
async function poserLesFavoris(
    page: Page,
    compte: string,
    favoris: readonly Favori[]
): Promise<void> {
    const chemin = new URL(compte).pathname;
    const id = decodeURIComponent(chemin.split('/').pop() ?? '');
    expect(id).not.toBe('');
    await page.evaluate(
        ({ id, favoris, langue }) => {
            const fiches: Record<string, unknown> = {};
            favoris.forEach((favori, rang) => {
                const n = Number(favori.cle.split(':')[1]);
                fiches[favori.cle] = {
                    id: n,
                    xtream_id: n,
                    type: favori.type,
                    title: favori.titre,
                    poster_url: '/assets/icons/icon-192x192.png',
                    added_at: '2026-12-01',
                    position: rang + 1,
                    catalog_status: 'present',
                };
            });
            localStorage.setItem(
                'xtream-favorites',
                JSON.stringify({ [id]: favoris.map((favori) => favori.cle) })
            );
            localStorage.setItem(
                'xtream-collection-items',
                JSON.stringify({ [id]: fiches })
            );
            localStorage.setItem(langue, 'fr');
        },
        { id, favoris, langue: LANGUE }
    );
    await page.goto(`${compte}/vod`);
    await expect(page.locator('html')).toHaveAttribute(
        'lang',
        /^fr/,
        APRES_CHARGEMENT
    );
}

/** L'étoile posée sur la première chaîne du Direct, au doigt ou à la souris. */
async function etoilerUneChaine(
    page: Page,
    compte: string,
    tactile: boolean
): Promise<void> {
    await page.goto(`${compte}/live`);
    const tuile = page
        .locator('app-grid-list#live-channel-tiles mat-card.grid-card--tile')
        .first();
    await expect(tuile).toBeVisible(APRES_CHARGEMENT);
    const etoile = tuile.getByTestId('grid-card-fav');
    await expect(etoile).toHaveAttribute('aria-pressed', 'false');
    if (tactile) {
        await etoile.tap();
    } else {
        await tuile.hover();
        await etoile.click();
    }
    await expect(etoile).toHaveAttribute('aria-pressed', 'true');
}

/** Les Favoris lus : leurs pastilles, ou, sans favori, l'écran vide (au téléphone sans pastilles : favoris-vide.html). */
async function ouvrirLesFavoris(page: Page): Promise<void> {
    await page.goto('/workspace/global-favorites');
    await expect(
        page.locator('.fav-pills:visible, .fav-empty:visible').first()
    ).toBeVisible(APRES_CHARGEMENT);
}

async function boite(locator: Locator) {
    const b = await locator.boundingBox();
    if (!b) throw new Error('élément sans boîte');
    return b;
}

/** Ce que le navigateur a calculé, propriété par propriété. */
function styles(locator: Locator, proprietes: readonly string[]) {
    return locator.evaluate(
        (e, noms) =>
            noms.map((nom) => getComputedStyle(e).getPropertyValue(nom)),
        proprietes
    );
}

/** La pastille choisie, puis le nombre qu'elle écrit (attendu d'abord). */
async function choisir(
    page: Page,
    genre: Genre | 'all',
    attendu: number,
    tactile: boolean
): Promise<number> {
    const pastille = page.locator(`.fav-pills .fav-pill[data-pill="${genre}"]`);
    if (tactile) await pastille.tap();
    else await pastille.click();
    await expect(pastille).toHaveAttribute('aria-pressed', 'true');
    const nombre = pastille.locator('.fav-pill__count');
    await expect(nombre).toHaveText(String(attendu));
    return Number((await nombre.textContent())?.trim());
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

test.describe('@telephone les fiches des Favoris, téléphone tenu debout', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'Touch-screen emulation (isMobile) targets Chromium'
    );
    test.use({ viewport: TELEPHONE, hasTouch: true, isMobile: true });

    test('chaque genre montre ses fiches, l’étoile retirée, 120 films, un seul favori, puis aucun', async ({
        page,
    }) => {
        test.setTimeout(PARCOURS);
        const compte = await ajouterLeCompte(page);

        await test.step('Chaînes, Films et Séries montrent autant de fiches que leur nombre', async () => {
            await poserLesFavoris(page, compte, FILM_ET_SERIES);
            await etoilerUneChaine(page, compte, true);
            await ouvrirLesFavoris(page);

            for (const [genre, attendu] of [
                ['live', 1],
                ['movie', 1],
                ['series', 2],
            ] as const) {
                const nombreEcrit = await choisir(page, genre, attendu, true);
                const fiches = fichesDe(page, genre);
                await expect(fiches.first()).toBeVisible();
                expect(await fiches.count()).toBe(nombreEcrit);
                for (const fiche of await fiches.all()) {
                    await sousLeDoigt(fiche);
                }
            }

            // « Tout » : la chaîne en ligne, le film et les séries en affiches.
            expect(await choisir(page, 'all', 4, true)).toBe(4);
            const chaines = page.locator(
                '.fav-family--channels app-grid-list mat-card'
            );
            const affiches = page.locator(
                '.fav-family__covers app-content-card'
            );
            expect(await chaines.count()).toBe(1);
            expect(await affiches.count()).toBe(3);

            // 3R-TEL-FAVORIS-CHAINES-BORD-DOUBLE-F6 : le logo sous le nom de
            // sa famille, à 16 px du bord (favoris.html) ; il était à 32.
            await pictureForCase(page, '3R-TEL-FAVORIS-CHAINES-BORD-DOUBLE-F6');
            const nom = await boite(
                page.locator('.fav-family--channels .fav-family__title')
            );
            const logo = await boite(chaines.locator('.channel-tile-logo'));
            expect([Math.round(nom.x), Math.round(logo.x)]).toEqual([16, 16]);

            for (const fiche of [
                ...(await chaines.all()),
                ...(await affiches.all()),
            ]) {
                await sousLeDoigt(fiche);
            }
        });

        // L'idée 122 (Hugo, 22 déc. 2026 à 20:24, ses idées : « On va essayer
        // de les mettre sur téléphone »).
        await test.step('tes listes : « Liste » sur la fiche d’un film, sa pastille dans Favoris, sa fiche sous le doigt, puis le film ôté', async () => {
            await page.goto(`${compte}/vod`);
            const affiche = page.locator('app-grid-list mat-card').first();
            await expect(affiche).toBeVisible(APRES_CHARGEMENT);
            await affiche.tap();
            await expect(
                page.locator('[data-testid="vod-favorite-toggle"]')
            ).toBeVisible(APRES_CHARGEMENT);
            await waitForSheetHeadSettled(page);
            await pictureForCase(page, 'idee-122-fiche');
            const bouton = page.locator('[data-testid="vod-lists"]');
            await expect(bouton).toHaveAttribute('aria-pressed', 'false');
            await sousLeDoigt(bouton);
            await bouton.tap();
            await expect(bouton).toHaveAttribute('aria-pressed', 'true');
            await expect(page.locator('mat-snack-bar-container')).toContainText(
                'Ajouté à « À voir plus tard »'
            );

            await ouvrirLesFavoris(page);
            await expect(
                page.locator('.fav-family__covers app-content-card').first()
            ).toBeVisible(APRES_CHARGEMENT);
            await pictureForCase(page, 'idee-122-favoris');
            const pastille = page.getByTestId('title-list');
            await expect(pastille).toHaveText(/^\s*À voir plus tard\s*1\s*$/);
            await sousLeDoigt(pastille);
            await pastille.tap();
            await expect(pastille).toHaveAttribute('aria-pressed', 'true');
            await expect(page.locator('.fav-pill--on')).toHaveCount(0);
            const fiche = page
                .getByTestId('title-list-view')
                .locator('app-content-card');
            await expect(fiche).toHaveCount(1);
            await pictureForCase(page, 'idee-122-liste');
            // « ⋮ » sur la ligne du nom, et la fiche 12 px dessous comme dans
            // « Tout » : le bouton était 8 px plus bas et poussait la fiche.
            const nomListe = await boite(
                page
                    .getByTestId('title-list-view')
                    .getByRole('heading', { level: 2 })
            );
            const menu = await boite(page.getByTestId('title-list-more'));
            const milieu = nomListe.y + nomListe.height / 2;
            expect(
                Math.abs(menu.y + menu.height / 2 - milieu)
            ).toBeLessThanOrEqual(2);
            const sousLeNom =
                (await boite(fiche)).y - nomListe.y - nomListe.height;
            expect(Math.round(sousLeNom)).toBe(12);
            await sousLeDoigt(fiche);

            // Son marque-page l'ôte de la liste ; ses favoris n'y perdent rien.
            await fiche.locator('.remove-button').first().tap();
            await expect(page.getByTestId('title-list-empty')).toBeVisible();
            await expect(pastille).toHaveText(/^\s*À voir plus tard\s*$/);
            expect(await choisir(page, 'all', 4, true)).toBe(4);
        });

        await test.step('retirer l’étoile depuis Favoris : la fiche part, le nombre baisse, et le reste', async () => {
            await choisir(page, 'series', 2, true);
            const fiches = fichesDe(page, 'series');
            await expect(fiches).toHaveCount(2);
            const retiree = fiches.first();
            await sousLeDoigt(retiree);
            await retiree.locator('.remove-button').first().tap();
            await expect(fiches).toHaveCount(1);
            expect(await choisir(page, 'series', 1, true)).toBe(1);
            await sousLeDoigt(fiches.first());

            await page.reload();
            await expect(page.locator('.fav-pills')).toBeVisible(
                APRES_CHARGEMENT
            );
            expect(await choisir(page, 'series', 1, true)).toBe(1);
            await expect(fiches).toHaveCount(1);
            await sousLeDoigt(fiches.first());
        });

        await test.step('120 films : chacun compté, le dernier atteint en défilant', async () => {
            const films: Favori[] = [];
            for (let n = 0; n < 120; n += 1) {
                films.push({
                    cle: `movie:${98000 + n}`,
                    type: 'movie',
                    titre: `Film ${n + 1}`,
                });
            }
            await poserLesFavoris(page, compte, films);
            await ouvrirLesFavoris(page);

            const affiches = page.locator(
                '.fav-family__covers app-content-card'
            );
            await expect(affiches).toHaveCount(120);
            await sousLeDoigt(affiches.first());
            await atteinteAuDoigt(affiches.last());

            expect(await choisir(page, 'movie', 120, true)).toBe(120);
            const fiches = fichesDe(page, 'movie');
            await expect(fiches).toHaveCount(120);
            await sousLeDoigt(fiches.first());
            await atteinteAuDoigt(fiches.last());
        });

        await test.step('un favori : le champ et les pastilles reviennent, sans « Voir les films »', async () => {
            await poserLesFavoris(page, compte, FILM_ET_SERIES.slice(0, 1));
            await ouvrirLesFavoris(page);
            await expect(page.locator('.fav-pills')).toBeVisible();
            await expect(page.locator('.fav-empty')).toHaveCount(0);
            await expect(page.locator('.fav-empty__see-movies')).toHaveCount(0);
        });

        await test.step('aucun favori : l’écran vide se voit', async () => {
            await poserLesFavoris(page, compte, []);
            await ouvrirLesFavoris(page);
            const titre = page.locator('.fav-empty .fav-empty__title');
            await expect(titre).toBeVisible();
            await sousLeDoigt(titre);
        });

        // 3R-TEL-FAVORIS-VIDE-F5 (les maquettes du téléphone ; Hugo, 9 déc. 2026
        // à 03:02 : « apres tes taches fini tu termines les maquettes du
        // telephone ») : favoris-vide.html, pièce par pièce.
        await test.step('aucun favori : l’écran vide de sa maquette, « Voir les films » et « Par où commencer »', async () => {
            const vide = page.locator('.fav-empty');
            await expect(vide).toBeVisible();

            // Ni champ ni pastilles sur une liste vide (favoris-vide.html:9-11).
            await expect(page.locator('.fav-pills')).toBeHidden();
            await expect(page.locator('.collection-page-search')).toBeHidden();

            // La bascule, `.segments` : cadrée sur la surface, 14 px ; l'ouverte
            // en 650 sur le voile violet, l'autre en 400, gris.
            const bascule = page.locator('nav.collection-switch');
            expect(
                await styles(bascule, [
                    'background-color',
                    'border-top-width',
                    'border-top-color',
                ])
            ).toEqual(['rgb(22, 22, 31)', '1px', 'rgb(42, 42, 54)']);
            const segments = bascule.locator('a');
            expect(
                await styles(segments.nth(0), [
                    'font-size',
                    'font-weight',
                    'color',
                ])
            ).toEqual(['14px', '650', 'rgb(241, 241, 245)']);
            expect(
                await styles(segments.nth(1), [
                    'font-size',
                    'font-weight',
                    'color',
                ])
            ).toEqual(['14px', '400', 'rgb(163, 163, 179)']);

            // L'étoile flotte (5 s) ; mesurée à l'arrêt (mouvement réduit).
            const halo = vide.locator('.fav-empty__halo');
            expect((await styles(halo, ['animation-name']))[0]).toMatch(
                /fav-empty-float/
            );
            await page.emulateMedia({ reducedMotion: 'reduce' });
            await expect
                .poll(async () => (await styles(halo, ['animation-name']))[0])
                .toBe('none');

            // `.vide` : 48 px sous la bascule, 12 px entre ses pièces.
            const nav = await boite(bascule);
            const rond = await boite(halo);
            expect(Math.round(rond.y - (nav.y + nav.height))).toBe(48);
            expect([Math.round(rond.width), Math.round(rond.height)]).toEqual([
                72, 72,
            ]);
            expect(await styles(halo, ['background-color'])).toEqual([
                'rgba(245, 185, 65, 0.16)',
            ]);
            expect(
                await styles(halo.locator('mat-icon'), ['color', 'font-size'])
            ).toEqual(['rgb(245, 185, 65)', '32px']);

            const titre = vide.locator('.fav-empty__title');
            const phrase = vide.locator('.fav-empty__sentence');
            const films = vide.locator('.fav-empty__see-movies');
            expect(await styles(titre, ['font-size', 'font-weight'])).toEqual([
                '20px',
                '700',
            ]);
            expect(await styles(phrase, ['font-size', 'color'])).toEqual([
                '14px',
                'rgb(163, 163, 179)',
            ]);
            await expect(films).toHaveText('Voir les films');
            const t = await boite(titre);
            const p = await boite(phrase);
            const f = await boite(films);
            expect(Math.round(t.y - (rond.y + rond.height))).toBe(12);
            expect(Math.round(p.y - (t.y + t.height))).toBe(12);
            expect(Math.round(f.y - (p.y + p.height))).toBe(12);
            expect(Math.round(f.height)).toBe(46);
            // Centré.
            expect(
                Math.abs(f.x + f.width / 2 - TELEPHONE.width / 2)
            ).toBeLessThan(1);

            // « Par où commencer », puis les trois façons en une liste cadrée,
            // à 16 px des bords.
            const debut = vide.locator('.fav-empty__start');
            await expect(debut).toHaveText('Par où commencer');
            expect(
                await styles(debut, ['font-size', 'font-weight', 'padding-top'])
            ).toEqual(['14px', '650', '48px']);
            expect(Math.round((await boite(debut)).y - (f.y + f.height))).toBe(
                0
            );
            const liste = vide.locator('.fav-empty__gestures');
            const l = await boite(liste);
            expect([Math.round(l.x), Math.round(l.width)]).toEqual([
                16,
                TELEPHONE.width - 32,
            ]);
            expect(await styles(liste, ['border-top-left-radius'])).toEqual([
                '22px',
            ]);
            const lignes = liste.locator('.fav-empty__gesture');
            await expect(lignes).toHaveCount(3);
            const teintes = [
                'rgb(78, 168, 245)',
                'rgb(179, 161, 255)',
                'rgb(245, 185, 65)',
            ];
            for (const [rang, ligne] of (await lignes.all()).entries()) {
                expect(
                    Math.round((await boite(ligne)).height)
                ).toBeGreaterThanOrEqual(54);
                const icone = ligne.locator('.fav-empty__icon');
                const i = await boite(icone);
                expect([Math.round(i.width), Math.round(i.height)]).toEqual([
                    36, 36,
                ]);
                expect(await styles(icone, ['color'])).toEqual([teintes[rang]]);
                await expect(
                    ligne.locator('.fav-empty__chevron')
                ).toBeVisible();
                await expect(ligne.locator('.fav-empty__dot')).toBeHidden();
                // Les mots de l'app, jamais coupés par « … » (C471).
                const detail = ligne.locator('.fav-empty__gesture-detail');
                expect(
                    await detail.evaluate((e) => e.scrollWidth <= e.clientWidth)
                ).toBe(true);
                await sousLeDoigt(ligne);
            }
            // La 1re façon tient sur ses deux lignes, entière.
            await expect(
                lignes.first().locator('.fav-empty__gesture-detail')
            ).toHaveText('l’étoile est à droite de chaque chaîne, dans Direct');
            expect(
                await page.evaluate(() => document.documentElement.scrollWidth)
            ).toBe(TELEPHONE.width);

            // « Voir les films » mène aux films du compte.
            await sousLeDoigt(films);
            await films.tap();
            await expect(page).toHaveURL(/\/xtreams\/[^/]+\/vod/);
        });
    });
});

// 3R-TEL-VERTICAL-F5 (C411 B, Hugo, 8 déc. 2026 à 13:13 : « tous les trucs
// horizontaux […] sont supprimés ») : le téléphone couché n'a plus de
// Favoris (l'app lui demande de se redresser) ; le PC garde les siens.
//
// 3R-TEL-FAVORIS-VIDE-F5 : ce que le téléphone ajoute à l'écran vide reste
// au téléphone ; le PC garde le sien (`favoris.md`, ses trois cartes).
test.describe('@telephone le PC garde ses fiches et son écran vide', () => {
    test.use({ viewport: PC });

    test('le PC : autant de fiches que leur nombre, à leur place ; sans favori, ses pastilles et ses trois cartes', async ({
        page,
    }) => {
        test.setTimeout(PARCOURS);
        const compte = await ajouterLeCompte(page);

        await test.step('le PC : autant de fiches que leur nombre, à leur place', async () => {
            await poserLesFavoris(page, compte, FILM_ET_SERIES);
            await etoilerUneChaine(page, compte, false);
            await ouvrirLesFavoris(page);
            for (const [genre, attendu] of [
                ['live', 1],
                ['movie', 1],
                ['series', 2],
            ] as const) {
                const nombreEcrit = await choisir(page, genre, attendu, false);
                const fiches = fichesDe(page, genre);
                await expect(fiches.first()).toBeVisible();
                expect(await fiches.count()).toBe(nombreEcrit);
                const places: string[] = [];
                for (const fiche of await fiches.all()) {
                    await sousLeDoigt(fiche);
                    const b = await fiche.boundingBox();
                    places.push(
                        b
                            ? [b.x, b.y, b.width, b.height]
                                  .map((v) => Math.round(v))
                                  .join(',')
                            : 'aucune'
                    );
                }
                // Relevé pour la comparaison avant / après (même place).
                console.log(`le PC ${genre} : ${places.join(' | ')}`);
            }
        });

        await test.step('le PC : les pastilles, les trois cartes à leur point, rien du téléphone', async () => {
            await poserLesFavoris(page, compte, []);
            await ouvrirLesFavoris(page);
            const vide = page.locator('.fav-empty');
            await expect(vide).toBeVisible();
            await expect(page.locator('.fav-pills')).toBeVisible();
            await expect(page.locator('nav.collection-switch')).toBeHidden();
            for (const piece of [
                '.fav-empty__see-movies',
                '.fav-empty__start',
                '.fav-empty__icon',
                '.fav-empty__chevron',
            ]) {
                await expect(vide.locator(piece).first()).toBeHidden();
            }
            const cartes = vide.locator('.fav-empty__gesture');
            await expect(cartes).toHaveCount(3);
            for (const carte of await cartes.all()) {
                expect(Math.round((await boite(carte)).width)).toBe(292);
                await expect(carte.locator('.fav-empty__dot')).toBeVisible();
                // Le titre au-dessus de son détail, comme avant.
                const titre = await boite(
                    carte.locator('.fav-empty__gesture-title')
                );
                const detail = await boite(
                    carte.locator('.fav-empty__gesture-detail')
                );
                expect(detail.y).toBeGreaterThanOrEqual(titre.y + titre.height);
            }
            const halo = vide.locator('.fav-empty__halo');
            const h = await boite(halo);
            expect([Math.round(h.width), Math.round(h.height)]).toEqual([
                74, 74,
            ]);
            expect(
                await styles(vide.locator('.fav-empty__title'), ['font-size'])
            ).toEqual(['24px']);
        });
    });
});
