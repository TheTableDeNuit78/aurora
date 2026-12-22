import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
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
const COUCHE = { width: 844, height: 390 };
const PC = { width: 1280, height: 800 };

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

/** Le compte ajouté, ses favoris posés (comme `xtream-favorites-*.e2e.ts`). */
async function poserLesFavoris(
    page: Page,
    favoris: readonly Favori[]
): Promise<string> {
    await addXtreamPortal(page, COMPTE);
    const direct = page.url().replace(/\/vod.*$/, '/live');
    const chemin = new URL(page.url()).pathname.replace(/\/vod.*$/, '');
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
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
    return direct;
}

/** L'étoile posée sur la première chaîne du Direct, au doigt ou à la souris. */
async function etoilerUneChaine(
    page: Page,
    direct: string,
    tactile: boolean
): Promise<void> {
    await page.goto(direct);
    const tuile = page
        .locator('app-grid-list#live-channel-tiles mat-card.grid-card--tile')
        .first();
    await expect(tuile).toBeVisible();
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

async function ouvrirLesFavoris(page: Page): Promise<void> {
    await page.goto('/workspace/global-favorites');
    await expect(page.locator('.fav-pills')).toBeVisible();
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
    await page.route('https://**', (route) => route.abort());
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

    test('Chaînes, Films et Séries montrent autant de fiches que leur nombre', async ({
        page,
    }) => {
        const direct = await poserLesFavoris(page, FILM_ET_SERIES);
        await etoilerUneChaine(page, direct, true);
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
        const affiches = page.locator('.fav-family__covers app-content-card');
        expect(await chaines.count()).toBe(1);
        expect(await affiches.count()).toBe(3);
        for (const fiche of [
            ...(await chaines.all()),
            ...(await affiches.all()),
        ]) {
            await sousLeDoigt(fiche);
        }
    });

    test('retirer l’étoile depuis Favoris : la fiche part, le nombre baisse, et le reste', async ({
        page,
    }) => {
        await poserLesFavoris(page, FILM_ET_SERIES);
        await ouvrirLesFavoris(page);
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
        await expect(page.locator('.fav-pills')).toBeVisible();
        expect(await choisir(page, 'series', 1, true)).toBe(1);
        await expect(fiches).toHaveCount(1);
        await sousLeDoigt(fiches.first());
    });

    test('120 films : chacun compté, le dernier atteint en défilant', async ({
        page,
    }) => {
        const films: Favori[] = [];
        for (let n = 0; n < 120; n += 1) {
            films.push({
                cle: `movie:${98000 + n}`,
                type: 'movie',
                titre: `Film ${n + 1}`,
            });
        }
        await poserLesFavoris(page, films);
        await ouvrirLesFavoris(page);

        const affiches = page.locator('.fav-family__covers app-content-card');
        await expect(affiches).toHaveCount(120);
        await sousLeDoigt(affiches.first());
        await atteinteAuDoigt(affiches.last());

        expect(await choisir(page, 'movie', 120, true)).toBe(120);
        const fiches = fichesDe(page, 'movie');
        await expect(fiches).toHaveCount(120);
        await sousLeDoigt(fiches.first());
        await atteinteAuDoigt(fiches.last());
    });

    test('aucun favori : l’écran vide se voit', async ({ page }) => {
        await poserLesFavoris(page, []);
        await ouvrirLesFavoris(page);
        const titre = page.locator('.fav-empty .fav-empty__title');
        await expect(titre).toBeVisible();
        await sousLeDoigt(titre);
    });
});

test.describe('@telephone le téléphone couché et le PC gardent leurs fiches', () => {
    for (const [nom, ecran, tactile] of [
        ['le téléphone couché', COUCHE, true],
        ['le PC', PC, false],
    ] as const) {
        test.describe(`${nom}`, () => {
            test.use(
                tactile
                    ? { viewport: ecran, hasTouch: true, isMobile: true }
                    : { viewport: ecran }
            );

            test(`${nom} : autant de fiches que leur nombre, à leur place`, async ({
                page,
                browserName,
            }) => {
                test.skip(
                    tactile && browserName !== 'chromium',
                    'Touch-screen emulation (isMobile) targets Chromium'
                );
                if (tactile) {
                    // Couché, la chaîne posée comme les autres favoris : le
                    // Direct couché n'est pas ce que cet essai regarde.
                    await poserLesFavoris(page, [
                        { cle: 'live:99201', type: 'live', titre: 'Chaîne' },
                        ...FILM_ET_SERIES,
                    ]);
                } else {
                    const direct = await poserLesFavoris(page, FILM_ET_SERIES);
                    await etoilerUneChaine(page, direct, false);
                }
                await ouvrirLesFavoris(page);
                for (const [genre, attendu] of [
                    ['live', 1],
                    ['movie', 1],
                    ['series', 2],
                ] as const) {
                    const nombreEcrit = await choisir(
                        page,
                        genre,
                        attendu,
                        tactile
                    );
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
                    console.log(`${nom} ${genre} : ${places.join(' | ')}`);
                }
            });
        });
    }
});
