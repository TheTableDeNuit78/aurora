import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect as baseExpect, test } from './fixtures';
import {
    addXtreamPortal,
    DEFAULT_PASSWORD,
    DEFAULT_USERNAME,
    interceptXtreamRequests,
    MOCK_SERVER,
    routeMovieClip,
    selectWebPlayer,
} from './xtream-series-playback.fixture';
import { openBarTab } from './workspace-bar.helpers';
import { xtreamLiveTile } from './xtream-live-channel.helpers';
import { showRecentKind } from './xtream-collection-helpers';

// Like xtream-favorites-availability.e2e.ts, every page.goto and reload here
// restarts the app past « Preparing your library », many times a test.
// Under load, on 30 Nov 2026 at 12:07, « conflicting catalog identity… » ran
// out of the 5 s poll after a reload, the restore backup not yet cleared;
// alone, three times green. So the file waits as long as its neighbour and
// server-settings.e2e.ts, which restart the app as often.
const expect = baseExpect.configure({ timeout: 20_000 });
test.describe.configure({ timeout: 90_000 });

test.beforeEach(async ({ page, request }) => {
    await request.post(`${MOCK_SERVER}/reset?username=user1&password=pass1`);
    await page.goto('/');
    await interceptXtreamRequests(page);
});

/** What the parts before it saved goes; the account stays. */
async function forgetSaved(page: Page): Promise<void> {
    await page.goto('/');
    await page.evaluate(() => {
        for (const key of Object.keys(localStorage)) {
            if (
                /^xtream-(favorites$|recent-items$|collection-items$|playback-positions$|restore-)/.test(
                    key
                )
            ) {
                localStorage.removeItem(key);
            }
        }
        sessionStorage.clear();
    });
}

/** The same, then the account’s films, drawn: where a test starts once it added its account. */
async function freshPortal(page: Page, playlistPath: string): Promise<void> {
    await forgetSaved(page);
    await page.goto(`${playlistPath}/vod`);
    await expect(page.locator('.category-item').first()).toBeVisible();
}

/** The star answers at the click; its write follows. A page left in between
 * keeps the favorites of before the click. */
async function savedFavorites(
    page: Page,
    playlistId: string,
    count: number
): Promise<void> {
    await expect
        .poll(() =>
            page.evaluate(
                (id) =>
                    JSON.parse(
                        localStorage.getItem('xtream-favorites') ?? '{}'
                    )[id]?.length,
                playlistId
            )
        )
        .toBe(count);
}

test('@xtream @collections a replaced provider entry never takes the place of the saved one: from Recent, unwatched, by its detail, and listed in two categories', async ({
    page,
    request,
}) => {
    test.setTimeout(360_000);
    await addXtreamPortal(page, { name: 'Unwatched Replacement Portal' });
    const playlistPath = new URL(page.url()).pathname.replace(/\/vod.*$/, '');
    const rawId = playlistPath.split('/').pop();
    if (!rawId) throw new Error('Missing playlist ID');
    const playlistId = decodeURIComponent(rawId);

    // First, as it answers no catalog of its own: the routes of the next
    // parts stay, the last one set answering first.
    await test.step('a cold Recent heart cannot remove a different saved favorite', async () => {
        await page.evaluate((id) => {
            const original = {
                id: 42,
                xtream_id: 42,
                type: 'live',
                title: 'Original saved channel',
                poster_url: '',
                category_id: '1',
                tmdb_id: 100,
            };
            const replacement = {
                ...original,
                title: 'Viewed replacement channel',
                tmdb_id: 200,
            };
            localStorage.setItem(
                'xtream-favorites',
                JSON.stringify({ [id]: ['live:42'] })
            );
            localStorage.setItem(
                'xtream-collection-items',
                JSON.stringify({ [id]: { 'live:42': original } })
            );
            localStorage.setItem(
                'xtream-recent-items',
                JSON.stringify({
                    [id]: [
                        {
                            id: 'live:42',
                            viewedAt: '2026-10-01T12:00:00.000Z',
                            collectionItem: replacement,
                        },
                    ],
                })
            );
        }, playlistId);
        await page.goto('/workspace/global-recent');
        await page.reload();
        // The rows and their stars live on « Chaînes » (« Tout » shows the
        // history's own rows, T16).
        await showRecentKind(page, 'live');
        const recent = page
            .locator('app-channel-list-item')
            .filter({ hasText: 'Viewed replacement channel' });
        await expect(recent).toBeVisible();
        await recent.hover();
        const heart = recent.locator('.favorite-button');
        await expect(heart).toHaveAttribute('aria-pressed', 'false');
        await heart.click();
        await expect(
            page.getByText(
                'This source replaced an item you saved. Remove the older entry from Favorites before adding this one.',
                { exact: true }
            )
        ).toBeVisible();
        await expect(heart).toHaveAttribute('aria-pressed', 'false');
        expect(
            await page.evaluate(
                (id) =>
                    JSON.parse(
                        localStorage.getItem('xtream-favorites') ?? '{}'
                    )[id],
                playlistId
            )
        ).toEqual(['live:42']);
        await page.goto('/workspace/global-favorites');
        // The rows and their stars live on « Chaînes » (« Tout » shows tiles).
        await page.locator('.fav-pill[data-pill="live"]').click();
        const original = page
            .locator('app-channel-list-item')
            .filter({ hasText: 'Original saved channel' });
        await expect(original).toBeVisible();
        await original.hover();
        await original.locator('.favorite-button').click();
        await expect(original).toHaveCount(0);
        await savedFavorites(page, playlistId, 0);
        await page.goto('/workspace/global-recent');
        await page.reload();
        await showRecentKind(page, 'live');
        await expect(recent).toBeVisible();
        await recent.hover();
        await heart.click();
        await expect(heart).toHaveAttribute('aria-pressed', 'true');
        await savedFavorites(page, playlistId, 1);
        await page.goto('/workspace/global-favorites');
        await page.locator('.fav-pill[data-pill="live"]').click();
        await expect(
            page
                .locator('app-channel-list-item')
                .filter({ hasText: 'Viewed replacement channel' })
        ).toBeVisible();
        await expect(original).toHaveCount(0);
    });

    await test.step('favoriting an unwatched replacement preserves shared Recent metadata', async () => {
        const response = await request.get(`${MOCK_SERVER}/player_api.php`, {
            params: {
                username: DEFAULT_USERNAME,
                password: DEFAULT_PASSWORD,
                action: 'get_live_streams',
            },
        });
        const channel = (await response.json())[0];
        await page.route('**/localhost:3000/xtream**', async (route) => {
            const original = new URL(route.request().url());
            if (original.searchParams.get('action') !== 'get_live_streams')
                return route.fallback();
            const url = new URL(`${MOCK_SERVER}/xtream`);
            original.searchParams.forEach((value, key) => {
                if (key !== 'targetId') url.searchParams.set(key, value);
            });
            const response = await route.fetch({ url: url.toString() });
            const body = await response.json();
            for (const item of body.payload)
                if (item.stream_id === channel.stream_id) {
                    item.name = 'Unwatched replacement channel';
                    item.tmdb_id = 200;
                }
            await route.fulfill({ response, json: body });
        });
        await freshPortal(page, playlistPath);
        await page.evaluate(
            ({ id, channel }) => {
                const key = `live:${channel.stream_id}`;
                localStorage.setItem(
                    'xtream-favorites',
                    JSON.stringify({ [id]: [key] })
                );
                localStorage.setItem(
                    'xtream-collection-items',
                    JSON.stringify({
                        [id]: {
                            [key]: {
                                id: channel.stream_id,
                                xtream_id: channel.stream_id,
                                type: 'live',
                                title: 'Watched original channel',
                                poster_url: '',
                                category_id: channel.category_id,
                                tmdb_id: 100,
                            },
                        },
                    })
                );
                localStorage.setItem(
                    'xtream-recent-items',
                    JSON.stringify({
                        [id]: [
                            { id: key, viewedAt: '2026-10-01T12:00:00.000Z' },
                        ],
                    })
                );
            },
            { id: playlistId, channel }
        );
        await page.goto('/workspace/global-favorites');
        // The rows and their stars live on « Chaînes » (« Tout » shows tiles).
        await page.locator('.fav-pill[data-pill="live"]').click();
        const original = page
            .locator('app-channel-list-item')
            .filter({ hasText: 'Watched original channel' });
        await expect(original).toBeVisible();
        await original.hover();
        await original.locator('.favorite-button').click();
        await expect(original).toHaveCount(0);
        await savedFavorites(page, playlistId, 0);
        await page.goto(`${playlistPath}/live`);
        await page
            .locator(`[data-category-id="${channel.category_id}"]`)
            .first()
            .click();
        // C63 A: the category shows tiles until a channel plays. Playing this one
        // to bring the list would make it watched, so the tile's own star favours
        // it, unwatched.
        const tile = xtreamLiveTile(page, 'Unwatched replacement channel');
        const star = tile.locator('[data-test-id="grid-card-fav"]');
        await expect(tile).toBeVisible();
        await tile.hover();
        await expect(star).toHaveAttribute('aria-pressed', 'false');
        await star.click();
        await expect(star).toHaveAttribute('aria-pressed', 'true');
        await savedFavorites(page, playlistId, 1);
        const replacement = page
            .locator('app-channel-list-item')
            .filter({ hasText: 'Unwatched replacement channel' });
        await page.goto('/workspace/global-recent');
        await page.reload();
        await showRecentKind(page, 'live');
        await expect(original).toBeVisible();
        await expect(replacement).toHaveCount(0);
        await page.goto('/workspace/settings/backup');
        const download = page.waitForEvent('download');
        await page.getByRole('button', { name: 'Export', exact: true }).click();
        const path = await (await download).path();
        if (!path) throw new Error('Missing backup');
        const backup = JSON.parse(await readFile(path, 'utf8'));
        const state = backup.playlists.find(
            (entry: { exportedId: string }) => entry.exportedId === playlistId
        ).userState;
        expect(state.favorites[0].snapshot).toMatchObject({
            title: 'Unwatched replacement channel',
            tmdbId: 200,
        });
        expect(state.recentlyViewed[0]).toMatchObject({
            viewedAt: '2026-10-01T12:00:00.000Z',
            collectionItem: { title: 'Watched original channel', tmdb_id: 100 },
        });
    });

    await test.step('detail identity protects a sparse PWA favorite from a reused provider ID', async () => {
        const response = await request.get(`${MOCK_SERVER}/player_api.php`, {
            params: {
                username: DEFAULT_USERNAME,
                password: DEFAULT_PASSWORD,
                action: 'get_vod_streams',
            },
        });
        const movie = (await response.json())[0];
        let replaced = false;
        await page.route('**/localhost:3000/xtream**', async (route) => {
            const original = new URL(route.request().url());
            const action = original.searchParams.get('action');
            if (action !== 'get_vod_streams' && action !== 'get_vod_info') {
                await route.fallback();
                return;
            }
            const url = new URL(`${MOCK_SERVER}/xtream`);
            original.searchParams.forEach((value, key) => {
                if (key !== 'targetId') url.searchParams.set(key, value);
            });
            const response = await route.fetch({ url: url.toString() });
            const body = await response.json();
            if (action === 'get_vod_streams') {
                for (const item of body.payload) {
                    delete item.tmdb_id;
                    delete item.release_year;
                    if (replaced && item.stream_id === movie.stream_id)
                        Object.assign(item, {
                            name: 'Reused provider entry',
                            tmdb_id: 999,
                            release_year: 2026,
                        });
                }
            } else {
                Object.assign(body.payload.info, {
                    tmdb_id: 949,
                    releasedate: '1995-12-15',
                    o_name: 'Original detail identity',
                });
            }
            await route.fulfill({ response, json: body });
        });
        await freshPortal(page, playlistPath);
        await page
            .locator(`[data-category-id="${movie.category_id}"]`)
            .first()
            .click();
        await page.getByText(movie.name, { exact: true }).first().click();
        await page
            .getByRole('button', { name: 'Add to favorites', exact: true })
            .first()
            .click();
        await expect
            .poll(() =>
                page.evaluate(
                    ({ playlistId, key }) =>
                        JSON.parse(
                            localStorage.getItem('xtream-collection-items') ??
                                '{}'
                        )[playlistId]?.[key]?.tmdb_id,
                    { playlistId, key: `movie:${movie.stream_id}` }
                )
            )
            .toBe(949);
        replaced = true;
        await page.goto(`/workspace/xtreams/${rawId}/vod`);
        await page
            .locator(`[data-category-id="${movie.category_id}"]`)
            .first()
            .click();
        await expect(
            page.getByText('Reused provider entry', { exact: true }).first()
        ).toBeVisible();
        await openBarTab(page, 'Global favorites');
        const originalCard = page.getByRole('button', {
            name: movie.name,
            exact: true,
        });
        await expect(originalCard).toBeVisible();
        await expect(originalCard).toHaveAttribute('aria-disabled', 'true');
        await page.goto('/workspace/settings/backup');
        const download = page.waitForEvent('download');
        await page.getByRole('button', { name: 'Export', exact: true }).click();
        const path = await (await download).path();
        if (!path) throw new Error('Backup download is missing');
        const entry = JSON.parse(await readFile(path, 'utf8')).playlists.find(
            (entry: { exportedId: string }) => entry.exportedId === playlistId
        );
        expect(entry.userState.favorites[0].snapshot).toMatchObject({
            title: movie.name,
            tmdbId: 949,
            releaseYear: 1995,
        });
    });

    await test.step('detail enrichment retains both category listings of one provider ID', async () => {
        let conflictingDuplicate = false;
        const params = {
            username: DEFAULT_USERNAME,
            password: DEFAULT_PASSWORD,
        };
        const movies = await request.get(`${MOCK_SERVER}/player_api.php`, {
            params: { ...params, action: 'get_vod_streams' },
        });
        const movie = (await movies.json())[0];
        const categories = await request.get(`${MOCK_SERVER}/player_api.php`, {
            params: { ...params, action: 'get_vod_categories' },
        });
        const second = (await categories.json()).find(
            (category: { category_id: string }) =>
                String(category.category_id) !== String(movie.category_id)
        );
        if (!second) throw new Error('Missing second mock category');
        await page.route('**/localhost:3000/xtream**', async (route) => {
            const original = new URL(route.request().url());
            const action = original.searchParams.get('action');
            if (action !== 'get_vod_streams' && action !== 'get_vod_info')
                return route.fallback();
            const url = new URL(`${MOCK_SERVER}/xtream`);
            original.searchParams.forEach((value, key) => {
                if (key !== 'targetId') url.searchParams.set(key, value);
            });
            const response = await route.fetch({ url: url.toString() });
            const body = await response.json();
            if (action === 'get_vod_info') {
                Object.assign(body.payload.info, {
                    tmdb_id: 949,
                    releasedate: '1995-12-15',
                });
            } else {
                for (const item of body.payload)
                    if (item.stream_id === movie.stream_id) item.tmdb_id = 949;
                const category = original.searchParams.get('category_id');
                if (!category || category === String(second.category_id))
                    body.payload.push({
                        ...movie,
                        name: 'Duplicate category listing',
                        category_id: second.category_id,
                        tmdb_id: conflictingDuplicate ? 999 : 949,
                    });
            }
            await route.fulfill({ response, json: body });
        });
        await freshPortal(page, playlistPath);
        await page
            .locator(`[data-category-id="${movie.category_id}"]`)
            .first()
            .click();
        await page.getByText(movie.name, { exact: true }).first().click();
        await page
            .getByRole('button', { name: 'Add to favorites', exact: true })
            .click();
        await expect(
            page.getByRole('button', {
                name: 'Remove from favorites',
                exact: true,
            })
        ).toBeVisible();
        await page.getByRole('link', { name: 'Movies', exact: true }).click();
        await page
            .locator(`[data-category-id="${movie.category_id}"]`)
            .first()
            .click();
        await expect(
            page.getByText(movie.name, { exact: true }).first()
        ).toBeVisible();
        await page
            .locator(`[data-category-id="${second.category_id}"]`)
            .first()
            .click();
        await expect(
            page.getByText('Duplicate category listing', { exact: true })
        ).toBeVisible();
        const savedTitle = await page.evaluate((id) => {
            const snapshots: Record<
                string,
                Record<string, { title: string }>
            > = JSON.parse(
                localStorage.getItem('xtream-collection-items') ?? '{}'
            );
            return Object.values(snapshots)
                .map(
                    (items: Record<string, { title: string }>) =>
                        items[`movie:${id}`]?.title
                )
                .find(Boolean);
        }, movie.stream_id);
        if (!savedTitle) throw new Error('Missing saved favorite');
        conflictingDuplicate = true;
        await page.reload();
        await expect(
            page.getByText('Duplicate category listing', { exact: true })
        ).toBeVisible();
        await openBarTab(page, 'Global favorites');
        // One film listed twice, under two names: the card says the one of
        // the list read last, not always the one saved above.
        const named = (name: string) =>
            page.getByRole('button', { name, exact: true });
        const card = named(movie.name).or(named('Duplicate category listing'));
        await expect(card).not.toHaveAttribute('aria-disabled', 'true');
        await card.click();
        await expect(page.locator('app-content-hero')).toBeVisible();
        const remove = page.getByRole('button', {
            name: 'Remove from favorites',
            exact: true,
        });
        await expect(remove).toBeVisible();
        await remove.click();
        await page
            .getByRole('button', { name: 'Add to favorites', exact: true })
            .click();
        await expect(remove).toBeVisible();
        // The hero can render before the detail response rewrite finishes.
        await page.unrouteAll({ behavior: 'wait' });
    });
});

test('@xtream @collections saved favorites keep their identity: cold details, cold and sparse playback, then a missing and a conflicting catalog through reload and export', async ({
    page,
    request,
}) => {
    test.setTimeout(540_000);
    await routeMovieClip(page);
    await selectWebPlayer(page, 'HTML5 video player');
    await addXtreamPortal(page, { name: 'Unwatched Replacement Portal' });
    const playlistPath = new URL(page.url()).pathname.replace(/\/vod.*$/, '');
    const rawId = playlistPath.split('/').pop();
    if (!rawId) throw new Error('Missing playlist ID');
    const playlistId = decodeURIComponent(rawId);
    // Offline for the cold parts: each one’s route hands the catalog on to
    // the one before, so they share it.
    let cold = false;

    const response = await request.get(`${MOCK_SERVER}/player_api.php`, {
        params: {
            username: DEFAULT_USERNAME,
            password: DEFAULT_PASSWORD,
            action: 'get_vod_streams',
        },
    });
    const movie = (await response.json())[0];
    await page.route('**/localhost:3000/xtream**', async (route) => {
        const original = new URL(route.request().url());
        const action = original.searchParams.get('action');
        if (cold && action === 'get_vod_streams') {
            await route.abort();
            return;
        }
        if (action !== 'get_vod_info') {
            await route.fallback();
            return;
        }
        const url = new URL(`${MOCK_SERVER}/xtream`);
        original.searchParams.forEach((value, key) => {
            if (key !== 'targetId') url.searchParams.set(key, value);
        });
        const response = await route.fetch({ url: url.toString() });
        const body = await response.json();
        Object.assign(body.payload.info, {
            tmdb_id: 949,
            releasedate: '1995-12-15',
        });
        await route.fulfill({ response, json: body });
    });
    for (const collection of ['Recent', 'Favorites'] as const) {
        await test.step(`cold ${collection} details retain sparse identity for an explicit favorite`, async () => {
            cold = false;
            await freshPortal(page, playlistPath);
            await page.evaluate(
                ({ id, movie, collection }) => {
                    if (collection === 'Favorites') {
                        localStorage.setItem(
                            'xtream-favorites',
                            JSON.stringify({
                                [id]: [`movie:${movie.stream_id}`],
                            })
                        );
                        localStorage.setItem(
                            'xtream-collection-items',
                            JSON.stringify({
                                [id]: {
                                    [`movie:${movie.stream_id}`]: {
                                        id: movie.stream_id,
                                        xtream_id: movie.stream_id,
                                        type: 'movie',
                                        title: movie.name,
                                        poster_url: movie.stream_icon,
                                        category_id: movie.category_id,
                                    },
                                },
                            })
                        );
                        localStorage.removeItem('xtream-recent-items');
                        return;
                    }
                    localStorage.setItem(
                        'xtream-recent-items',
                        JSON.stringify({
                            [id]: [
                                {
                                    id: `movie:${movie.stream_id}`,
                                    viewedAt: '2026-10-01T12:00:00.000Z',
                                    collectionItem: {
                                        id: movie.stream_id,
                                        xtream_id: movie.stream_id,
                                        type: 'movie',
                                        title: movie.name,
                                        poster_url: movie.stream_icon,
                                        category_id: movie.category_id,
                                    },
                                },
                            ],
                        })
                    );
                },
                { id: playlistId, movie, collection }
            );
            cold = true;
            await page.goto(
                collection === 'Recent'
                    ? '/workspace/global-recent'
                    : '/workspace/global-favorites'
            );
            await page.reload();
            if (collection === 'Recent') await showRecentKind(page, 'movie');
            await page
                .locator('app-content-card')
                .filter({ hasText: movie.name })
                .first()
                .click();
            if (collection === 'Favorites') {
                const remove = page.getByRole('button', {
                    name: 'Remove from favorites',
                    exact: true,
                });
                await expect(remove).toBeVisible();
                await remove.click();
                await expect(remove).not.toBeVisible();
                await savedFavorites(page, playlistId, 0);
            }
            const heart = page.getByRole('button', {
                name: 'Add to favorites',
                exact: true,
            });
            await expect(heart).toBeVisible();
            await heart.click();
            await expect(
                page.getByRole('button', {
                    name: 'Remove from favorites',
                    exact: true,
                })
            ).toBeVisible();
            await savedFavorites(page, playlistId, 1);
            await page.reload();
            const saved = await page.evaluate(
                (id) => ({
                    favorites: JSON.parse(
                        localStorage.getItem('xtream-collection-items') ?? '{}'
                    )[id],
                    recent: JSON.parse(
                        localStorage.getItem('xtream-recent-items') ?? '{}'
                    )[id]?.[0],
                }),
                playlistId
            );
            expect(saved.favorites[`movie:${movie.stream_id}`]).toMatchObject({
                title: movie.name,
                tmdb_id: 949,
                release_year: 1995,
            });
            if (collection === 'Recent') {
                expect(saved.recent.viewedAt).toBe('2026-10-01T12:00:00.000Z');
                expect(saved.recent.collectionItem).toMatchObject({
                    tmdb_id: 949,
                    release_year: 1995,
                });
            } else {
                expect(saved.recent).toBeUndefined();
                await expect(
                    page.getByRole('button', {
                        name: 'Remove from favorites',
                        exact: true,
                    })
                ).toBeVisible();
                await page
                    .getByRole('button', { name: 'Back', exact: true })
                    .click();
                await expect(
                    page
                        .locator('app-content-card')
                        .filter({ hasText: movie.name })
                        .first()
                ).toBeVisible();
            }
        });
    }
    await test.step('cold replacement playback records its own Recent identity', async () => {
        cold = false;
        const response = await request.get(`${MOCK_SERVER}/player_api.php`, {
            params: {
                username: DEFAULT_USERNAME,
                password: DEFAULT_PASSWORD,
                action: 'get_vod_streams',
            },
        });
        const movie = (await response.json())[0];
        await page.route('**/localhost:3000/xtream**', async (route) => {
            const original = new URL(route.request().url());
            const action = original.searchParams.get('action');
            if (cold && action === 'get_vod_streams') return route.abort();
            if (action !== 'get_vod_info') return route.fallback();
            const url = new URL(`${MOCK_SERVER}/xtream`);
            original.searchParams.forEach((value, key) => {
                if (key !== 'targetId') url.searchParams.set(key, value);
            });
            const response = await route.fetch({ url: url.toString() });
            const body = await response.json();
            Object.assign(body.payload.info, {
                tmdb_id: 200,
                releasedate: '2026-01-01',
                name: movie.name,
            });
            body.payload.movie_data.container_extension = 'mp4';
            await route.fulfill({ response, json: body });
        });
        await freshPortal(page, playlistPath);
        await page.evaluate(
            ({ id, movie }) => {
                const key = `movie:${movie.stream_id}`;
                const item = {
                    id: movie.stream_id,
                    xtream_id: movie.stream_id,
                    type: 'movie',
                    title: movie.name,
                    poster_url: movie.stream_icon,
                    category_id: movie.category_id,
                    tmdb_id: 200,
                };
                localStorage.setItem(
                    'xtream-favorites',
                    JSON.stringify({ [id]: [key] })
                );
                localStorage.setItem(
                    'xtream-collection-items',
                    JSON.stringify({ [id]: { [key]: item } })
                );
                localStorage.setItem(
                    'xtream-recent-items',
                    JSON.stringify({
                        [id]: [
                            {
                                id: key,
                                viewedAt: '2026-10-01T12:00:00.000Z',
                                collectionItem: {
                                    ...item,
                                    title: 'Previously watched original',
                                    tmdb_id: 100,
                                },
                            },
                        ],
                    })
                );
            },
            { id: playlistId, movie }
        );
        cold = true;
        await page.goto('/workspace/global-favorites');
        await page.reload();
        await page
            .locator('app-content-card')
            .filter({ hasText: movie.name })
            .first()
            .click();
        await page.getByRole('button', { name: 'Play', exact: true }).click();
        await expect
            .poll(() =>
                page.evaluate(
                    (id) =>
                        JSON.parse(
                            localStorage.getItem('xtream-recent-items') ?? '{}'
                        )[id]?.[0]?.collectionItem?.tmdb_id,
                    playlistId
                )
            )
            .toBe(200);
        await page.goto('/workspace/global-recent');
        await page.reload();
        await showRecentKind(page, 'movie');
        await expect(
            page
                .locator('app-content-card')
                .filter({ hasText: movie.name })
                .first()
        ).toBeVisible();
        await expect(
            page.getByText('Previously watched original', { exact: true })
        ).toHaveCount(0);
        await page.goto('/workspace/settings/backup');
        const download = page.waitForEvent('download');
        await page.getByRole('button', { name: 'Export', exact: true }).click();
        const path = await (await download).path();
        if (!path) throw new Error('Missing backup');
        const backup = JSON.parse(await readFile(path, 'utf8'));
        const state = backup.playlists.find(
            (entry: { exportedId: string }) => entry.exportedId === playlistId
        ).userState;
        expect(state.favorites[0].snapshot).toMatchObject({
            title: movie.name,
            tmdbId: 200,
        });
        expect(state.recentlyViewed[0].collectionItem).toMatchObject({
            title: movie.name,
            tmdb_id: 200,
        });
        expect(state.recentlyViewed[0].viewedAt).not.toBe(
            '2026-10-01T12:00:00.000Z'
        );
    });

    await test.step('sparse favorite playback uses the current category while retaining saved metadata', async () => {
        const response = await request.get(`${MOCK_SERVER}/player_api.php`, {
            params: {
                username: DEFAULT_USERNAME,
                password: DEFAULT_PASSWORD,
                action: 'get_vod_streams',
            },
        });
        const movie = (await response.json())[0];
        let detailOpened = false;
        const recoveryCategories: string[] = [];
        await page.route('**/localhost:3000/xtream**', async (route) => {
            const original = new URL(route.request().url());
            const action = original.searchParams.get('action');
            if (action !== 'get_vod_streams' && action !== 'get_vod_info')
                return route.fallback();
            const url = new URL(`${MOCK_SERVER}/xtream`);
            original.searchParams.forEach((value, key) => {
                if (key !== 'targetId') url.searchParams.set(key, value);
            });
            const response = await route.fetch({ url: url.toString() });
            const body = await response.json();
            if (action === 'get_vod_info') {
                detailOpened = true;
                delete body.payload.movie_data.stream_id;
                delete body.payload.movie_data.container_extension;
                Object.assign(body.payload.info, {
                    tmdb_id: 949,
                    releasedate: '1995-12-15',
                });
            } else {
                const category = original.searchParams.get('category_id');
                if (detailOpened && category) recoveryCategories.push(category);
                for (const item of body.payload) {
                    delete item.tmdb_id;
                    delete item.release_year;
                    if (detailOpened && category === String(movie.category_id))
                        item.container_extension = 'mp4';
                    else delete item.container_extension;
                }
            }
            await route.fulfill({ response, json: body });
        });
        await freshPortal(page, playlistPath);
        await page
            .locator(`[data-category-id="${movie.category_id}"]`)
            .first()
            .click();
        await expect(
            page.getByText(movie.name, { exact: true }).first()
        ).toBeVisible();
        await page.evaluate(
            ({ id, movie }) => {
                localStorage.setItem(
                    'xtream-favorites',
                    JSON.stringify({ [id]: [`movie:${movie.stream_id}`] })
                );
                localStorage.setItem(
                    'xtream-collection-items',
                    JSON.stringify({
                        [id]: {
                            [`movie:${movie.stream_id}`]: {
                                id: movie.stream_id,
                                xtream_id: movie.stream_id,
                                type: 'movie',
                                title: 'Saved sparse favorite',
                                poster_url: movie.stream_icon,
                                category_id: '999999',
                                tmdb_id: 949,
                                release_year: 1995,
                            },
                        },
                    })
                );
            },
            { id: playlistId, movie }
        );
        await openBarTab(page, 'Global favorites');
        await page
            .locator('app-content-card')
            .filter({ hasText: 'Saved sparse favorite' })
            .click();
        await expect
            .poll(() => recoveryCategories)
            .toContain(String(movie.category_id));
        await page
            .getByRole('button', { name: 'Play', exact: true })
            .first()
            .click();
        await expect
            .poll(() =>
                page
                    .locator('video')
                    .first()
                    .evaluate((video: HTMLVideoElement) => video.currentTime)
            )
            .toBeGreaterThan(0);
    });

    for (const identity of ['missing', 'conflicting'] as const) {
        await test.step(`${identity} catalog identity preserves saved favorites through reload and export`, async () => {
            const response = await request.get(
                `${MOCK_SERVER}/player_api.php`,
                {
                    params: {
                        username: DEFAULT_USERNAME,
                        password: DEFAULT_PASSWORD,
                        action: 'get_vod_streams',
                    },
                }
            );
            expect(response.ok()).toBeTruthy();
            const movie = (await response.json())[0];
            let detailRequests = 0;
            let catalogOffline = false;
            page.on('request', (request) => {
                if (
                    new URL(request.url()).searchParams.get('action') ===
                    'get_vod_info'
                )
                    detailRequests++;
            });
            await page.route('**/localhost:3000/xtream**', async (route) => {
                const original = new URL(route.request().url());
                const action = original.searchParams.get('action');
                if (
                    action !== 'get_vod_streams' &&
                    !(action === 'get_vod_info' && identity === 'conflicting')
                ) {
                    await route.fallback();
                    return;
                }
                if (catalogOffline && action === 'get_vod_streams') {
                    await route.abort();
                    return;
                }
                const mockUrl = new URL(`${MOCK_SERVER}/xtream`);
                original.searchParams.forEach((value, key) => {
                    if (key !== 'targetId')
                        mockUrl.searchParams.set(key, value);
                });
                const response = await route.fetch({ url: mockUrl.toString() });
                const body = await response.json();
                if (action === 'get_vod_info') {
                    // Give the local WebM bytes to Chromium's native media path.
                    body.payload.movie_data.container_extension = 'mp4';
                    Object.assign(body.payload.info, {
                        tmdb_id: 999,
                        releasedate: '2026-01-01',
                    });
                    await route.fulfill({ response, json: body });
                    return;
                }
                for (const item of body.payload) {
                    delete item['tmdb_id'];
                    delete item['release_year'];
                    if (identity === 'conflicting') {
                        item['tmdb_id'] = 999;
                        item['release_year'] = 2026;
                    }
                }
                await route.fulfill({ response, json: body });
            });
            await freshPortal(page, playlistPath);
            const favorite = {
                contentType: 'movie',
                xtreamId: movie.stream_id,
                addedAt: '2026-01-02T12:00:00.000Z',
                position: 3,
                snapshot: {
                    title: 'Saved original favorite',
                    posterUrl: '/assets/icons/icon-192x192.png',
                    tmdbId: 949,
                    releaseYear: 1995,
                    originalTitle: 'Saved original title',
                },
            };
            const exportedFavorite = {
                ...favorite,
                snapshot: {
                    ...favorite.snapshot,
                    ...(identity === 'conflicting'
                        ? {
                              catalogStatus: 'missing',
                              catalogMissingReason: 'identity_conflict',
                          }
                        : {}),
                },
            };
            await page.evaluate(
                ({ playlistId, favorite }) =>
                    localStorage.setItem(
                        `xtream-restore-${playlistId}`,
                        JSON.stringify({
                            hiddenCategories: [],
                            favorites: [favorite],
                            recentlyViewed: [
                                {
                                    contentType: favorite.contentType,
                                    xtreamId: favorite.xtreamId,
                                    viewedAt: '2026-01-02T12:00:00.000Z',
                                },
                            ],
                            playbackPositions: [],
                        })
                    ),
                { playlistId, favorite }
            );
            await page.reload();
            await expect
                .poll(() =>
                    page.evaluate(
                        (id) => localStorage.getItem(`xtream-restore-${id}`),
                        playlistId
                    )
                )
                .toBeNull();
            await page
                .locator(`[data-category-id="${movie.category_id}"]`)
                .first()
                .click();
            await expect(
                page.getByText(movie.name, { exact: true }).first()
            ).toBeVisible();
            // Keep the catalog in memory while opening Favorites, exercising the merge.
            await openBarTab(page, 'Global favorites');
            await expect(
                page.getByText(favorite.snapshot.title, { exact: true }).first()
            ).toBeVisible();
            await page.reload();
            await expect(
                page.getByText(favorite.snapshot.title, { exact: true }).first()
            ).toBeVisible();
            expect(
                await page.evaluate(
                    ({ playlistId, key }) =>
                        JSON.parse(
                            localStorage.getItem('xtream-collection-items') ??
                                '{}'
                        )[playlistId]?.[key],
                    { playlistId, key: `movie:${movie.stream_id}` }
                )
            ).toMatchObject({
                title: favorite.snapshot.title,
                poster_url: favorite.snapshot.posterUrl,
                tmdb_id: 949,
                release_year: 1995,
                original_title: 'Saved original title',
                added_at: favorite.addedAt,
                position: 3,
            });
            if (identity === 'conflicting') {
                const card = page.getByRole('button', {
                    name: favorite.snapshot.title,
                    exact: true,
                });
                await expect(card).toHaveAttribute('aria-disabled', 'true');
                await card.dispatchEvent('click');
                await card.focus();
                await page.keyboard.press('Enter');
                await expect(page.locator('app-content-hero')).toHaveCount(0);
                expect(detailRequests).toBe(0);
            }
            await page.goto('/workspace/settings/backup');
            const downloadPromise = page.waitForEvent('download');
            await page
                .getByRole('button', { name: 'Export', exact: true })
                .click();
            const downloaded = await (await downloadPromise).path();
            if (!downloaded) throw new Error('Backup download is missing');
            const backup = JSON.parse(await readFile(downloaded, 'utf8'));
            expect(
                backup.playlists.find(
                    (entry: { exportedId: string }) =>
                        entry.exportedId === playlistId
                ).userState.favorites
            ).toEqual([exportedFavorite]);
            if (identity === 'conflicting') {
                await page.goto('/workspace/global-recent');
                await showRecentKind(page, 'movie');
                const recent = page.getByRole('button', {
                    name: favorite.snapshot.title,
                    exact: true,
                });
                await expect(recent).toHaveAttribute('aria-disabled', 'true');
                await recent.dispatchEvent('click');
                await recent.focus();
                await page.keyboard.press('Enter');
                await expect(page.locator('app-content-hero')).toHaveCount(0);
                expect(detailRequests).toBe(0);
                // Opening the actual replacement from its catalog must not expose a
                // Remove heart that could delete the retained, incompatible favorite.
                await page.goto(`${playlistPath}/vod`);
                await page
                    .locator(`[data-category-id="${movie.category_id}"]`)
                    .first()
                    .click();
                await page
                    .getByText(movie.name, { exact: true })
                    .first()
                    .click();
                const add = page
                    .getByRole('button', {
                        name: 'Add to favorites',
                        exact: true,
                    })
                    .first();
                await expect(add).toBeVisible();
                await add.click();
                await expect(
                    page.getByText(
                        'This source replaced an item you saved. Remove the older entry from Favorites before adding this one.',
                        { exact: true }
                    )
                ).toBeVisible();
                await expect(add).toBeVisible();
                // The sheet's « Lire » says « Play » alone (F4, the old app's row).
                await page
                    .getByRole('button', { name: 'Play', exact: true })
                    .first()
                    .click();
                await expect
                    .poll(() =>
                        page.evaluate(
                            (id) =>
                                JSON.parse(
                                    localStorage.getItem(
                                        'xtream-recent-items'
                                    ) ?? '{}'
                                )[id]?.[0]?.collectionItem?.title,
                            playlistId
                        )
                    )
                    .toBe(movie.name);
                catalogOffline = true;
                await page.goto('/workspace/global-recent');
                await page.reload();
                await showRecentKind(page, 'movie');
                const replacement = page.getByRole('button', {
                    name: movie.name,
                    exact: true,
                });
                await expect(replacement).toBeVisible();
                await expect(replacement).not.toHaveAttribute(
                    'aria-disabled',
                    'true'
                );
                await replacement.click();
                const coldDetailAdd = page
                    .getByRole('button', {
                        name: 'Add to favorites',
                        exact: true,
                    })
                    .first();
                await expect(coldDetailAdd).toBeVisible();
                await coldDetailAdd.click();
                await expect(
                    page.getByText(
                        'This source replaced an item you saved. Remove the older entry from Favorites before adding this one.',
                        { exact: true }
                    )
                ).toBeVisible();
                await expect(coldDetailAdd).toBeVisible();
                await page.goto('/workspace/settings/backup');
                const playedDownload = page.waitForEvent('download');
                await page
                    .getByRole('button', { name: 'Export', exact: true })
                    .click();
                const playedPath = await (await playedDownload).path();
                if (!playedPath) throw new Error('Played backup is missing');
                const playedEntry = JSON.parse(
                    await readFile(playedPath, 'utf8')
                ).playlists.find(
                    (entry: { exportedId: string }) =>
                        entry.exportedId === playlistId
                );
                expect(playedEntry.userState.favorites).toEqual([
                    exportedFavorite,
                ]);
                expect(
                    playedEntry.userState.recentlyViewed[0].collectionItem
                ).toMatchObject({ title: movie.name, tmdb_id: 999 });
                await page.goto('/workspace/global-favorites');
                const card = page
                    .locator('app-content-card')
                    .filter({ hasText: favorite.snapshot.title });
                await card
                    .getByRole('button', {
                        name: 'Remove from favorites',
                        exact: true,
                    })
                    .click();
                await expect(card).toHaveCount(0);
                await savedFavorites(page, playlistId, 0);
            }
        });
    }
    await page.unrouteAll({ behavior: 'wait' });
});
