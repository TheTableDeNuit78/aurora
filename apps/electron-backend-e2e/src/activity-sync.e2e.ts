import type { PlaylistBackupManifestV1 } from '@iptvnator/shared/interfaces';
import {
    fetchXtreamVodFixture,
    getXtreamTitle,
    fetchXtreamSeriesFixture,
    fetchStalkerCategoryFixture,
} from './portal-mock-fixtures';
import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { openServerDevice, type ServerDevice } from './source-sync-device';
import { startSourceSyncServer } from './source-sync-test-server';
import { titledName } from './accessible-names';
import {
    openSources,
    addXtreamPortal,
    openSettings,
    openSettingsSection,
    resetMockServers,
    clickCategoryByNameExact,
    defaultXtreamUsername,
    defaultXtreamPassword,
    addStalkerPortal,
    waitForStalkerCatalog,
    setSwitch,
    startInEnglish,
} from './electron-test-fixtures';
import {
    closeDesktopMini,
    routePlayableStreams,
    startAndConfirmPlayback,
} from './playable-stream-fixture';
import { enterAccount } from './support/open-active-account';

const frontendUrl = `http://localhost:${process.env['SOURCE_SYNC_WEB_PORT'] ?? '4307'}`;
test.use({ actionTimeout: 20000, navigationTimeout: 30000 });
test.skip(
    process.env['IPTVNATOR_E2E_SOURCE_SYNC'] !== '1',
    'Requires the source-sync configuration'
);

async function enable(page: Page) {
    await openSettings(page);
    await openSettingsSection(page, 'server');
    await setSwitch(
        page.getByTestId('activity-sync-enabled').getByRole('switch'),
        true
    );
    await expect(page.getByTestId('activity-sync-state')).toContainText(
        'Activity is synchronized',
        { timeout: 30000 }
    );
}
// The film's second, relayed or not. Electron finds no sound track in the
// WebM clip of `routePlayableStreams` (`video.audioTracks` empty at its
// metadata) and hands the film to its sound relay
// (`html-video-audio-relay.ts`, `takeOverSoundless`), started at the resume
// point: its address carries that `?start=`, its element's time counts from
// 0 (3R-SYNCHRO-REPRISE-ELECTRON-XTREAM-F1: the element alone read 10.06 s,
// 10 s after a resume at 12 s; as in `aurora-player-resume-restart`).
const filmSecond = (page: Page) =>
    page
        .locator('video')
        .first()
        .evaluate((video: HTMLVideoElement) => {
            const start = /[?&]start=([\d.]+)/.exec(video.currentSrc)?.[1];
            return (start ? Number(start) : 0) + video.currentTime;
        });
/**
 * Leaves a film that was started, for the Settings. On a PC its picture,
 * playing or paused, goes on in the mini (4b-1 a), and coming back to its
 * page puts the player back in, over « Continue », « Watched » and the Stalker
 * catalogue: closed here, as a hand done with the film does.
 */
async function leaveFilm(page: Page) {
    await openSettings(page);
    await closeDesktopMini(page);
}
const selectedTitles = new Map<string, string>();
const selectedCategories = new Map<string, string>();
async function movie(
    page: Page,
    name: string,
    previousPath?: string,
    provider = 'xtream',
    selectItem = true
) {
    await openSources(page);
    // S2-6: « Comptes » no longer lists the accounts as rows; since R3 an
    // account is chosen by its card there, as Hugo does
    // (support/open-active-account.ts).
    await enterAccount(page, { title: name, tab: 'movies' });
    if (provider === 'stalker') await waitForStalkerCatalog(page);
    else {
        await page.waitForURL(/\/workspace\/xtreams\/.+/);
        await expect(page.locator('.category-item').first()).toBeVisible();
    }
    const key = `${provider}:${name}`;
    const category = selectedCategories.get(key);
    if (category) await clickCategoryByNameExact(page, category);
    else await page.locator('.category-item').first().click();
    const cards = page.locator(
        '.content-card__activation, app-grid-list mat-card'
    );
    await expect(cards.first()).toBeVisible();
    if (!previousPath && !selectedTitles.has(key))
        selectedTitles.set(
            key,
            (await cards.first().getAttribute('aria-label'))!
        );
    const title = selectedTitles.get(key)!;
    // A grid card's name is « title, rating… » (3fbe6d93a).
    const card = cards
        .and(page.getByRole('button', { name: titledName(title) }))
        .first();
    if (!selectItem) return card;
    await card.click();
    await expect(
        page.locator('[data-testid="vod-primary-action"]')
    ).toBeVisible();
    return card;
}

async function series(
    page: Page,
    provider: string,
    fixture: { categoryName: string; title: string }
) {
    await openSources(page);
    await enterAccount(page, { title: 'Shared activity', tab: 'series' });
    if (provider === 'xtream')
        await clickCategoryByNameExact(page, fixture.categoryName);
    else
        await page
            .locator('.category-item')
            .filter({
                has: page.getByText(fixture.categoryName, { exact: true }),
            })
            .first()
            .click();
    await page.getByRole('button', { name: titledName(fixture.title) }).click();
    await expect(
        page.locator('[data-testid="episode-watched-toggle"]').first()
    ).toBeVisible({ timeout: 25000 });
}

for (const provider of ['xtream', 'stalker'] as const)
    test(`syncs ${provider} real playback and watched/reset between two devices of the server @web @persistence @${provider}`, async ({
        browser,
        request,
    }) => {
        await resetMockServers(request, [provider]);
        if (provider === 'xtream') {
            const fixture = await fetchXtreamVodFixture(request, {
                username: defaultXtreamUsername,
                password: defaultXtreamPassword,
            });
            selectedTitles.set(
                'xtream:Shared activity',
                getXtreamTitle(fixture.items[0])
            );
            selectedCategories.set(
                'xtream:Shared activity',
                fixture.categoryName
            );
        }
        const seriesData =
            provider === 'xtream'
                ? await fetchXtreamSeriesFixture(request, {
                      username: defaultXtreamUsername,
                      password: defaultXtreamPassword,
                  })
                : await fetchStalkerCategoryFixture(request, 'series');
        const seriesFixture = {
            categoryName: seriesData.categoryName,
            title: String(seriesData.items[0].name),
        };
        const server = await startSourceSyncServer();
        // A production PWA worker would bypass page.route's local media fixtures.
        const context = await browser.newContext({ serviceWorkers: 'block' });
        await context.addInitScript(startInEnglish);
        let second: ServerDevice | undefined;
        try {
            const page = await context.newPage();
            await page.route('**/assets/app-config.js', (route) =>
                route.fulfill({
                    contentType: 'application/javascript',
                    body: `window.__IPTVNATOR_CONFIG__ = ${JSON.stringify({ BACKEND_URL: server.apiUrl })};`,
                })
            );
            await page.goto(`${frontendUrl}/workspace/sources`);
            if (provider === 'xtream')
                await addXtreamPortal(page, { name: 'Shared activity' });
            else await addStalkerPortal(page, { name: 'Shared activity' });
            const { instanceId } = await (
                await fetch(`${server.apiUrl}/v1/instance`)
            ).json();
            second = await openServerDevice(browser, server.apiUrl);
            const native = second.page;
            const targetSeconds = provider === 'stalker' ? 2 : 12;
            page.on('pageerror', (error) =>
                console.log('First device error:', error.message)
            );
            native.on('pageerror', (error) =>
                console.log('Second device error:', error.message)
            );
            // The dialog closes on click; the app opens the new source only
            // once the backend has saved it (m3u-state effects, addPlaylist$).
            await page.waitForURL(/\/workspace\/(xtreams|stalker)\/[^/]+/);

            await enable(page);
            await enable(native);
            await movie(page, 'Shared activity', undefined, provider);
            const path = new URL(page.url()).pathname;
            const sourceId = path.split('/')[3];
            const headers = { 'X-IPTVnator-Instance-Id': instanceId };
            const rows = async () =>
                (
                    await (
                        await fetch(
                            `${server.apiUrl}/v1/activity/sources/${sourceId}/items`,
                            { headers }
                        )
                    ).json()
                ).entries;
            expect(await rows()).toEqual([]);
            await routePlayableStreams(page);
            await startAndConfirmPlayback(
                page,
                () =>
                    page.locator('[data-testid="vod-primary-action"]').click(),
                3
            );
            await page
                .locator('video')
                .first()
                .evaluate((video: HTMLVideoElement, target) => {
                    video.currentTime = target;
                    video.pause();
                }, targetSeconds);
            await expect
                .poll(
                    async () =>
                        (await rows())[0]?.state.resume?.positionSeconds,
                    { timeout: 20000 }
                )
                .toBeGreaterThanOrEqual(targetSeconds);
            await leaveFilm(page);
            await movie(native, 'Shared activity', path, provider);
            await expect(
                native.locator('[data-testid="vod-primary-action"]')
            ).toContainText('Continue', { timeout: 15000 });
            await routePlayableStreams(native);
            await startAndConfirmPlayback(
                native,
                () =>
                    native
                        .locator('[data-testid="vod-primary-action"]')
                        .click(),
                0.75
            );
            // Seen playing for 0.75 s: resumed, the film is already past its
            // synced second; started over at 0, it is not — read once, so
            // the Stalker film, synced at 2 s, cannot reach it meanwhile.
            expect(await filmSecond(native)).toBeGreaterThan(targetSeconds);
            await leaveFilm(native);
            await movie(native, 'Shared activity', path, provider);
            const catalogCard =
                provider === 'stalker'
                    ? await movie(
                          page,
                          'Shared activity',
                          path,
                          provider,
                          false
                      )
                    : undefined;
            const continuing = page.getByTestId(
                'dashboard-continue-watching-rail-card'
            );
            if (provider === 'xtream') {
                await page
                    .getByRole('link', { name: 'Dashboard', exact: true })
                    .and(page.locator('[href="/workspace/dashboard"]'))
                    .click();
                await expect(continuing).toHaveCount(1);
            } else {
                // « Hide watched » left with « Refine » (C170 a): the
                // card stays, and its badge says the mark arrived.
                await expect(
                    catalogCard!.locator('app-watched-badge .watched-badge')
                ).toHaveCount(0);
            }
            await native.locator('[data-testid="vod-watched-toggle"]').click();
            await expect
                .poll(async () => (await rows())[0]?.state.watched)
                .toBe(true);
            if (provider === 'xtream') {
                await expect(continuing).toHaveCount(0, { timeout: 15000 });
            } else {
                await expect(catalogCard!).toHaveCount(1);
                await expect(
                    catalogCard!.locator('app-watched-badge .watched-badge')
                ).toBeVisible({ timeout: 15000 });
            }
            await movie(page, 'Shared activity', path, provider);
            await expect(
                page.locator('[data-testid="vod-watched-toggle"]')
            ).toHaveAttribute('aria-pressed', 'true', { timeout: 15000 });
            {
                await openSettings(page);
                await openSettingsSection(page, 'backup');
                const downloaded = page.waitForEvent('download');
                await page
                    .getByRole('button', { name: 'Export', exact: true })
                    .click();
                const filePath = await (await downloaded).path();
                const backup = JSON.parse(
                    readFileSync(filePath!, 'utf8')
                ) as PlaylistBackupManifestV1;
                const entry = backup.playlists.find(
                    (entry) => entry.exportedId === sourceId
                );
                if (
                    entry?.portalType !== 'xtream' &&
                    entry?.portalType !== 'stalker'
                )
                    throw new Error('Activity backup entry missing');
                expect(entry.portalType).toBe(provider);
                const positions = entry.userState.playbackPositions ?? [];
                expect(positions).toEqual(
                    expect.arrayContaining([
                        expect.objectContaining({ watched: true }),
                    ])
                );
                const watched = positions.find((position) => position.watched)!;
                expect(watched.positionSeconds).toBe(watched.durationSeconds);
                expect(watched.activitySessionId).toBeUndefined();
                expect(watched.activityAction).toBeUndefined();
                await movie(page, 'Shared activity', path, provider);
            }
            await page.locator('[data-testid="vod-watched-toggle"]').click();
            await expect
                .poll(async () => (await rows())[0]?.state)
                .toMatchObject({ watched: false, resume: null });
            await openSettings(native);
            await movie(native, 'Shared activity', path, provider);
            await expect(
                native.locator('[data-testid="vod-watched-toggle"]')
            ).toHaveAttribute('aria-pressed', 'false', { timeout: 15000 });
            // The app opened again there must recover its saved projection.
            await second.reopen();
            await movie(second.page, 'Shared activity', path, provider);
            await expect(
                second.page.locator('[data-testid="vod-watched-toggle"]')
            ).toHaveAttribute('aria-pressed', 'false');
            // Completion propagates to an already-open detail, without navigating it.
            await startAndConfirmPlayback(
                page,
                () =>
                    page.locator('[data-testid="vod-primary-action"]').click(),
                0.75
            );
            await page
                .locator('video')
                .first()
                .evaluate((video: HTMLVideoElement) => {
                    video.currentTime = video.duration - 0.1;
                    void video.play();
                });
            await expect
                .poll(async () => (await rows())[0]?.state.watched)
                .toBe(true);
            await expect(
                second.page.locator('[data-testid="vod-watched-toggle"]')
            ).toHaveAttribute('aria-pressed', 'true', { timeout: 15000 });
            // Over, the film goes with its page: no mini on its last picture.
            await openSettings(page);
            await expect(
                page.locator('[data-testid="mini-close"]')
            ).toHaveCount(0);
            await openSettingsSection(page, 'server');
            await setSwitch(
                page.getByTestId('activity-sync-enabled').getByRole('switch'),
                false
            );
            await expect(page.getByTestId('activity-sync-state')).toContainText(
                'Activity stays on this device'
            );
            const revision = (await rows())[0].state.revision;
            await movie(page, 'Shared activity', path, provider);
            await expect(
                page.locator('[data-testid="vod-watched-toggle"]')
            ).toHaveAttribute('aria-pressed', 'true');
            await page.locator('[data-testid="vod-watched-toggle"]').click();
            await expect(
                page.locator('[data-testid="vod-watched-toggle"]')
            ).toHaveAttribute('aria-pressed', 'false');
            expect((await rows())[0].state).toMatchObject({
                revision,
                watched: true,
            });
            expect(await rows()).toHaveLength(1);
            // Episode adapters use the provider parent and coordinates, on both devices.
            await enable(page);
            await series(page, provider, seriesFixture);
            await page
                .locator('[data-testid="episode-watched-toggle"]')
                .first()
                .click();
            await expect
                .poll(
                    async () =>
                        (await rows()).filter(
                            (entry: {
                                address: { content: { kind: string } };
                                state: { watched: boolean };
                            }) =>
                                entry.address.content.kind === 'episode' &&
                                entry.state.watched
                        ).length
                )
                .toBe(1);
            await series(second.page, provider, seriesFixture);
            try {
                await expect(
                    second.page
                        .locator('[data-testid="episode-watched-toggle"]')
                        .first()
                ).toHaveAttribute('aria-pressed', 'true', { timeout: 15000 });
            } catch (error) {
                console.log('Episode NAS state', JSON.stringify(await rows()));
                throw error;
            }
            await second.page
                .locator('[data-testid="episode-watched-toggle"]')
                .first()
                .click();
            await expect
                .poll(
                    async () =>
                        (await rows()).filter(
                            (entry: {
                                address: { content: { kind: string } };
                                state: { watched: boolean };
                            }) =>
                                entry.address.content.kind === 'episode' &&
                                entry.state.watched
                        ).length
                )
                .toBe(0);
            await expect(
                page.locator('[data-testid="episode-watched-toggle"]').first()
            ).toHaveAttribute('aria-pressed', 'false', { timeout: 15000 });
            if (provider === 'stalker') {
                // Recover an interrupted disable on startup.
                await openSettings(second.page);
                await openSettingsSection(second.page, 'server');
                await second.page.evaluate((id) => {
                    const key = `iptvnator-server:${id}:activity-consent-v1`;
                    const consent = JSON.parse(localStorage.getItem(key)!);
                    localStorage.setItem(
                        key,
                        JSON.stringify({ ...consent, enabled: 2 })
                    );
                }, instanceId);
                await second.reopen();
                await openSettings(second.page);
                await openSettingsSection(second.page, 'server');
                await expect(
                    second.page.getByTestId('activity-sync-state')
                ).toContainText('Activity stays on this device', {
                    timeout: 15000,
                });
                // What it had received stays, on its own from now on.
                await movie(second.page, 'Shared activity', path, provider);
                await expect(
                    second.page.locator('[data-testid="vod-watched-toggle"]')
                ).toHaveAttribute('aria-pressed', 'true');
                await second.reopen();
                await series(second.page, provider, seriesFixture);
                await expect(
                    second.page
                        .locator('[data-testid="episode-watched-toggle"]')
                        .first()
                ).toHaveAttribute('aria-pressed', 'false');
            }
        } finally {
            await second?.close();
            await context.close();
            await server.close();
        }
    });
