import { gzipSync } from 'node:zlib';
import type { APIRequestContext, Browser, Page, Route } from '@playwright/test';
import { pictureForCase } from './case-picture.helpers';
import { expect, startInEnglish, test } from './fixtures';
import { AURORA_STORAGE_BACKEND_URL } from './aurora-storage-backend.helpers';
import { MOCK_SERVER } from './xtream-series-playback.fixture';

/**
 * 3R-FR-SEUL-TELEPHONE-F5 (Hugo, 8 déc. 2026 à 22:29 : « fait le mtn pour
 * que dufrancais » ; 19:40 : « pas encore test sur le telephone »).
 *
 * Au téléphone, cocher ou décocher « N'afficher que le français » remontre,
 * comme au PC (C414 A), les catégories cachées que l'option garde : le
 * téléphone lit les listes du PC (19:17, « B ») et lui demande de les montrer,
 * par la même demande que son « Gérer les catégories »
 * (aurora-telephone-categories-gerer.e2e.ts). Le PC est joué ici dans le
 * navigateur du téléphone (ses routes) : la file des demandes du serveur est
 * commune à tous les e2e, et un faux PC qui la vide prendrait celle d'un autre
 * essai qui tourne en même temps. Le catalogue, lui, passe par le vrai
 * serveur, comme le PC le pose.
 */
/** Un compte par processus d'essai : deux répétitions en même temps ne se
 * suppriment pas leur compte (`--repeat-each`). */
const PORTAL = {
    id: `phone-french-switch-${process.pid}`,
    title: 'Phone French switch',
};
const ACCOUNT = { username: 'user1', password: 'pass1' };
const CODE = 'phone-french-switch-code';
const TELEPHONE = { width: 390, height: 844 };
const CATALOG = `${AURORA_STORAGE_BACKEND_URL}/v1/aurora/catalog/${PORTAL.id}/movie`;
const REQUESTS = `${AURORA_STORAGE_BACKEND_URL}/v1/aurora/categories/requests`;

/** Les catégories de films du PC, un titre chacune ; 204 d'une autre langue. */
const CATEGORIES = [
    { id: 7, xtreamId: 201, name: 'FR | Action', title: 'Film Action', fr: 1 },
    {
        id: 8,
        xtreamId: 202,
        name: 'FR | Comédie',
        title: 'Film Comédie',
        fr: 1,
    },
    {
        id: 9,
        xtreamId: 203,
        name: 'FR | Policier',
        title: 'Film Policier',
        fr: 1,
    },
    { id: 10, xtreamId: 204, name: 'EN | Drama', title: 'Film Drama', fr: 0 },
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
            fr: c.fr,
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
            fr: c.fr,
        })),
    };
}

/** Le PC pose son catalogue sur son serveur (`hosted-server-mirror.ts`). */
async function putCatalog(
    request: APIRequestContext,
    instanceId: string,
    version: string,
    hidden: readonly number[]
): Promise<void> {
    const put = await request.put(CATALOG, {
        headers: {
            'x-aurora-mirror': '1',
            'x-iptvnator-instance-id': instanceId,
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

/** Un téléphone servi par le PC (comme `newPhone` de l'e2e de la gestion). */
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
    // Ce téléphone ne voit que le compte de l'essai (`GET /v1/sources`, sa
    // liste des comptes) : la base du serveur est commune aux e2e qui tournent
    // en même temps, et la bascule vaut pour chaque compte (celui
    // d'aurora-telephone-categories-gerer.e2e.ts aussi). Sans `If-None-Match` :
    // jamais un 304 sans corps à filtrer.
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

interface Demande {
    readonly id: string;
    readonly account: string;
    readonly type: string;
    readonly hide: number[];
    readonly show: number[];
}

/**
 * Le PC, joué dans le navigateur du téléphone : il prend chaque demande
 * (202), puis la dit prise tant que l'essai n'a pas répondu ; absent, il ne
 * la connaît pas (404, ce que dit le serveur quand personne ne l'a prise en
 * 10 s). Le contrôle CORS d'avant (OPTIONS) va au vrai serveur.
 */
async function fauxPc(page: Page) {
    const demandes: Demande[] = [];
    const reponses = new Map<string, boolean>();
    let absent = false;
    const repondre = (route: Route, status: number, json: unknown) =>
        route.fulfill({
            status,
            headers: {
                'access-control-allow-origin':
                    route.request().headers()['origin'] ?? '*',
                'cache-control': 'no-store',
            },
            json,
        });
    await page.route(REQUESTS, async (route) => {
        if (route.request().method() !== 'POST') return route.fallback();
        demandes.push(route.request().postDataJSON() as Demande);
        await repondre(route, 202, { state: 'pending' });
    });
    await page.route(`${REQUESTS}/*`, async (route) => {
        if (route.request().method() !== 'GET') return route.fallback();
        const id = decodeURIComponent(
            new URL(route.request().url()).pathname.split('/').pop() ?? ''
        );
        const ok = reponses.get(id);
        if (absent) return repondre(route, 404, { error: 'unknown_request' });
        await repondre(
            route,
            200,
            ok === undefined ? { state: 'taken' } : { state: 'done', ok }
        );
    });
    return {
        demandes,
        /** La n-ième demande du téléphone, quand elle arrive. */
        async demande(n: number): Promise<Demande> {
            await expect
                .poll(() => demandes.length, { timeout: 30_000 })
                .toBeGreaterThanOrEqual(n);
            return demandes[n - 1];
        },
        repond(demande: Demande, ok: boolean): void {
            reponses.set(demande.id, ok);
        },
        part(): void {
            absent = true;
        },
    };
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

/** Le téléphone rejoint son PC, puis va aux Films du compte. */
async function allerAuxFilms(page: Page): Promise<void> {
    await page.goto(`/#c=${CODE}`);
    await expect.poll(() => new URL(page.url()).hash).toBe('');
    await page.goto(`/workspace/xtreams/${PORTAL.id}/vod`);
}

/** Les Films, leurs pastilles là. */
async function ouvrirFilms(page: Page): Promise<void> {
    await allerAuxFilms(page);
    // Coché (par défaut) : ni les deux cachées, ni l'anglaise.
    await expect
        .poll(() => pastilles(page), { timeout: 30_000 })
        .toEqual(['201', '202']);
}

/** Dans les Réglages du téléphone, « Français seul » décoché et enregistré. */
async function decocherFrancaisSeul(page: Page): Promise<void> {
    await page.goto('/workspace/settings/general');
    const bouton = page.locator(
        '[data-test-id="show-french-content-only-toggle"] [role="switch"]'
    );
    await expect(bouton).toBeVisible({ timeout: 20_000 });
    await expect(bouton).toHaveAttribute('aria-checked', 'true');
    await bouton.click();
    await expect(bouton).toHaveAttribute('aria-checked', 'false');
    const enregistrer = page.locator('[data-test-id="save-settings"]');
    await enregistrer.click();
    // La sauvegarde n'attend pas le PC.
    await expect(enregistrer).toBeHidden();
}

/** Retour aux Films : ses pastilles. */
async function revenirAuxFilms(page: Page, attendues: string[]) {
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/xtreams/${PORTAL.id}/vod`));
    await expect
        .poll(() => pastilles(page), { timeout: 30_000 })
        .toEqual(attendues);
}

test.use({ testIdAttribute: 'data-test-id' });

test.describe('@telephone « Français seul » remontre les catégories cachées, par le PC @self-hosted', () => {
    test.describe.configure({ mode: 'serial' });
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'One shared server database; touch emulation targets Chromium'
    );

    let instanceId = '';
    test.beforeEach(async ({ request }) => {
        instanceId = (
            await (
                await request.get(`${AURORA_STORAGE_BACKEND_URL}/v1/instance`)
            ).json()
        ).instanceId;
        await seedPortal(request);
        // Le PC a caché « FR | Policier » et « EN | Drama ».
        await putCatalog(request, instanceId, 'v1', [203, 204]);
    });

    test.afterEach(async ({ request }) => {
        await request.delete(
            `${AURORA_STORAGE_BACKEND_URL}/v1/playlists/${PORTAL.id}`
        );
    });

    test('décochée : le PC montre les deux cachées, et le téléphone le dit', async ({
        browser,
        request,
    }) => {
        test.setTimeout(120_000);
        const page = await newPhone(browser);
        const pc = await fauxPc(page);
        try {
            await ouvrirFilms(page);
            await decocherFrancaisSeul(page);

            const demande = await pc.demande(1);
            expect(demande).toMatchObject({
                account: PORTAL.id,
                type: 'movies',
                hide: [],
                show: [203, 204],
            });
            // Ni « shownByHand » : les exceptions de la main ne bougent pas.
            expect(demande).not.toHaveProperty('shownByHand');
            // Le PC écrit, repose son catalogue, puis répond.
            await putCatalog(request, instanceId, 'v2', []);
            pc.repond(demande, true);

            // L'enregistrement dit d'abord « Success! Configuration was
            // saved. », puis le mot du PC le remplace : le temps que le premier
            // s'efface, les deux sont là (vu le 10 déc. 2026 à 09:27 : « strict
            // mode violation », deux mat-snack-bar-container). Celui du PC se
            // cherche par son texte.
            const message = page.locator('mat-snack-bar-container', {
                hasText: 'Settings saved · 2 hidden categories show again',
            });
            await expect(message).toBeVisible({ timeout: 30_000 });
            await expect(
                message.getByRole('button', { name: 'Undo' })
            ).toBeVisible();
            // Rien d'autre à montrer : une seule demande.
            expect(pc.demandes).toHaveLength(1);

            // Décochée : toutes les langues, les deux cachées comprises.
            await revenirAuxFilms(page, ['201', '202', '203', '204']);
        } finally {
            await page.context().close();
        }
    });

    test('« Undo » : le PC recache exactement les deux', async ({
        browser,
        request,
    }) => {
        test.setTimeout(120_000);
        const page = await newPhone(browser);
        const pc = await fauxPc(page);
        try {
            await ouvrirFilms(page);
            await decocherFrancaisSeul(page);
            const demande = await pc.demande(1);
            await putCatalog(request, instanceId, 'v2', []);
            pc.repond(demande, true);
            const message = page.locator('mat-snack-bar-container');
            await message
                .getByRole('button', { name: 'Undo' })
                .tap({ timeout: 30_000 });

            const annulee = await pc.demande(2);
            expect(annulee).toMatchObject({
                account: PORTAL.id,
                type: 'movies',
                hide: [203, 204],
                show: [],
            });
            await putCatalog(request, instanceId, 'v3', [203, 204]);
            // La réponse lue, le téléphone relit le catalogue que le PC a posé.
            const relu = page.waitForResponse(
                (response) =>
                    response.url().startsWith(CATALOG) &&
                    response.request().method() === 'GET'
            );
            pc.repond(annulee, true);
            await relu;
            await expect(
                page.locator('mat-snack-bar-container', {
                    hasText: "Couldn't hide them again",
                })
            ).toHaveCount(0);

            // Recachées : décochée, il ne reste que les deux autres.
            await revenirAuxFilms(page, ['201', '202']);
        } finally {
            await page.context().close();
        }
    });

    // Le mobile, 4.64 : tout le français caché, les Films étaient vides sans
    // un mot ; au PC, la colonne le dit en haut (C406 C), et ce téléphone,
    // tenu debout, ne la montre pas.
    test('tout le français caché : les Films le disent, « Show them » les remontre, « Undo » les recache', async ({
        browser,
        request,
    }) => {
        test.setTimeout(120_000);
        await putCatalog(request, instanceId, 'v1-4', [201, 202, 203, 204]);
        const page = await newPhone(browser);
        const pc = await fauxPc(page);
        try {
            await allerAuxFilms(page);
            const rangee = page.getByTestId('catalog-category-pills');
            await expect(rangee).toBeVisible({ timeout: 30_000 });
            await expect.poll(() => pastilles(page)).toEqual([]);
            const avis = page
                .locator('app-context-french-hidden-notice.is-on-page')
                .getByTestId('context-french-hidden-notice');
            await expect(avis).toContainText(
                'Your 3 French categories are hidden',
                { timeout: 30_000 }
            );
            // Une ligne à lui, sous les pastilles et avant les outils.
            const [haut, mot, bas] = await Promise.all(
                [rangee, avis, page.getByTestId('catalog-toolbar-tools')].map(
                    (e) => e.boundingBox()
                )
            );
            if (!haut || !mot || !bas) throw new Error('Pas à l’écran');
            expect(mot.y).toBeGreaterThanOrEqual(haut.y + haut.height);
            expect(bas.y).toBeGreaterThanOrEqual(mot.y + mot.height);
            expect(mot.x).toBeGreaterThanOrEqual(0);
            expect(mot.x + mot.width).toBeLessThanOrEqual(TELEPHONE.width);
            await pictureForCase(page, 'tel-francais-cachees');

            await avis.getByRole('button', { name: 'Show them' }).tap();
            const demande = await pc.demande(1);
            expect(demande).toMatchObject({
                account: PORTAL.id,
                type: 'movies',
                hide: [],
                show: [201, 202, 203],
            });
            expect(demande).not.toHaveProperty('shownByHand');
            await putCatalog(request, instanceId, 'v2-4', [204]);
            pc.repond(demande, true);
            await expect
                .poll(() => pastilles(page), { timeout: 30_000 })
                .toEqual(['201', '202', '203']);
            await expect(avis).toHaveCount(0);

            await page
                .locator('mat-snack-bar-container', {
                    hasText: '3 categories shown again',
                })
                .getByRole('button', { name: 'Undo' })
                .tap({ timeout: 30_000 });
            const annulee = await pc.demande(2);
            expect(annulee).toMatchObject({
                account: PORTAL.id,
                type: 'movies',
                hide: [201, 202, 203],
                show: [],
            });
            await putCatalog(request, instanceId, 'v3-4', [201, 202, 203, 204]);
            pc.repond(annulee, true);
            await expect(avis).toBeVisible({ timeout: 30_000 });
            await expect
                .poll(() => pastilles(page), { timeout: 30_000 })
                .toEqual([]);
        } finally {
            await page.context().close();
        }
    });

    test('le PC absent : le téléphone le dit, rien ne change', async ({
        browser,
    }) => {
        test.setTimeout(120_000);
        const page = await newPhone(browser);
        const pc = await fauxPc(page);
        pc.part();
        try {
            await ouvrirFilms(page);
            await decocherFrancaisSeul(page);

            // Après « Success! Configuration was saved. », qui s'efface : par
            // son texte (les deux sont là un instant).
            await expect(
                page.locator('mat-snack-bar-container', {
                    hasText:
                        "The PC isn't answering: the hidden categories stay hidden.",
                })
            ).toBeVisible({ timeout: 30_000 });
            // Arrêté à la première demande sans réponse.
            expect(pc.demandes).toHaveLength(1);
            await revenirAuxFilms(page, ['201', '202']);
        } finally {
            await page.context().close();
        }
    });
});
