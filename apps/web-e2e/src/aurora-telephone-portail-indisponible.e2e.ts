import { gzipSync } from 'node:zlib';
import type { APIRequestContext, Browser, Page } from '@playwright/test';
import { expect, startInEnglish, test } from './fixtures';
import { AURORA_STORAGE_BACKEND_URL } from './aurora-storage-backend.helpers';
import { MOCK_SERVER } from './xtream-series-playback.fixture';

/**
 * 3R-DIRECT-VIDE-PORTAIL-INDISPO-F5 (Hugo, 9 déc. 2026 à 19:14, capture du
 * téléphone, le fournisseur en panne : « Portail indisponible — Le catalogue
 * enregistré est affiché », et Direct à « 0 chaînes · 0 avec programme »,
 * « Aucun contenu dans cette catégorie »).
 *
 * Le téléphone, servi par le PC (`#c=` comme son QR), lit le catalogue que le
 * PC a posé sur son serveur. Le fournisseur ne répond plus : le PC le dit à
 * chaque requête (HTTP 200 et son corps d'erreur, web-backend-app.ts). Direct
 * et Films montrent alors le catalogue du PC sous le bandeau. Avant : la
 * source du téléphone rendait un catalogue enregistré toujours vide (0 chaîne
 * sous le bandeau), et une séance qui n'avait pas encore ouvert la liste —
 * Films toujours (`movies` cherché, `vod` gardé) — ne montrait rien.
 *
 * Le serveur des e2e n'a pas de PC derrière lui : l'essai pose le catalogue
 * par les mêmes routes que le PC (`x-aurora-mirror`), comme
 * aurora-telephone-categories-gerer.e2e.ts. Données synthétiques.
 */
const PORTAL = { id: 'phone-portal-down', title: 'Phone portal down' };
/** Le même, dont le PC n'a encore posé aucune liste. */
const SANS_LISTE = {
    id: 'phone-portal-down-late',
    title: 'Phone portal down, lists late',
};
const ACCOUNT = { username: 'user1', password: 'pass1' };
const CODE = 'phone-portal-down-code';
const TELEPHONE = { width: 390, height: 844 };
const PORT = new URL(AURORA_STORAGE_BACKEND_URL).port;
/** Ce que le PC répond quand le fournisseur ne laisse entrer personne. */
const PANNE = {
    message: 'Bad Gateway (ECONNREFUSED)',
    status: 502,
    code: 'ECONNREFUSED',
};

const CHAINES = ['Synthetic News', 'Synthetic Sport'];
const FILMS = ['Synthetic Film A', 'Synthetic Film B'];

/** Un catalogue comme le PC le pose : ses ids, une catégorie, ses titres. */
function pcCatalog(
    type: 'live' | 'movie',
    titles: readonly string[],
    portal: typeof PORTAL
) {
    return {
        version: `down-${type}`,
        type,
        categories: [
            {
                id: 7,
                name: type === 'live' ? 'FR | Infos' : 'FR | Action',
                playlist_id: portal.id,
                type: type === 'live' ? 'live' : 'movies',
                xtream_id: 301,
                hidden: false,
                fr: 1,
            },
        ],
        items: titles.map((title, index) => ({
            id: 100 + index,
            category_id: 7,
            title,
            rating: '7',
            added: String(1_700_000_000 + index),
            poster_url: null,
            epg_channel_id: type === 'live' ? `guide.${index}` : null,
            tv_archive: null,
            tv_archive_duration: null,
            direct_source: null,
            xtream_id: 500 + index,
            type,
            backdrop_url: null,
            release_year: type === 'live' ? null : 2020,
            fr: 1,
        })),
    };
}

async function putCatalog(
    request: APIRequestContext,
    type: 'live' | 'movie',
    titles: readonly string[],
    portal = PORTAL
): Promise<void> {
    const { instanceId } = await (
        await request.get(`${AURORA_STORAGE_BACKEND_URL}/v1/instance`)
    ).json();
    const catalog = `${AURORA_STORAGE_BACKEND_URL}/v1/aurora/catalog/${portal.id}`;
    const put = await request.put(`${catalog}/${type}`, {
        headers: {
            'x-aurora-mirror': '1',
            'x-iptvnator-instance-id': instanceId,
            'content-type': 'application/json',
            'content-encoding': 'gzip',
        },
        data: gzipSync(JSON.stringify(pcCatalog(type, titles, portal))),
    });
    expect(put.status()).toBe(204);
}

async function seedPortal(
    request: APIRequestContext,
    portal = PORTAL
): Promise<void> {
    await request.delete(
        `${AURORA_STORAGE_BACKEND_URL}/v1/playlists/${portal.id}`
    );
    // Le PC oublie les listes d'un compte effacé quand on les redemande
    // (`aurora-catalog-router.ts`) : sinon un essai rejoué retrouve celles
    // du premier passage.
    const oubliees = await request.get(
        `${AURORA_STORAGE_BACKEND_URL}/v1/aurora/catalog/${portal.id}`
    );
    expect(oubliees.status()).toBe(404);
    const created = await request.put(
        `${AURORA_STORAGE_BACKEND_URL}/v1/playlists/${portal.id}`,
        {
            data: {
                _id: portal.id,
                title: portal.title,
                serverUrl: MOCK_SERVER,
                ...ACCOUNT,
            },
        }
    );
    expect(created.ok()).toBe(true);
}

/**
 * Un téléphone servi par le PC ; le fournisseur en panne : chaque requête
 * Xtream reçoit la réponse du PC qui le dit. Les requêtes vues sont comptées.
 */
async function newPhoneProviderDown(browser: Browser): Promise<{
    page: Page;
    xtream: string[];
    fournisseur: { enPanne: boolean };
}> {
    const context = await browser.newContext({
        serviceWorkers: 'block',
        viewport: TELEPHONE,
        hasTouch: true,
        isMobile: true,
    });
    await context.addInitScript(startInEnglish);
    const page = await context.newPage();
    await page.route('**/assets/app-config.js', (route) =>
        route.fulfill({
            contentType: 'application/javascript',
            body: `window.__IPTVNATOR_CONFIG__ = { BACKEND_URL: ${JSON.stringify(AURORA_STORAGE_BACKEND_URL)} };\n`,
        })
    );
    // Rien vers Internet : ni TMDB ni affiches.
    await page.route('https://**', (route) => route.abort());
    const xtream: string[] = [];
    const fournisseur = { enPanne: true };
    await page.route(
        (url) => url.port === PORT && url.pathname === '/xtream',
        (route) => {
            xtream.push(
                new URL(route.request().url()).searchParams.get('action') ?? ''
            );
            return fournisseur.enPanne
                ? route.fulfill({ json: PANNE })
                : route.continue();
        }
    );
    await page.goto(`/#c=${CODE}`);
    await expect.poll(() => new URL(page.url()).hash).toBe('');
    return { page, xtream, fournisseur };
}

/** L'écran tel quel ; une page déjà fermée ne fait pas tomber l'essai. */
async function capture(page: Page, nom: string): Promise<void> {
    await page
        .screenshot({ path: test.info().outputPath(nom) })
        .catch(() => undefined);
}

test.use({ testIdAttribute: 'data-test-id' });

/**
 * Les grilles de la page et leurs cartes, pour un rouge qui dit pourquoi
 * (11 déc. 2026 à 09:28 : 0 carte trouvée par `.grid-list--aurora`, la
 * capture montrait les 2 films).
 */
async function releveGrilles(page: Page): Promise<string> {
    return page
        .evaluate(() =>
            JSON.stringify(
                [...document.querySelectorAll('app-grid-list')].map((g) => ({
                    classes: g.className,
                    cartes: g.querySelectorAll('.grid-list__grid > mat-card')
                        .length,
                    titres: [...g.querySelectorAll('mat-card[title]')].map(
                        (c) => c.getAttribute('title')
                    ),
                }))
            )
        )
        .catch(() => 'page fermée');
}

test.describe('@telephone le portail indisponible : le catalogue du PC reste affiché @self-hosted', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'One shared server database; touch emulation targets Chromium'
    );

    test('Direct, puis Films, montrent le catalogue du PC sous « Portal unavailable »', async ({
        browser,
        request,
    }) => {
        test.setTimeout(150_000);
        await seedPortal(request);
        await putCatalog(request, 'live', CHAINES);
        await putCatalog(request, 'movie', FILMS);
        const { page, xtream } = await newPhoneProviderDown(browser);
        try {
            await test.step('Direct montre les chaînes du PC sous « Portal unavailable », pas 0', async () => {
                try {
                    await page.goto(`/workspace/xtreams/${PORTAL.id}/live`);

                    const bandeau = page.getByTestId('xtream-offline-warning');
                    await expect(bandeau).toBeVisible({ timeout: 30_000 });
                    await expect(bandeau).toContainText('Portal unavailable');
                    const grille = page.locator(
                        'app-grid-list#live-channel-tiles'
                    );
                    await expect(
                        grille.locator('mat-card.grid-card--tile')
                    ).toHaveCount(CHAINES.length, { timeout: 20_000 });
                    for (const nom of CHAINES)
                        await expect(grille).toContainText(nom);
                    // L'en-tête compte le compte entier (C63 A) : avant, « 0 channels ».
                    await expect(
                        page.getByTestId('live-page-counts')
                    ).toContainText('2 channels · 2 with a guide');
                    // Le fournisseur a bien été demandé (la panne vue), et jamais
                    // pour la liste : elle vient du PC.
                    expect(xtream).not.toContain('get_live_streams');
                    expect(xtream).not.toContain('get_live_categories');
                    expect(xtream.length).toBeGreaterThan(0);
                } finally {
                    // Prise aussi quand l'essai tombe : la capture « avant » de
                    // l'ancien code (Playwright n'en garde aucune d'un rouge ici).
                    await capture(page, 'direct-portail-indisponible.png');
                }
            });

            await test.step('Films montre les films du PC sous « Portal unavailable »', async () => {
                try {
                    // Une séance neuve, qui n'a pas encore ouvert la liste des films ;
                    // les requêtes de Direct ne comptent plus.
                    xtream.length = 0;
                    await page.goto(`/workspace/xtreams/${PORTAL.id}/vod`);

                    const bandeau = page.getByTestId('xtream-offline-warning');
                    await expect(bandeau).toBeVisible({ timeout: 30_000 });
                    await expect(bandeau).toContainText('Portal unavailable');
                    const cartes = page.locator(
                        'app-grid-list .grid-list__grid > mat-card'
                    );
                    await expect(cartes).toHaveCount(FILMS.length, {
                        timeout: 30_000,
                    });
                    // Sous la bande « Portal unavailable », la vitrine s'éteint
                    // (category-content-showcase.ts : !layout.noticeAbove()) : les
                    // cartes sont celles d'IPTVnator, sans `title` ; leur nom est
                    // écrit sous l'affiche, ou sur elle quand seules les affiches
                    // restent.
                    expect(
                        (
                            await cartes.evaluateAll((liste) =>
                                liste.map((c) =>
                                    (
                                        c.querySelector(
                                            'mat-card-actions .title, .cover-title-overlay__text'
                                        )?.textContent ?? ''
                                    ).trim()
                                )
                            )
                        ).sort()
                    ).toEqual([...FILMS].sort());
                    expect(xtream).not.toContain('get_vod_streams');
                    expect(xtream).not.toContain('get_vod_categories');
                    expect(xtream.length).toBeGreaterThan(0);
                } finally {
                    await capture(page, 'films-portail-indisponible.png');
                    test.info().annotations.push({
                        type: 'grilles',
                        description: await releveGrilles(page),
                    });
                }
            });
        } finally {
            await page.context().close();
        }
    });

    /**
     * DEFAUT-TEL-LISTE-DU-PC-JAMAIS-REPRISE-F3 (24 déc. 2026) : le fournisseur
     * en panne et rien encore du PC, le téléphone montre son erreur ; la liste
     * du PC arrive ensuite. Avant, « rien » était gardé toute la séance :
     * l'erreur restait, « Réessayer » compris.
     */
    test('la liste du PC arrivée après l’erreur est prise toute seule, dans Direct puis dans Films', async ({
        browser,
        request,
    }) => {
        test.setTimeout(150_000);
        await seedPortal(request, SANS_LISTE);
        const { page, xtream, fournisseur } =
            await newPhoneProviderDown(browser);
        const tuiles = page.locator(
            'app-grid-list#live-channel-tiles mat-card.grid-card--tile'
        );
        const cartes = page.locator(
            'app-grid-list .grid-list__grid > mat-card'
        );
        try {
            await test.step('sans liste, Direct dit que le portail est indisponible', async () => {
                await page.goto(`/workspace/xtreams/${SANS_LISTE.id}/live`);
                await expect(
                    page.locator('app-playlist-error-view')
                ).toContainText('Portal unavailable', { timeout: 30_000 });
                await capture(page, 'direct-sans-liste.png');
            });

            await test.step('la liste de Direct arrive : ses chaînes viennent seules', async () => {
                await putCatalog(request, 'live', CHAINES, SANS_LISTE);
                try {
                    // Un passage toutes les 15 s, puis l'état du fournisseur.
                    await expect(tuiles).toHaveCount(CHAINES.length, {
                        timeout: 25_000,
                    });
                } finally {
                    await capture(page, 'direct-liste-arrivee.png');
                }
                await expect(
                    page.locator('app-playlist-error-view')
                ).toHaveCount(0);
            });

            await test.step('Films, encore sans liste, prend la sienne de même', async () => {
                await page.getByTestId('bottom-tab-movies').tap();
                await expect(page).toHaveURL(/\/vod/);
                await expect(tuiles).toHaveCount(0);
                await expect(cartes).toHaveCount(0);
                await capture(page, 'films-sans-liste.png');
                await putCatalog(request, 'movie', FILMS, SANS_LISTE);
                try {
                    await expect(cartes).toHaveCount(FILMS.length, {
                        timeout: 25_000,
                    });
                } finally {
                    await capture(page, 'films-liste-arrivee.png');
                }
            });
            // Tout vient du PC : aucune liste demandée au fournisseur.
            expect(
                xtream.filter((action) => /_streams|_categories/.test(action))
            ).toEqual([]);

            // DEFAUT-FILMS-VIDE-AU-RETOUR-D-INTERNET-F3 : une section jamais
            // lue restait vide, le fournisseur revenu et « Check again » dit.
            await test.step('le fournisseur revenu, Séries se charge', async () => {
                const bandeau = page.getByTestId('xtream-offline-warning');
                await page.getByTestId('bottom-tab-series').tap();
                await expect(page).toHaveURL(/\/series/);
                await expect(bandeau).toBeVisible();
                await expect(cartes).toHaveCount(0);
                fournisseur.enPanne = false;
                await bandeau.getByRole('button').tap();
                await expect(bandeau).toHaveCount(0);
                try {
                    await expect(cartes.first()).toBeVisible({
                        timeout: 25_000,
                    });
                } finally {
                    await capture(page, 'series-fournisseur-revenu.png');
                }
                expect(xtream).toContain('get_series');
                // Ce que le PC a donné reste, sans être redemandé.
                expect(xtream).not.toContain('get_live_streams');
                expect(xtream).not.toContain('get_vod_streams');
            });
        } finally {
            await page.context().close();
        }
    });
});
