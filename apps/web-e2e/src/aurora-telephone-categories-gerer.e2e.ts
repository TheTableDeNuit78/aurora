import { gzipSync } from 'node:zlib';
import type { APIRequestContext, Browser, Page } from '@playwright/test';
import { expect, startInEnglish, test } from './fixtures';
import { AURORA_STORAGE_BACKEND_URL } from './aurora-storage-backend.helpers';
import { pictureForCase } from './case-picture.helpers';
import { MOCK_SERVER } from './xtream-series-playback.fixture';

/**
 * 3R-TEL-CATEGORIES-GERER-F5 (Hugo, 8 déc. 2026, TESTS.md : « je ne peux pas
 * coche ce que je veux dans les categories comme sur le pc […] j'aimerais
 * comme avoir sur pc cache nimporte quelle cate dans direct pareil pour film
 * et serie » ; « je vois les categoris mais comme j'ai dis plus haut
 * impossible de cache ou montre une ou des categoris » ; 19:17, « B » : une
 * seule liste, celle du PC).
 *
 * Le téléphone, servi par le PC (`#c=` comme son QR), lit le catalogue que le
 * PC a posé sur son serveur. Son « Gérer les catégories » a maintenant les
 * cases du PC, la catégorie cachée comprise ; l'enregistrer envoie la demande
 * au serveur, que le PC prend, écrit dans sa base, puis repose son catalogue.
 * Le serveur des e2e n'a pas de PC derrière lui : l'essai joue le PC par les
 * mêmes routes (`x-aurora-mirror`), comme le fait `hosted-categories-relay.ts`
 * (ses essais : `hosted-categories-relay.spec.ts`).
 */
const PORTAL = { id: 'phone-categories', title: 'Phone categories portal' };
const ACCOUNT = { username: 'user1', password: 'pass1' };
const CODE = 'phone-categories-code';
const TELEPHONE = { width: 390, height: 844 };
const CATALOG = `${AURORA_STORAGE_BACKEND_URL}/v1/aurora/catalog/${PORTAL.id}/movie`;
const REQUESTS = `${AURORA_STORAGE_BACKEND_URL}/v1/aurora/categories/requests`;
/** Les cartes de Films (aurora-telephone-films.e2e.ts). */
const CARTES = 'app-grid-list.grid-list--aurora .grid-list__grid > mat-card';

/** Les catégories de films du PC : 201, 202, 203 ; un titre chacune. */
const CATEGORIES = [
    { id: 7, xtreamId: 201, name: 'FR | Action', title: 'Film Action' },
    { id: 8, xtreamId: 202, name: 'FR | Comédie', title: 'Film Comédie' },
    { id: 9, xtreamId: 203, name: 'FR | Policier', title: 'Film Policier' },
];

/** Le catalogue des films comme le PC le pose, `hidden` : les ids cachés. */
function pcCatalog(version: string, hidden: readonly number[]) {
    return {
        version,
        type: 'movie',
        categories: CATEGORIES.map((c) => ({
            id: c.id,
            name: c.name,
            playlist_id: PORTAL.id,
            type: 'movies',
            xtream_id: c.xtreamId,
            hidden: hidden.includes(c.xtreamId),
            fr: 1,
        })),
        items: CATEGORIES.map((c, index) => ({
            id: 100 + index,
            category_id: c.id,
            title: c.title,
            rating: '7',
            added: String(1_700_000_000 + index),
            poster_url: null,
            epg_channel_id: null,
            tv_archive: null,
            tv_archive_duration: null,
            direct_source: null,
            xtream_id: 500 + index,
            type: 'movie',
            backdrop_url: null,
            release_year: 2020,
            fr: 1,
        })),
    };
}

/** Les en-têtes du PC sur son serveur (`hosted-server-mirror.ts`). */
const pcHeaders = (instanceId: string) => ({
    'x-aurora-mirror': '1',
    'x-iptvnator-instance-id': instanceId,
});

async function putCatalog(
    request: APIRequestContext,
    instanceId: string,
    version: string,
    hidden: readonly number[]
): Promise<void> {
    const put = await request.put(CATALOG, {
        headers: {
            ...pcHeaders(instanceId),
            'content-type': 'application/json',
            'content-encoding': 'gzip',
        },
        data: gzipSync(JSON.stringify(pcCatalog(version, hidden))),
    });
    expect(put.status()).toBe(204);
}

async function seedPortal(request: APIRequestContext): Promise<void> {
    await request.delete(
        `${AURORA_STORAGE_BACKEND_URL}/v1/playlists/${PORTAL.id}`
    );
    const created = await request.put(
        `${AURORA_STORAGE_BACKEND_URL}/v1/playlists/${PORTAL.id}`,
        {
            data: {
                _id: PORTAL.id,
                title: PORTAL.title,
                serverUrl: MOCK_SERVER,
                ...ACCOUNT,
            },
        }
    );
    expect(created.ok()).toBe(true);
}

/** Un téléphone (`newAuroraServerPage`, à la taille d'un téléphone). */
async function newPhone(browser: Browser): Promise<Page> {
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
    await page.route(/^https:\/\//, (route) => route.abort());
    return page;
}

/** Les ids des pastilles (sans « Tout »). */
async function pastilles(page: Page): Promise<string[]> {
    return page
        .getByTestId('catalog-category-pills')
        .getByTestId('catalog-category-pill')
        .evaluateAll((liste) =>
            liste
                .map((p) => p.getAttribute('data-category-id') ?? '')
                .filter((id) => id !== '')
        );
}

/** Le nom entier de chaque carte de « Tout », trié. */
async function cartes(page: Page): Promise<string[]> {
    return (
        await page
            .locator(CARTES)
            .evaluateAll((liste) =>
                liste.map((carte) => (carte.getAttribute('title') ?? '').trim())
            )
    ).sort();
}

/** Le téléphone rejoint son PC, puis ouvre les Films du compte. */
async function ouvrirFilms(page: Page): Promise<void> {
    await page.goto(`/#c=${CODE}`);
    await expect.poll(() => new URL(page.url()).hash).toBe('');
    await page.goto(`/workspace/xtreams/${PORTAL.id}/vod`);
    await expect
        .poll(() => pastilles(page), { timeout: 30_000 })
        .toEqual(['201', '202']);
}

/** « Catégories (N) » : le dialogue, d'un coup. */
async function ouvrirGestion(page: Page) {
    const liste = page.getByTestId('catalog-category-pills-all-list');
    await expect(liste).toBeEnabled({ timeout: 20_000 });
    await liste.tap();
    // L'image d'abord, sur ce qui s'ouvre, boîte ou page : celle d'avant se
    // prend sur l'ancien code, où la suite tombe.
    await expect(
        page.locator('.category-item').filter({ visible: true }).first()
    ).toBeVisible({ timeout: 20_000 });
    await pictureForCase(page, 'DEFAUT-TELEPHONE-CATEGORIES-PAGE-EN-TROP-F1');
    const dialogue = page.locator('app-category-management-dialog');
    await expect(dialogue.locator('.category-item')).toHaveCount(3, {
        timeout: 20_000,
    });
    return dialogue;
}

/** Chaque ligne du dialogue : [id du fournisseur, cochée]. */
async function lignes(dialogue: ReturnType<Page['locator']>) {
    return dialogue
        .locator('.category-item')
        .evaluateAll((liste) =>
            liste.map((ligne) => [
                ligne.getAttribute('data-category-id'),
                ligne
                    .querySelector('mat-checkbox input')
                    ?.matches(':checked') ?? null,
            ])
        );
}

/** Le PC : prend la demande du téléphone sur son serveur. */
async function demandeDuTelephone(
    request: APIRequestContext,
    instanceId: string
): Promise<Record<string, unknown>> {
    let prises: Record<string, unknown>[] = [];
    await expect
        .poll(
            async () => {
                const reponse = await request.get(REQUESTS, {
                    headers: pcHeaders(instanceId),
                });
                expect(reponse.status()).toBe(200);
                prises = (await reponse.json()).requests;
                return prises.length;
            },
            { timeout: 20_000 }
        )
        .toBe(1);
    return prises[0];
}

test.use({ testIdAttribute: 'data-test-id' });

test.describe('@telephone « Gérer les catégories » au téléphone, par le PC @self-hosted', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'One shared server database; touch emulation targets Chromium'
    );

    test('gérer les catégories : le PC absent, cachées sur le PC, puis au téléphone comme au PC', async ({
        browser,
        request,
    }) => {
        test.setTimeout(180_000);
        const { instanceId } = await (
            await request.get(`${AURORA_STORAGE_BACKEND_URL}/v1/instance`)
        ).json();
        await seedPortal(request);
        // Le PC a caché « FR | Policier ».
        await putCatalog(request, instanceId, 'v1', [203]);
        const page = await newPhone(browser);
        try {
            await test.step('le PC absent : le dialogue dit l’échec et reste ouvert, rien ne change', async () => {
                await ouvrirFilms(page);
                const dialogue = await ouvrirGestion(page);
                await dialogue
                    .locator('.category-item[data-category-id="201"]')
                    .tap();
                await dialogue.locator('button[mat-flat-button]').tap();

                // Personne ne prend la demande : au bout de 10 s, le serveur la
                // dit inconnue ; le téléphone le dit dans le dialogue, plus en
                // bulle posée sur « Enregistrer ».
                await expect(
                    dialogue.locator('.category-save-failure[role="alert"]')
                ).toBeVisible({ timeout: 30_000 });
                await expect(
                    page.locator('mat-snack-bar-container')
                ).toHaveCount(0);
                await expect(dialogue).toBeVisible();
                expect(await lignes(dialogue)).toEqual([
                    ['201', false],
                    ['202', true],
                    ['203', false],
                ]);
                await dialogue.locator('button[mat-button]').tap();
                await expect(dialogue).toBeHidden();
                await expect
                    .poll(() => pastilles(page))
                    .toEqual(['201', '202']);
            });

            // 3R-TEL-CATEGORIES-PC-VERS-TEL-F5 (Hugo, 8 déc. 2026 à 22:16, TESTS.md :
            // « x mais si je fais l'inverse cache sur pc rien n'est envoye au
            // portable naormal? ») : le téléphone ne relisait le catalogue du PC
            // qu'une fois par séance.
            await test.step('caché ou montré sur le PC : le téléphone suit, au retour sur l’app puis seul', async () => {
                await ouvrirFilms(page);

                // Sur le PC (ou l'autre PC) : Action cachée, Policier montrée ;
                // il repose son catalogue. Le téléphone revient sur l'app.
                await putCatalog(request, instanceId, 'v2', [201]);
                await expect
                    .poll(
                        async () => {
                            await page.evaluate(() =>
                                document.dispatchEvent(
                                    new Event('visibilitychange')
                                )
                            );
                            return pastilles(page);
                        },
                        { timeout: 5_000 }
                    )
                    .toEqual(['202', '203']);
                await expect
                    .poll(() => cartes(page))
                    .toEqual(['Film Comédie', 'Film Policier']);

                // Puis tout montré sur le PC, aucun geste au téléphone : il suit
                // seul, en 15 s au plus.
                await putCatalog(request, instanceId, 'v3', []);
                await expect
                    .poll(() => pastilles(page), { timeout: 20_000 })
                    .toEqual(['201', '202', '203']);
                await expect
                    .poll(() => cartes(page))
                    .toEqual(['Film Action', 'Film Comédie', 'Film Policier']);
                await expect(
                    page.locator('mat-snack-bar-container')
                ).toHaveCount(0);
            });

            await test.step('cacher et montrer comme au PC : la demande part au PC, la liste suit', async () => {
                // Le PC cache de nouveau « FR | Policier », et lui seul.
                await putCatalog(request, instanceId, 'v4', [203]);
                await ouvrirFilms(page);
                // Ni la catégorie cachée, ni son titre (avant : dans « Tout »).
                await expect
                    .poll(() => cartes(page), { timeout: 20_000 })
                    .toEqual(['Film Action', 'Film Comédie']);

                const dialogue = await ouvrirGestion(page);
                // Les cases du PC, la cachée comprise et décochée.
                expect(await lignes(dialogue)).toEqual([
                    ['201', true],
                    ['202', true],
                    ['203', false],
                ]);

                // Action cachée, puis Policier montrée : un toucher à la fois,
                // chacun vu avant le suivant (comme une main).
                await dialogue
                    .locator('.category-item[data-category-id="201"]')
                    .tap();
                await expect
                    .poll(() => lignes(dialogue))
                    .toEqual([
                        ['201', false],
                        ['202', true],
                        ['203', false],
                    ]);
                await dialogue
                    .locator('.category-item[data-category-id="203"]')
                    .tap();
                await expect
                    .poll(() => lignes(dialogue))
                    .toEqual([
                        ['201', false],
                        ['202', true],
                        ['203', true],
                    ]);
                await dialogue.locator('button[mat-flat-button]').tap();

                // Le PC prend la demande, l'écrit, repose son catalogue, répond.
                const demande = await demandeDuTelephone(request, instanceId);
                expect(demande).toMatchObject({
                    account: PORTAL.id,
                    type: 'movies',
                    hide: [201],
                    show: [202, 203],
                    shownByHand: [],
                });
                // Le téléphone attend la réponse du PC : le dialogue reste ouvert.
                await expect(dialogue).toBeVisible();
                await putCatalog(request, instanceId, 'v5', [201]);
                const reponse = await request.put(
                    `${REQUESTS}/${encodeURIComponent(String(demande['id']))}`,
                    { headers: pcHeaders(instanceId), data: { ok: true } }
                );
                expect(reponse.ok()).toBe(true);

                await expect(dialogue).toBeHidden({ timeout: 20_000 });
                await expect
                    .poll(() => pastilles(page), { timeout: 20_000 })
                    .toEqual(['202', '203']);
                await expect
                    .poll(() => cartes(page), { timeout: 20_000 })
                    .toEqual(['Film Comédie', 'Film Policier']);
                await expect(
                    page.locator('mat-snack-bar-container')
                ).toHaveCount(0);
            });
        } finally {
            await page.context().close();
            await request.delete(
                `${AURORA_STORAGE_BACKEND_URL}/v1/playlists/${PORTAL.id}`
            );
        }
    });
});
