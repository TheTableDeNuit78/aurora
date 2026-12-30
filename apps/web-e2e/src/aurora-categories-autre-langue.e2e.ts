import { gzipSync } from 'node:zlib';
import type { APIRequestContext, Browser, Page } from '@playwright/test';
import { expect, startInEnglish, test } from './fixtures';
import { AURORA_STORAGE_BACKEND_URL } from './aurora-storage-backend.helpers';
import { MOCK_SERVER } from './xtream-series-playback.fixture';

/**
 * 4-3 (C119 4, choix-1811.md:53 : « La puce « ⊘ N d'une autre langue » et son
 * toast (Direct, Films, Séries) : le réglage existe, rien ne dit combien il
 * cache. Avis : oui. » ; Hugo, 24 nov. 2026 : oui).
 *
 * Sous « Tout », la colonne dit combien de catégories « N'afficher que le
 * français » cache — ni cachées ni montrées à la main — et la puce ouvre
 * « Catégories à afficher » ; là, « Tout » dit combien restent cachées, dans
 * le dialogue (4-3-TOAST-SUR-ENREGISTRER-F1 : plus de toast sur son pied). Au
 * téléphone, Films ouvre ce dialogue sans la colonne, donc sans la puce : il
 * marque lui-même chaque autre langue (Hugo, 29 déc. 2026 à 16:17). Un
 * navigateur servi par le PC (`#c=` comme son QR) lit les listes du PC ; le
 * téléphone et le grand écran ont chacun leur dessin. Le PC (Electron) lit sa
 * base : ses essais jest (context-foreign-hidden-chip.component.spec.ts).
 */
/** Un compte par processus d'essai (`--repeat-each`). */
const PORTAL = {
    id: `foreign-chip-${process.pid}`,
    title: 'Foreign chip portal',
};
const ACCOUNT = { username: 'user1', password: 'pass1' };
const CODE = 'foreign-chip-code';
const TELEPHONE = { width: 390, height: 844 };
const GRAND = { width: 1280, height: 800 };
const CATALOG = `${AURORA_STORAGE_BACKEND_URL}/v1/aurora/catalog/${PORTAL.id}/movie`;
const CHIP = 'context-foreign-hidden-chip';

interface Categorie {
    readonly id: number;
    readonly xtreamId: number;
    readonly name: string;
    readonly title: string;
    /** La marque du PC : 1 gardée (française, ou montrée à la main), 0 non. */
    readonly fr: number;
}

/**
 * Les films du PC : deux français, Comédie cachée à la main ; DE et EN
 * cachées par l'option ; IT montrée à la main (gardée par le PC).
 */
const CATEGORIES: readonly Categorie[] = [
    { id: 7, xtreamId: 201, name: 'FR | Action', title: 'Film Action', fr: 1 },
    {
        id: 8,
        xtreamId: 202,
        name: 'FR | Comédie',
        title: 'Film Comédie',
        fr: 1,
    },
    { id: 9, xtreamId: 203, name: 'DE | Kino', title: 'Film Kino', fr: 0 },
    { id: 10, xtreamId: 204, name: 'EN | Drama', title: 'Film Drama', fr: 0 },
    { id: 11, xtreamId: 205, name: 'IT | Cinema', title: 'Film Cinema', fr: 1 },
];

/** Le catalogue des films comme le PC le pose. */
function pcCatalog(
    version: string,
    hidden: readonly number[],
    kept: readonly number[] = []
) {
    const fr = (c: Categorie) => (kept.includes(c.xtreamId) ? 1 : c.fr);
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
            fr: fr(c),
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
            fr: fr(c),
        })),
    };
}

async function putCatalog(
    request: APIRequestContext,
    instanceId: string,
    version: string,
    hidden: readonly number[],
    kept: readonly number[] = []
): Promise<void> {
    const put = await request.put(CATALOG, {
        headers: {
            'x-aurora-mirror': '1',
            'x-iptvnator-instance-id': instanceId,
            'content-type': 'application/json',
            'content-encoding': 'gzip',
        },
        data: gzipSync(JSON.stringify(pcCatalog(version, hidden, kept))),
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

/**
 * Un navigateur servi par le PC, téléphone ou grand écran ; il ne voit que le
 * compte de l'essai (la base du serveur est commune aux e2e qui tournent en
 * même temps : aurora-telephone-francais-cachees.e2e.ts).
 */
async function newPage(browser: Browser, phone: boolean): Promise<Page> {
    const context = await browser.newContext({
        serviceWorkers: 'block',
        viewport: phone ? TELEPHONE : GRAND,
        hasTouch: phone,
        isMobile: phone,
    });
    await context.addInitScript(startInEnglish);
    const page = await context.newPage();
    await page.route('**/assets/app-config.js', (route) =>
        route.fulfill({
            contentType: 'application/javascript',
            body: `window.__IPTVNATOR_CONFIG__ = { BACKEND_URL: ${JSON.stringify(AURORA_STORAGE_BACKEND_URL)} };\n`,
        })
    );
    await page.route(/^https:\/\//, (route) => route.abort());
    await page.route(
        (url) =>
            url.origin === new URL(AURORA_STORAGE_BACKEND_URL).origin &&
            url.pathname === '/v1/sources',
        async (route) => {
            if (route.request().method() !== 'GET') return route.fallback();
            const headers = { ...route.request().headers() };
            delete headers['if-none-match'];
            const response = await route.fetch({ headers });
            const liste = (await response.json()) as {
                entries: { source: { id: string } }[];
            };
            await route.fulfill({
                response,
                json: {
                    ...liste,
                    entries: liste.entries.filter(
                        (entry) => entry.source.id === PORTAL.id
                    ),
                },
            });
        }
    );
    return page;
}

/** La capture de la case (avant : sur l'ancien code ; après : le neuf). */
async function capture(page: Page, name: string): Promise<void> {
    const dir = process.env['CAPTURE_DIR'];
    if (!dir) return;
    const tag = process.env['CAPTURE_TAG'] ?? 'apres';
    await page
        .screenshot({ path: `${dir}/4-3-AUTRE-LANGUE-${name}-${tag}.png` })
        .catch(() => undefined);
}

/** Le navigateur rejoint son PC, puis ouvre les Films du compte. */
async function ouvrirFilms(page: Page): Promise<void> {
    await page.goto(`/#c=${CODE}`);
    await expect.poll(() => new URL(page.url()).hash).toBe('');
    await page.goto(`/workspace/xtreams/${PORTAL.id}/vod`);
}

/** « Catégories à afficher », ouvert : ses cinq lignes. */
async function gestion(page: Page) {
    const dialogue = page.locator('app-category-management-dialog');
    await expect(dialogue.locator('.category-item')).toHaveCount(5, {
        timeout: 20_000,
    });
    return dialogue;
}

test.use({ testIdAttribute: 'data-test-id' });

test.describe('4-3 « ⊘ N in another language » sous « Tout » @self-hosted', () => {
    test.describe.configure({ mode: 'serial' });
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'One shared server database; touch emulation targets Chromium'
    );

    test('au téléphone : « Catégories à afficher » d’un coup, les autres langues dites, la phrase de « Tout » dans le dialogue, puis les pastilles suivent le PC', async ({
        browser,
        request,
    }) => {
        test.setTimeout(120_000);
        const { instanceId } = await (
            await request.get(`${AURORA_STORAGE_BACKEND_URL}/v1/instance`)
        ).json();
        await seedPortal(request);
        await putCatalog(request, instanceId, 'v1', [202]);
        const page = await newPage(browser, true);
        try {
            await ouvrirFilms(page);
            const pastilles = () =>
                page
                    .getByTestId('catalog-category-pill')
                    .evaluateAll((toutes) =>
                        toutes
                            .map((p) => p.getAttribute('data-category-id'))
                            .filter((id) => id)
                            .sort()
                    );
            await expect
                .poll(pastilles, { timeout: 30_000 })
                .toEqual(['201', '205']);
            const liste = page.getByTestId('catalog-category-pills-all-list');
            await expect(liste).toBeEnabled({ timeout: 20_000 });
            await liste.tap();
            const dialogue = await gestion(page);
            // DE et EN, d'une autre langue : dites, et décochées. IT est
            // montrée à la main, Comédie cachée à la main.
            for (const id of ['203', '204']) {
                const ligne = dialogue.locator(
                    `.category-item[data-category-id="${id}"]`
                );
                await expect(ligne.locator('.category-language')).toContainText(
                    'other language'
                );
                await expect(ligne.locator('input')).not.toBeChecked();
            }
            await capture(page, 'TELEPHONE');

            // « All » coche Comédie ; DE et EN restent décochées : il le dit,
            // dans le dialogue, sous « Tout » (4-3-TOAST-SUR-ENREGISTRER-F1 :
            // un toast se posait 7 s sur « Enregistrer »).
            await dialogue.locator('.bulk-action').first().tap();
            await expect(
                dialogue.locator('.category-foreign-note')
            ).toContainText('2 categories stay hidden', { timeout: 10_000 });
            await expect(page.locator('mat-snack-bar-container')).toHaveCount(
                0
            );
            // Rien ne couvre « Enregistrer » : son centre est à lui.
            const enregistrer = dialogue.locator('button[mat-flat-button]');
            await expect(enregistrer).toHaveText('Save');
            expect(
                await enregistrer.evaluate((bouton) => {
                    const r = bouton.getBoundingClientRect();
                    const dessus = document.elementFromPoint(
                        r.x + r.width / 2,
                        r.y + r.height / 2
                    );
                    return dessus !== null && bouton.contains(dessus);
                })
            ).toBe(true);
            await capture(page, 'TOUT');
            await dialogue.locator('button[mat-button]').tap();
            await expect(dialogue).toBeHidden();

            // Sur le PC : DE montrée à la main, EN cachée à la main ; il
            // repose son catalogue. La pastille de DE arrive.
            await putCatalog(request, instanceId, 'v2', [202, 204], [203]);
            await expect
                .poll(
                    async () => {
                        await page.evaluate(() =>
                            document.dispatchEvent(
                                new Event('visibilitychange')
                            )
                        );
                        return pastilles();
                    },
                    { timeout: 30_000 }
                )
                .toEqual(['201', '203', '205']);
        } finally {
            await page.context().close();
            await request.delete(
                `${AURORA_STORAGE_BACKEND_URL}/v1/playlists/${PORTAL.id}`
            );
        }
    });

    test('au grand écran : la puce en tête de la colonne ouvre « Catégories à afficher »', async ({
        browser,
        request,
    }) => {
        test.setTimeout(120_000);
        const { instanceId } = await (
            await request.get(`${AURORA_STORAGE_BACKEND_URL}/v1/instance`)
        ).json();
        await seedPortal(request);
        await putCatalog(request, instanceId, 'v1', [202]);
        const page = await newPage(browser, false);
        try {
            await ouvrirFilms(page);
            const puce = page.getByTestId(CHIP);
            await expect(puce).toHaveText('2 in another language', {
                timeout: 30_000,
            });
            // En tête de la liste, au-dessus de la 1re catégorie. La colonne
            // de la vitrine a « All » (`context-show-all`) : la puce juste
            // dessous. Celle d'IPTVnator, ici (2 catégories, le navigateur :
            // diag-1305, ni vitrine ni « All »), sous son titre.
            const premiere = page
                .locator('app-workspace-context-panel .category-item')
                .first();
            await expect(premiere).toBeVisible();
            const boitePuce = await puce.boundingBox();
            const boitePremiere = await premiere.boundingBox();
            expect(boitePuce).not.toBeNull();
            expect(boitePremiere).not.toBeNull();
            const hautPuce = boitePuce?.y ?? -1;
            const basPuce = hautPuce + (boitePuce?.height ?? 0);
            expect(basPuce).toBeLessThanOrEqual((boitePremiere?.y ?? 0) + 1);
            const tout = page.getByTestId('context-show-all');
            if ((await tout.count()) > 0) {
                const boiteTout = await tout.boundingBox();
                const basTout = (boiteTout?.y ?? 0) + (boiteTout?.height ?? 0);
                expect(hautPuce).toBeGreaterThanOrEqual(basTout - 1);
                expect(hautPuce - basTout).toBeLessThan(12);
            }
            await capture(page, 'GRAND-ECRAN');
            await puce.click();
            await gestion(page);
        } finally {
            await page.context().close();
            await request.delete(
                `${AURORA_STORAGE_BACKEND_URL}/v1/playlists/${PORTAL.id}`
            );
        }
    });
});
