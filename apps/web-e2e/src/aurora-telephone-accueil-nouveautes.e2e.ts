import type { APIRequestContext } from '@playwright/test';
import { expect, test } from './fixtures';
import {
    AURORA_STORAGE_BACKEND_URL,
    newAuroraServerPage,
} from './aurora-storage-backend.helpers';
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

test.describe('@telephone l’Accueil a les nouveautés du PC @self-hosted', () => {
    test.describe.configure({ mode: 'serial' });
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'One shared server database'
    );

    test('« Nouveaux films », « Nouvelles séries » et la vitrine, sans historique ni favoris', async ({
        browser,
        request,
    }) => {
        test.setTimeout(90_000);
        await seedPortal(request);
        await putPcRecent(request);
        const page = await newAuroraServerPage(browser);
        try {
            await page.setViewportSize(TELEPHONE);
            await page.route('https://**', (route) => route.abort());
            await page.route(`${IMAGES}/**`, (route) =>
                route.fulfill({ contentType: 'image/png', body: PIXEL })
            );
            await page.route(`${RELAY}/status`, (route) =>
                route.fulfill({ json: { available: false } })
            );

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

            await filmCard.click();
            await expect(page).toHaveURL(
                new RegExp(
                    `/xtreams/${PORTAL.id}/vod/${FILM.categoryId}/${FILM.xtreamId}`
                )
            );
        } finally {
            await page.context().close();
            await request.delete(
                `${AURORA_STORAGE_BACKEND_URL}/v1/playlists/${PORTAL.id}`
            );
        }
    });
});
