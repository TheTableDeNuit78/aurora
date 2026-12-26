import { test, expect, type Page } from '@playwright/test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
    activeAccountTitle,
    closeElectronApp,
    launchElectronApp,
    openSources,
    addXtreamPortal,
    addStalkerPortal,
    waitForStalkerCatalog,
    resetMockServers,
    openSettings,
    openSettingsSection,
    sourceRowByTitle,
    startInEnglish,
    untilNewAccountOpens,
    m3uChannels,
} from './electron-test-fixtures';
import { openServerDevice, type ServerDevice } from './source-sync-device';
import { startSourceSyncServer } from './source-sync-test-server';
import { titledName } from './accessible-names';
import { enterAccount } from './support/open-active-account';
import {
    routePlayableStreams,
    startAndConfirmPlayback,
} from './playable-stream-fixture';
import { openAddPlaylist, openBarTab } from './workspace-bar.helpers';

const frontendUrl = `http://localhost:${process.env['SOURCE_SYNC_WEB_PORT'] ?? '4307'}`;

/**
 * Opens an M3U source from its row in the source list; the row's name is
 * « title, kind, date, address » (3fbe6d93a). S2-6: an Xtream or Stalker
 * account shows on the poster of « Comptes », no longer as a row: it is
 * chosen by its card there and opened from the bar (`enterAccount`,
 * support/open-active-account.ts).
 */
const openSourceRow = (page: Page, title: string) =>
    sourceRowByTitle(page, title)
        .getByRole('button', { name: titledName(title) })
        .click();

/**
 * The category's first channel: a category of Direct shows its channels as
 * tiles until one plays, and a click on a tile plays it (C63 A); the list's
 * rows replace them, never both at once (`channelItemByTitle`).
 */
const firstChannel = (page: Page) =>
    page
        .getByTestId('channel-item')
        .or(page.locator('app-live-stream-layout mat-card.grid-card--tile'))
        .first();

test.skip(
    process.env['IPTVNATOR_E2E_SOURCE_SYNC'] !== '1',
    'Run with playwright.source-sync.config.ts'
);

async function browserClient(page: Page, apiUrl: string, token = '') {
    await page.route('**/assets/app-config.js', (route) =>
        route.fulfill({
            contentType: 'application/javascript',
            body: `window.__IPTVNATOR_CONFIG__ = ${JSON.stringify({ BACKEND_URL: apiUrl })};`,
        })
    );
    if (token) {
        const { instanceId } = await (
            await fetch(`${apiUrl}/v1/instance`)
        ).json();
        // Never at the birth of the page: e2e-main-loader.cjs says why.
        await page.addInitScript(
            ({ apiUrl, instanceId, token }) =>
                document.addEventListener(
                    'readystatechange',
                    () =>
                        sessionStorage.setItem(
                            `iptvnator:server-token:${JSON.stringify([apiUrl, instanceId])}`,
                            token
                        ),
                    { once: true }
                ),
            { apiUrl, instanceId, token }
        );
    }
    await page.goto(`${frontendUrl}/workspace/sources`);
    await expect(page.locator('[data-test-id="bar-settings"]')).toBeVisible();
}

async function addTextSource(page: Page, title: string) {
    await openAddPlaylist(page);
    const dialog = page.locator('mat-dialog-container');
    await dialog.getByRole('radio', { name: /file/i }).click();
    await dialog.locator('input[type="file"]').setInputFiles({
        name: `${title}.m3u`,
        mimeType: 'audio/x-mpegurl',
        buffer: Buffer.from(
            `#EXTM3U\n#EXTINF:-1,${title}\nhttps://streams.example.test/shared.ts`
        ),
    });
    await untilNewAccountOpens(page, () =>
        dialog
            .getByRole('button', { name: 'Add playlist', exact: true })
            .click()
    );
    await expect(dialog).toBeHidden();
}

test('shares source changes between two devices of the server @critical @web @m3u', async ({
    browser,
}) => {
    const server = await startSourceSyncServer();
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.addInitScript(startInEnglish);
    const second = await browser.newContext({ serviceWorkers: 'block' });
    await second.addInitScript(startInEnglish);
    try {
        const first = await context.newPage();
        const other = await second.newPage();
        const errors: string[] = [];
        first.on('pageerror', (error) => errors.push(error.message));
        other.on('pageerror', (error) =>
            errors.push(`second device: ${error.message}`)
        );
        await browserClient(first, server.apiUrl);
        await browserClient(other, server.apiUrl);
        await addTextSource(first, 'NAS shared upload');
        await expect(
            other
                .getByText('NAS shared upload', { exact: true })
                .filter({ visible: true })
                .first()
        ).toBeVisible({ timeout: 25000 });
        await routePlayableStreams(other);
        await other
            .getByText('NAS shared upload', { exact: true })
            .filter({ visible: true })
            .first()
            .click();
        await startAndConfirmPlayback(other, () =>
            m3uChannels(other).first().click()
        );
        await openSources(other);
        // And the other way round.
        await openSources(first);
        await addTextSource(other, 'Second shared upload');
        await expect(
            first
                .getByText('Second shared upload', { exact: true })
                .filter({ visible: true })
                .first()
        ).toBeVisible({ timeout: 25000 });
        await openSources(other);
        const inventory = await (
            await fetch(`${server.apiUrl}/v1/sources`)
        ).json();
        const entry = inventory.entries.find(
            (value: { source: { title: string } }) =>
                value.source.title === 'NAS shared upload'
        );
        await openSourceRow(other, 'NAS shared upload');
        await expect(m3uChannels(other).first()).toContainText(
            'NAS shared upload'
        );
        const renamed = await fetch(
            `${server.apiUrl}/v1/sources/${entry.source.id}`,
            {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json',
                    'If-Match': entry.revision,
                },
                body: JSON.stringify({
                    ...entry.source,
                    kind: 'm3u-text',
                    rawM3u: '#EXTM3U\n#EXTINF:-1,Renamed channel\nhttps://streams.example.test/shared.ts',
                    title: 'Renamed on NAS',
                }),
            }
        );
        expect(renamed.status).toBe(200);
        await expect(m3uChannels(other).first()).toContainText(
            'Renamed channel',
            { timeout: 25000 }
        );
        await expect(m3uChannels(other)).toHaveCount(1);
        expect(other.url()).toContain(
            `/workspace/playlists/${entry.source.id}`
        );
        // The active account's name is no longer in a header, nor under the
        // bar's "More" since the switcher left it (9cf203824): the renamed
        // title is the one the app now holds for the active account
        // (3R-E2E-SYNCHRO-8-ROUGES-30NOV-F5)…
        await expect
            .poll(() => activeAccountTitle(other), { timeout: 25000 })
            .toBe('Renamed on NAS');
        // …and the one it shows where it lists the sources: the row, under
        // its new name. Read in the database alone, the step passed even
        // when the name was never shown (the relecture R01, 21 Dec 2026).
        await openSources(other);
        await expect(sourceRowByTitle(other, 'Renamed on NAS')).toBeVisible({
            timeout: 25000,
        });
        const deleted = await fetch(
            `${server.apiUrl}/v1/sources/${entry.source.id}`,
            {
                method: 'DELETE',
                headers: { 'If-Match': renamed.headers.get('etag')! },
            }
        );
        expect(deleted.status).toBe(200);
        // Its row, seen above, leaves the list, which still shows the other
        // source: the step cannot pass on a screen with no list at all.
        await expect(sourceRowByTitle(other, 'Renamed on NAS')).toHaveCount(0, {
            timeout: 25000,
        });
        await expect(
            sourceRowByTitle(other, 'Second shared upload')
        ).toBeVisible();
        // The device that added it loses it too, and keeps the other one.
        for (const name of ['NAS shared upload', 'Renamed on NAS'])
            await expect(first.getByText(name, { exact: true })).toHaveCount(
                0,
                { timeout: 25000 }
            );
        await expect(
            first
                .getByText('Second shared upload', { exact: true })
                .filter({ visible: true })
                .first()
        ).toBeVisible();
        expect(errors).toEqual([]);
    } finally {
        await context.close();
        await second.close();
        await server.close();
    }
});

// The PC app no longer links to a server (C572 A). An older version may have
// left its link in the data folder: the app opens its own library all the
// same, and leaves that file alone.
test('opens the PC on its own library, whatever server link an older version left there @electron @m3u @persistence', async () => {
    const server = await startSourceSyncServer();
    const directory = mkdtempSync(join(tmpdir(), 'iptvnator-own-library-'));
    const link = join(directory, 'source-server.json');
    let desktop: Awaited<ReturnType<typeof launchElectronApp>> | undefined;
    try {
        desktop = await launchElectronApp(directory);
        await openSources(desktop.mainWindow);
        await addTextSource(desktop.mainWindow, 'Own PC source');
        await closeElectronApp(desktop);
        desktop = undefined;
        const { instanceId } = await (
            await fetch(`${server.apiUrl}/v1/instance`)
        ).json();
        for (const content of [
            JSON.stringify({ apiUrl: server.apiUrl, instanceId }),
            '{truncated',
        ]) {
            writeFileSync(link, content);
            desktop = await launchElectronApp(directory);
            const page = desktop.mainWindow;
            await openSources(page);
            await expect(
                page
                    .getByText('Own PC source', { exact: true })
                    .filter({ visible: true })
                    .first()
            ).toBeVisible();
            await expect(page.getByTestId('source-sync-status')).toHaveCount(0);
            await expect(
                page.getByTestId('source-connection-recovery')
            ).toHaveCount(0);
            expect(readFileSync(link, 'utf8')).toBe(content);
            await closeElectronApp(desktop);
            desktop = undefined;
        }
        expect(
            (await (await fetch(`${server.apiUrl}/v1/sources`)).json()).entries
        ).toEqual([]);
    } finally {
        if (desktop) await closeElectronApp(desktop);
        await server.close();
        rmSync(directory, { recursive: true, force: true });
    }
});

test('authenticates the PWA and retains its isolated source cache while NAS is offline @web @m3u', async ({
    browser,
}) => {
    const token = 'synthetic-instance-token';
    const server = await startSourceSyncServer(token);
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.addInitScript(startInEnglish);
    try {
        const page = await context.newPage();
        await page.route('**/assets/app-config.js', (route) =>
            route.fulfill({
                contentType: 'application/javascript',
                body: `window.__IPTVNATOR_CONFIG__ = ${JSON.stringify({ BACKEND_URL: server.apiUrl })};`,
            })
        );
        await page.goto(`${frontendUrl}/workspace/sources`);
        const status = page.getByTestId('source-sync-status');
        const settings = status.getByRole('link', {
            name: 'Open server settings',
        });
        await expect(settings).toBeVisible();
        const discovery = `${server.apiUrl}/v1/instance`;
        await page.route(discovery, (route) =>
            route.abort('connectionrefused')
        );
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await expect(status).toContainText('Server unavailable');
        const retry = status.getByRole('button', { name: 'Retry connection' });
        await expect(retry).toBeVisible();
        await expect(settings).toHaveCount(0);
        await expect(status).not.toContainText('token');
        await expect(status.locator('input')).toHaveCount(0);
        await page.unroute(discovery);
        await retry.click();
        await settings.click();
        await page.getByTestId('source-server-token').fill(token);
        await page.getByTestId('source-server-connect').click();
        await expect(status).toHaveCount(0);
        await openSources(page);
        await expect(
            page.locator('[data-test-id="bar-settings"]')
        ).toBeVisible();
        await addTextSource(page, 'Authenticated NAS source');
        await openSources(page);
        await expect(
            page
                .getByText('Authenticated NAS source', { exact: true })
                .filter({ visible: true })
                .first()
        ).toBeVisible();
        expect(
            await page.evaluate(() =>
                localStorage.getItem('iptvnator:source-server')
            )
        ).not.toContain(token);
        const userState = await fetch(`${server.apiUrl}/v1/user-state`, {
            headers: { Authorization: `Bearer ${token}` },
        });
        expect(await userState.json()).toEqual({
            entries: {
                'xtream-favorites': {},
                'xtream-recent-items': {},
                'xtream-collection-items': {},
                'xtream-playback-positions': {},
            },
            tags: {
                'xtream-favorites': {},
                'xtream-recent-items': {},
                'xtream-collection-items': {},
                'xtream-playback-positions': {},
            },
        });
        await server.close();
        await page.reload();
        const notice = page.getByTestId('source-sync-status');
        await expect(notice).toContainText('Saved sources are available.', {
            timeout: 25000,
        });
        await expect(retry).toBeVisible();
        await expect(settings).toHaveCount(0);
        await expect(notice).not.toContainText('token');
        const source = page
            .getByText('Authenticated NAS source', { exact: true })
            .filter({ visible: true })
            .first();
        await expect(source).toBeVisible();
        await notice
            .getByRole('button', {
                name: 'Hide server notice until next launch',
            })
            .click();
        await expect(notice).toHaveCount(0);
        await openSettings(page);
        await openSettingsSection(page, 'server');
        await page.getByRole('button', { name: 'Check connection' }).click();
        await expect(page.getByTestId('source-server-refresh')).toBeEnabled();
        await expect(page.getByTestId('source-server-state')).toContainText(
            'Server unavailable'
        );
        await expect(notice).toHaveCount(0);
        await openSources(page);
        await expect(source).toBeVisible();
        await page.reload();
        await expect(notice).toContainText('Saved sources are available.');
        await expect(source).toBeVisible();
    } finally {
        await context.close();
        await server.close();
    }
});

test('opens shared Xtream and Stalker sources on three devices of the server @web @xtream @stalker', async ({
    browser,
    request,
}, testInfo) => {
    await resetMockServers(request, ['xtream', 'stalker']);
    const server = await startSourceSyncServer();
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.addInitScript(startInEnglish);
    const devices: ServerDevice[] = [];
    try {
        const page = await context.newPage();
        await browserClient(page, server.apiUrl);
        await addXtreamPortal(page, { name: 'NAS Xtream' });
        await expect(page.locator('.category-item').first()).toBeVisible({
            timeout: 25000,
        });
        await expect(
            page.locator('app-grid-list mat-card').first()
        ).toBeVisible({ timeout: 25000 });
        const second = await openServerDevice(browser, server.apiUrl);
        devices.push(second);
        await enterAccount(second.page, { title: 'NAS Xtream', tab: 'live' });
        await expect(second.page.locator('.category-item').first()).toBeVisible(
            { timeout: 25000 }
        );
        await routePlayableStreams(second.page);
        await second.page.locator('.category-item').first().click();
        await startAndConfirmPlayback(second.page, () =>
            firstChannel(second.page).click()
        );
        await addStalkerPortal(second.page, { name: 'NAS Stalker' });
        await waitForStalkerCatalog(second.page);

        await openSources(page);
        await expect(
            page
                .getByText('NAS Stalker', { exact: true })
                .filter({ visible: true })
                .first()
        ).toBeVisible({ timeout: 25000 });
        await enterAccount(page, { title: 'NAS Stalker', tab: 'movies' });
        await waitForStalkerCatalog(page);
        await routePlayableStreams(page);
        // Returns once Direct is open. After a click alone, the categories of
        // Movies were still there: the next step could choose one of them,
        // Direct opened without it, and its first channel never came.
        await page.evaluate(() => {
            const real = window.setTimeout;
            const late = (
                run: TimerHandler,
                wait?: number,
                ...rest: unknown[]
            ) => real.call(window, run, wait ?? 1500, ...rest);
            Object.assign(window, { realSetTimeout: real, setTimeout: late });
        });
        await openBarTab(page, 'Live TV');
        await expect(page.locator('.category-item').first()).toBeVisible();
        await page.locator('.category-item').first().click();
        await page.evaluate(() => {
            const { realSetTimeout } = window as unknown as {
                realSetTimeout: typeof window.setTimeout;
            };
            Object.assign(window, { setTimeout: realSetTimeout });
        });
        await startAndConfirmPlayback(page, () => firstChannel(page).click());

        const third = await openServerDevice(browser, server.apiUrl);
        devices.push(third);
        await expect(
            third.page
                .getByText('NAS Xtream', { exact: true })
                .filter({ visible: true })
                .first()
        ).toBeVisible();
        await enterAccount(third.page, {
            title: 'NAS Stalker',
            tab: 'movies',
        });
        await waitForStalkerCatalog(third.page);
        const inventory = await (
            await fetch(`${server.apiUrl}/v1/sources`)
        ).json();
        expect(inventory.entries).toHaveLength(2);
        expect(JSON.stringify(inventory)).not.toContain('stalkerToken');
        const sharedStalker = inventory.entries.find(
            (entry: { source: { kind: string } }) =>
                entry.source.kind === 'stalker'
        );
        const changedMac = '02:00:00:00:00:02';
        const refreshedSession = page.waitForRequest(
            (request) => {
                const url = new URL(request.url());
                return (
                    url.pathname.endsWith('/stalker') &&
                    url.searchParams.get('macAddress') === changedMac
                );
            },
            { timeout: 25000 }
        );
        const changedConnection = await fetch(
            `${server.apiUrl}/v1/sources/${sharedStalker.source.id}`,
            {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json',
                    'If-Match': sharedStalker.revision,
                },
                body: JSON.stringify({
                    ...sharedStalker.source,
                    macAddress: changedMac,
                }),
            }
        );
        expect(changedConnection.status).toBe(200);
        await refreshedSession;

        await openSettings(page);
        await openSettingsSection(page, 'server');
        await expect(page.getByTestId('source-server-state')).toContainText(
            'Connected'
        );
        await page.screenshot({
            path: testInfo.outputPath('server-settings-desktop.png'),
            fullPage: true,
        });
        await page.setViewportSize({ width: 390, height: 844 });
        await page.screenshot({
            path: testInfo.outputPath('server-settings-mobile.png'),
            fullPage: true,
        });
        expect(
            await page.evaluate(
                () => document.documentElement.scrollWidth <= window.innerWidth
            )
        ).toBe(true);
    } finally {
        for (const device of devices) await device.close();
        await context.close();
        await server.close();
    }
});

test('imports original browser sources once and returns to the preserved local library @web @m3u', async ({
    browser,
}) => {
    const server = await startSourceSyncServer();
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.addInitScript(startInEnglish);
    try {
        const page = await context.newPage();
        await page.route('**/assets/app-config.js', (route) =>
            route.fulfill({
                contentType: 'application/javascript',
                body: 'window.__IPTVNATOR_CONFIG__ = {};',
            })
        );
        await page.goto(`${frontendUrl}/workspace/sources`);
        await addTextSource(page, 'Retained local source');
        const instance = await (
            await fetch(`${server.apiUrl}/v1/instance`)
        ).json();
        await page.evaluate(
            (connection) =>
                localStorage.setItem(
                    'iptvnator:source-server',
                    JSON.stringify(connection)
                ),
            { apiUrl: server.apiUrl, instanceId: instance.instanceId }
        );
        await page.reload();
        await openSources(page);
        await expect(
            page.getByText('Retained local source', { exact: true })
        ).toHaveCount(0);
        await openSettings(page);
        await openSettingsSection(page, 'server');
        await page.getByTestId('source-server-import').click();
        await expect(page.locator('app-settings-server-section li')).toHaveText(
            ['Retained local source']
        );
        await page.getByTestId('source-server-import-confirm').click();
        await expect(
            page.getByTestId('source-server-import-confirm')
        ).toBeHidden();
        await page.getByTestId('source-server-import').click();
        await page.getByTestId('source-server-import-confirm').click();
        await expect(
            page.getByTestId('source-server-import-confirm')
        ).toBeHidden();
        const inventory = await (
            await fetch(`${server.apiUrl}/v1/sources`)
        ).json();
        expect(inventory.entries).toHaveLength(1);
        await page
            .getByRole('button', { name: 'Disconnect', exact: true })
            .click();
        await expect(page.getByTestId('source-server-connect')).toBeVisible();
        await openSources(page);
        await expect(
            page
                .getByText('Retained local source', { exact: true })
                .filter({ visible: true })
                .first()
        ).toBeVisible();
        expect(
            (await (await fetch(`${server.apiUrl}/v1/sources`)).json()).entries
        ).toHaveLength(1);
    } finally {
        await context.close();
        await server.close();
    }
});

// The parental lock left Aurora (Hugo, 17 Nov 2026 at 03:19): only the
// deletion and the reuse of the same source ID remain to prove here.
test('removes a remotely deleted source and shows it again on ID reuse @web @persistence', async ({
    browser,
    request,
}) => {
    const server = await startSourceSyncServer();
    const source = {
        id: 'remote-reused-source',
        title: 'Remote reused source',
        kind: 'm3u-text',
        rawM3u: '#EXTM3U\n#EXTINF:-1 group-title="Private",Channel\nhttps://streams.example.test/shared.ts',
    };
    let device: ServerDevice | undefined;
    try {
        const created = await request.put(
            `${server.apiUrl}/v1/sources/${source.id}`,
            { headers: { 'If-None-Match': '*' }, data: source }
        );
        expect(created.ok()).toBe(true);
        device = await openServerDevice(browser, server.apiUrl);
        const page = device.page;
        await expect(
            page
                .getByText(source.title, { exact: true })
                .filter({ visible: true })
                .first()
        ).toBeVisible({ timeout: 25000 });
        const deleted = await request.delete(
            `${server.apiUrl}/v1/sources/${source.id}`,
            { headers: { 'If-Match': created.headers()['etag'] } }
        );
        expect(deleted.ok()).toBe(true);
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await expect(page.getByText(source.title, { exact: true })).toHaveCount(
            0,
            { timeout: 25000 }
        );
        expect(
            (
                await request.put(`${server.apiUrl}/v1/sources/${source.id}`, {
                    headers: { 'If-None-Match': '*' },
                    data: source,
                })
            ).ok()
        ).toBe(true);
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await expect(
            page
                .getByText(source.title, { exact: true })
                .filter({ visible: true })
                .first()
        ).toBeVisible({ timeout: 25000 });
    } finally {
        await device?.close();
        await server.close();
    }
});
