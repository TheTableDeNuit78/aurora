import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
    AURORA_STORAGE_BACKEND_URL,
    newAuroraServerPage,
} from './aurora-storage-backend.helpers';
import { fulfillBytes, makeSoundClip } from './phone-relay.fixture';
import { MOCK_SERVER } from './xtream-series-playback.fixture';

/**
 * 3R-TEL-ACCUEIL-NOUVEAUTES-F5 et 3R-TEL-ACCUEIL-VITRINE-ABSENTE-F5 (Hugo, 10
 * déc. 2026 à 14:52 : « j'ai pas nouvelle série, nouveau film comme sur le
 * PC. Et je sais pas pourquoi de temps en temps j'ai pas la vitrine ») : le
 * téléphone n'a pas de base ; le PC dépose sur son serveur les nouveautés
 * que lit son propre Accueil (`/v1/aurora/recent`, `hosted-recent-push.ts`),
 * avec « Français seulement » coché et sans. Le téléphone en fait ses deux
 * rangées, sous sa propre case, et sa vitrine les met en avant — avant, sans
 * historique ni favoris, elle n'avait rien à montrer.
 *
 * Le dépôt du PC est joué ici par la requête qu'il envoie (son en-tête et
 * l'identité du serveur) ; données synthétiques.
 *
 * L'idée 174 (Hugo, 22 déc. 2026) : « Sur ton PC : le titre — Continuer ici »,
 * tout en haut de ce même Accueil. Le serveur des e2e n'a pas de PC derrière
 * lui : l'essai joue ses réponses (`pcFilm` dans « qui lit quoi », puis le
 * film rendu) ; de la page du PC au serveur, c'est `hosted-server.e2e.ts`.
 */
const PORTAL = { id: 'phone-recent-home', title: 'Phone recent home' };
const ACCOUNT = { username: 'user1', password: 'pass1' };
const CODE = 'phone-recent-home-code';
const RELAY = `${AURORA_STORAGE_BACKEND_URL}/tmdb`;
const TELEPHONE = { width: 390, height: 844 };
const IMAGES = 'https://images.recent.test';
const PIXEL = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
);
/** `category_id`: the PC base's own id of the category, as its Home has it. */
const FILM = { title: 'Synthetic Newest Film', xtreamId: 4242, categoryId: 1 };
const SERIES = { title: 'Synthetic Newest Series', xtreamId: 5252 };
const ENGLISH = { title: 'Synthetic English Film', xtreamId: 4343 };

const row = (
    title: string,
    xtreamId: number,
    type: 'movie' | 'series',
    added: number,
    categoryId = 1
) => ({
    id: xtreamId,
    playlist_id: PORTAL.id,
    playlist_name: PORTAL.title,
    category_id: categoryId,
    xtream_id: xtreamId,
    title,
    type,
    added: String(added),
    added_at: String(added),
    poster_url: `${IMAGES}/poster-${xtreamId}.png`,
    backdrop_url: `${IMAGES}/wide-${xtreamId}.png`,
});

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

/** What the PC puts: « French only » ticked, and the box unticked. */
async function putPcRecent(request: APIRequestContext): Promise<void> {
    const { instanceId } = await (
        await request.get(`${AURORA_STORAGE_BACKEND_URL}/v1/instance`)
    ).json();
    const film = row(FILM.title, FILM.xtreamId, 'movie', 1_765_000_002);
    const series = row(SERIES.title, SERIES.xtreamId, 'series', 1_765_000_001);
    const english = row(
        ENGLISH.title,
        ENGLISH.xtreamId,
        'movie',
        1_765_000_003
    );
    const put = await request.put(
        `${AURORA_STORAGE_BACKEND_URL}/v1/aurora/recent`,
        {
            headers: {
                'x-aurora-mirror': '1',
                'x-iptvnator-instance-id': instanceId,
                'content-type': 'application/json',
            },
            data: {
                version: `e2e-${Date.now()}`,
                french: { movies: [film], series: [series] },
                all: { movies: [english, film], series: [series] },
            },
        }
    );
    expect(put.status()).toBe(204);
}

/** Where it stands; not drawn, no comparison below holds. */
async function boxOf(shown: Locator) {
    const gone = { x: NaN, y: NaN, width: NaN, height: NaN };
    return (await shown.boundingBox()) ?? gone;
}

/** In the page: when the showcase and the PC's card were first drawn. */
function watchHome(): void {
    const drawn: Record<string, number> = {};
    (window as unknown as { homeDrawn: typeof drawn }).homeDrawn = drawn;
    const look = () => {
        for (const id of ['dashboard-hero', 'dashboard-pc-film'])
            if (
                !drawn[id] &&
                document
                    .querySelector(`[data-test-id="${id}"]`)
                    ?.getBoundingClientRect().height
            )
                drawn[id] = performance.now();
        requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
}

/** How long after the showcase the card came, in ms; before it: negative. */
const cardAfterHero = (page: Page) =>
    page.evaluate(() => {
        const { homeDrawn } = window as unknown as {
            homeDrawn: Record<string, number>;
        };
        return homeDrawn['dashboard-pc-film'] - homeDrawn['dashboard-hero'];
    });

/** The PC's film, left at this second of a 30 s clip. */
const LEFT_AT = 14;

/**
 * The PC behind the phone's server (idea 174): `plays` a real film of the
 * mock provider from now on, and lets it go when the phone asks. The film is
 * given as an .mp4: the page's own player plays it.
 */
async function pcBehind(page: Page, request: APIRequestContext) {
    const query = new URLSearchParams({
        ...ACCOUNT,
        action: 'get_vod_streams',
    });
    const [film] = (await (
        await request.get(`${MOCK_SERVER}/player_api.php?${query}`)
    ).json()) as { stream_id: number | string; category_id: string }[];
    const sheet = `/workspace/xtreams/${PORTAL.id}/vod/${film.category_id}/${film.stream_id}`;
    const asked: string[] = [];
    let pcFilm: { title: string; image: string } | undefined;
    const server = (path: RegExp) => (url: URL) =>
        url.origin === AURORA_STORAGE_BACKEND_URL && path.test(url.pathname);

    await page.route(server(/^\/v1\/aurora\/playing$/), (route) =>
        route.request().method() === 'GET'
            ? route.fulfill({ json: { stopped: [], pc: [], pcFilm } })
            : route.fallback()
    );
    await page.route(server(/^\/v1\/aurora\/tv\/requests/), (route) => {
        if (route.request().method() === 'POST') {
            asked.push(route.request().postDataJSON().kind);
            pcFilm = undefined;
            return route.fulfill({ status: 202, json: {} });
        }
        const taken = {
            playlistId: PORTAL.id,
            position: {
                playlistId: PORTAL.id,
                contentXtreamId: Number(film.stream_id),
                contentType: 'vod',
                positionSeconds: LEFT_AT,
                durationSeconds: 30,
            },
            at: Date.now(),
            url: sheet,
            state: null,
        };
        return route.fulfill({
            json: { state: 'done', result: { kind: 'take-film', film: taken } },
        });
    });
    await page.route(server(/\/xtream$/), async (route) => {
        const response = await route.fetch();
        const json = await response.json();
        const info = json?.payload ?? json;
        if (info?.movie_data) info.movie_data.container_extension = 'mp4';
        await route.fulfill({ response, json });
    });
    // No sound relay behind this server: the film plays as it is.
    await page.route(server(/^\/v1\/aurora\/audio-relay/), (route) =>
        route.fulfill({ status: 404 })
    );
    const clip = makeSoundClip({ indexFirst: true });
    await page.route(`${MOCK_SERVER}/movie/**`, (route) =>
        fulfillBytes(route, clip)
    );
    return {
        asked,
        sheet,
        plays: (title: string) => {
            pcFilm = { title, image: `${IMAGES}/pc-film.png` };
        },
    };
}

test.describe('@telephone l’Accueil a les nouveautés du PC @self-hosted', () => {
    test.describe.configure({ mode: 'serial' });
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'One shared server database'
    );

    test('« Nouveaux films », « Nouvelles séries » et la vitrine, sans historique ni favoris ; le film du PC, continué ici', async ({
        browser,
        request,
    }, testInfo) => {
        test.setTimeout(150_000);
        await seedPortal(request);
        await putPcRecent(request);
        // Au doigt : la vitrine et les rangées ont leur forme du téléphone.
        const page = await newAuroraServerPage(browser, {
            viewport: TELEPHONE,
            hasTouch: true,
            isMobile: true,
        });
        const capture = (name: string) =>
            page.screenshot({
                animations: 'disabled',
                path: testInfo.outputPath(name),
            });
        try {
            // The pictures of this Home are read by Hugo: in French.
            await page.addInitScript(() =>
                localStorage.setItem('iptvnator:preferred-language', 'fr')
            );
            await page.route(/^https:\/\//, (route) => route.abort());
            await page.route(`${IMAGES}/**`, (route) =>
                route.fulfill({ contentType: 'image/png', body: PIXEL })
            );
            await page.route(`${RELAY}/status`, (route) =>
                route.fulfill({ json: { available: false } })
            );

            const pc = await pcBehind(page, request);

            await page.goto(`/#c=${CODE}`);
            await expect.poll(() => new URL(page.url()).hash).toBe('');

            const films = page.locator(
                '[data-test-id="dashboard-xtream-recently-added-rail"]'
            );
            const series = page.locator(
                '[data-test-id="dashboard-xtream-recent-series-rail"]'
            );
            const hero = page.locator('[data-test-id="dashboard-hero"]');
            // Souples : sans les nouveautés, l'essai dit les trois absents.
            // Ni historique ni favoris : la vitrine tient aux nouveautés.
            await expect.soft(hero).toBeVisible({ timeout: 30_000 });
            await expect.soft(films).toBeVisible({ timeout: 30_000 });
            await expect.soft(series).toBeVisible({ timeout: 30_000 });
            await expect(hero).toContainText(/Synthetic Newest (Film|Series)/);

            const filmCard = films.getByRole('link', { name: FILM.title });
            await expect(filmCard).toBeVisible();
            // « Français seulement » coché au téléphone (par défaut) : la
            // liste du PC avec la case cochée, sans le film anglais.
            await expect(
                films.getByRole('link', { name: ENGLISH.title })
            ).toHaveCount(0);

            await expect(
                series.getByRole('link', { name: SERIES.title })
            ).toBeVisible();

            // The PC plays nothing: no card.
            const card = page.locator('[data-test-id="dashboard-pc-film"]');
            await expect(card).toHaveCount(0);
            await capture('accueil-film-du-pc-avant.png');

            await filmCard.click();
            await expect(page).toHaveURL(
                new RegExp(
                    `/xtreams/${PORTAL.id}/vod/${FILM.categoryId}/${FILM.xtreamId}`
                )
            );

            await test.step('« Sur ton PC : le titre — Continuer ici » (idée 174)', async () => {
                pc.plays('Synthetic PC Film');
                await page.goBack();
                // Relu toutes les 15 s, et dès que l'Accueil revient.
                await expect(card).toBeVisible({ timeout: 25_000 });
                await expect(card).toContainText('Sur ton PC');
                await expect(card).toContainText('Synthetic PC Film');

                // Aurora ouverte quand le film joue déjà, le PC vérifié un peu
                // après l'Accueil, comme sur un Wi-Fi : la carte vient avec la
                // vitrine, elle ne pousse pas la page deux secondes plus tard.
                await page.route(
                    `${AURORA_STORAGE_BACKEND_URL}/v1/instance`,
                    async (route) => {
                        await new Promise((later) => setTimeout(later, 300));
                        await route.fallback();
                    }
                );
                await page.addInitScript(watchHome);
                await page.reload();
                await expect(hero).toBeVisible({ timeout: 30_000 });
                await expect(card).toBeVisible({ timeout: 25_000 });
                expect(await cardAfterHero(page)).toBeLessThan(1_000);

                // La page rouverte n'a plus le mot de la fiche d'avant :
                // l'image est pour Hugo.
                const at = await boxOf(card);
                const under = await boxOf(hero);
                const button = await boxOf(card.getByRole('button'));
                await capture('accueil-film-du-pc.png');
                // Tout en haut, au-dessus de la vitrine, sans dépasser ; le
                // bouton assez grand pour un doigt.
                expect(at.y + at.height).toBeLessThanOrEqual(under.y);
                expect(at.x).toBeGreaterThanOrEqual(0);
                expect(at.x + at.width).toBeLessThanOrEqual(TELEPHONE.width);
                expect(button.height).toBeGreaterThanOrEqual(48);

                await card
                    .getByRole('button', { name: 'Continuer ici' })
                    .click();
                await expect(page).toHaveURL(new RegExp(`${pc.sheet}$`));
                expect(pc.asked).toEqual(['take-film']);
                const video = page
                    .locator('app-portal-inline-player video')
                    .first();
                const second = () =>
                    video.evaluate(
                        (media: HTMLVideoElement) => media.currentTime
                    );
                await expect
                    .poll(second, { timeout: 30_000 })
                    .toBeGreaterThan(1);
                // read once: attendre laisserait un film parti du début y arriver
                expect(await second()).toBeGreaterThanOrEqual(LEFT_AT);
            });
        } finally {
            await page.context().close();
            await request.delete(
                `${AURORA_STORAGE_BACKEND_URL}/v1/playlists/${PORTAL.id}`
            );
        }
    });
});
