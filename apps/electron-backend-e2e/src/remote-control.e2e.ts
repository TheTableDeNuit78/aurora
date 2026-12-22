import { APIRequestContext, Page } from '@playwright/test';
import { AddressInfo, createServer as createNetServer } from 'net';

import {
    addStalkerPortal,
    addXtreamPortal,
    channelItemByTitle,
    closeElectronApp,
    enableRemoteControl,
    expect,
    fillLiveSidebarListSearch,
    fillWorkspaceSearch,
    goToDashboard,
    importM3uPlaylistFromNativeDialog,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    saveSettings,
    resetMockServers,
    test,
    waitForM3uCatalog,
    waitForStalkerCatalog,
    waitForXtreamCatalog,
    writeTemporaryM3uFile,
} from './electron-test-fixtures';
import { applyTheme } from './theme-contrast';

type RemoteControlStatus = {
    channelName?: string;
    channelNumber?: number;
    isLiveView: boolean;
    muted?: boolean;
    portal: 'm3u' | 'xtream' | 'stalker' | 'unknown';
    supportsVolume?: boolean;
    volume?: number;
};

test.describe('Electron Remote Control', () => {
    test('@remote-control @electron rejects foreign-origin commands and keeps local JSON commands working', async ({
        dataDir,
        request,
    }) => {
        const remotePort = await reserveFreePort();
        const app = await launchElectronApp(dataDir);
        try {
            await openSettings(app.mainWindow);
            await enableRemoteControl(app.mainWindow, remotePort);
            await saveSettings(app.mainWindow);
            await waitForRemoteControlServer(request, remotePort);
            const forbiddenHeaders: Record<string, string>[] = [
                { Origin: 'http://unrelated.example.test' },
                { Origin: 'null' },
                { 'Content-Type': 'text/plain' },
            ];
            for (const headers of forbiddenHeaders) {
                const response = await request.post(
                    remoteControlUrl(remotePort, '/channel/up'),
                    {
                        headers,
                        data: {},
                    }
                );
                expect(response.status()).toBe(403);
            }
            await postRemoteCommand(request, remotePort, '/channel/up');
        } finally {
            await closeElectronApp(app);
        }
    });

    // Aurora has no radio (Hugo, 17 Nov 2026 at 03:28): Live TV only.
    for (const mode of ['xtream', 'stalker'] as const) {
        test(`@remote-control @electron ${mode} keeps playback order while browsing and reveals the playing channel`, async ({
            dataDir,
            request,
        }) => {
            test.setTimeout(120000);
            const provider = mode;
            await resetMockServers(request, [provider]);
            const remotePort = await reserveFreePort();
            const app = await launchElectronApp(dataDir);
            try {
                const page = app.mainWindow;
                await openSettings(page);
                await openSettingsSection(page, 'playback');
                // C318 c: ArtPlayer gone, the HTML5 player (hls.js too).
                await selectSettingsOption(
                    page,
                    'select-video-player',
                    'html5'
                );
                await enableRemoteControl(page, remotePort);
                await saveSettings(page);
                await waitForRemoteControlServer(request, remotePort);
                await goToDashboard(page);
                if (provider === 'xtream') {
                    await addXtreamPortal(page);
                    await waitForXtreamCatalog(page);
                } else {
                    await addStalkerPortal(page);
                    await waitForStalkerCatalog(page);
                }
                await page
                    .getByRole('link', {
                        name: 'Live TV',
                        exact: true,
                    })
                    .click();
                const categories = page.locator(
                    '.context-panel .category-item:not([data-category-id="*"])'
                );
                await expect(categories.nth(1)).toBeVisible();
                const originalCategory = categories.first();
                const browsedCategory = categories.nth(1);
                await originalCategory.click();
                if (provider === 'xtream') {
                    // A category of Xtream's Direct keeps its tiles until a
                    // channel plays (C63 A, Hugo, 18 Nov 2026 at 12:55): the
                    // first one plays, and the list comes.
                    await page
                        .locator(
                            'app-live-stream-layout mat-card.grid-card--tile'
                        )
                        .first()
                        .click();
                }
                const rows = page
                    .locator('#live-channels')
                    .getByTestId('channel-item');
                await expect(rows.nth(2)).toBeVisible();
                if (provider === 'xtream') {
                    // Read the order before sorting: the menu closes before the
                    // virtual list re-renders, and reading the titles too early
                    // captured the server order while the click below landed
                    // on the re-sorted first row (flaky on slow runners).
                    const serverOrder = await rows
                        .locator('.channel-name')
                        .allTextContents();
                    await page
                        .getByRole('button', {
                            name: 'Sort channels',
                            exact: true,
                        })
                        .click();
                    await page
                        .getByRole('menuitemradio', { name: 'Name Z-A' })
                        .click();
                    await expect
                        .poll(() =>
                            rows.locator('.channel-name').allTextContents()
                        )
                        .not.toEqual(serverOrder);
                }
                const titles = await rows
                    .locator('.channel-name')
                    .allTextContents();
                const [first, second, third] = titles.map((title) =>
                    title.trim()
                );
                expect(first).toBeTruthy();
                expect(second).toBeTruthy();
                expect(third).toBeTruthy();
                await rows.first().click();
                await waitForRemoteStatus(
                    request,
                    remotePort,
                    (status) =>
                        status.portal === provider &&
                        status.channelName === first &&
                        status.channelNumber === 1
                );
                await browsedCategory.click();
                await expect(browsedCategory).toHaveAttribute(
                    'aria-current',
                    'true'
                );
                if (provider === 'xtream') {
                    await page
                        .getByRole('button', {
                            name: 'Sort channels',
                            exact: true,
                        })
                        .click();
                    await page
                        .getByRole('menuitemradio', { name: 'Name A-Z' })
                        .click();
                }
                // Xtream's Direct filters its list from its own field
                // (C70 A); Stalker's keeps the bar.
                await (provider === 'xtream'
                    ? fillLiveSidebarListSearch(page, '__no_playing_channel__')
                    : fillWorkspaceSearch(page, '__no_playing_channel__'));
                await page.waitForURL(/q=__no_playing_channel__/);
                await expect(rows).toHaveCount(0);
                await waitForRemoteStatus(
                    request,
                    remotePort,
                    (status) =>
                        status.portal === provider &&
                        status.channelName === first &&
                        status.channelNumber === 1
                );
                await postRemoteCommand(
                    request,
                    remotePort,
                    '/channel/select-number',
                    { number: 2 }
                );
                await waitForRemoteStatus(
                    request,
                    remotePort,
                    (status) =>
                        status.channelName === second &&
                        status.channelNumber === 2
                );
                await expect(browsedCategory).toHaveAttribute(
                    'aria-current',
                    'true'
                );
                await postRemoteCommand(request, remotePort, '/channel/down');
                await waitForRemoteStatus(
                    request,
                    remotePort,
                    (status) =>
                        status.channelName === third &&
                        status.channelNumber === 3
                );
                await postRemoteCommand(request, remotePort, '/channel/up');
                await waitForRemoteStatus(
                    request,
                    remotePort,
                    (status) =>
                        status.channelName === second &&
                        status.channelNumber === 2
                );
                await expect(browsedCategory).toHaveAttribute(
                    'aria-current',
                    'true'
                );
                const media = page.locator('app-web-player-view video').first();
                await expect(media).toBeAttached();
                const originalMedia = await media.elementHandle();
                const originalSource = await media.evaluate(
                    (element: HTMLMediaElement) => element.src
                );
                const reveal = page.getByRole('button', {
                    name: 'Show playing channel',
                    exact: true,
                });
                await expect(reveal).toBeVisible();
                for (const theme of ['light', 'dark'] as const) {
                    // Aurora, the default theme, stays dark whatever the
                    // system says (8d6104272): each theme is set the way
                    // SettingsService does, without leaving the player.
                    await applyTheme(page, theme);
                    if (theme === 'dark') {
                        await expect(page.locator('body')).toHaveClass(
                            /dark-theme/
                        );
                    } else {
                        await expect(page.locator('body')).not.toHaveClass(
                            /dark-theme/
                        );
                    }
                    await page.screenshot({
                        path: test
                            .info()
                            .outputPath(`${mode}-show-playing-${theme}.png`),
                    });
                }
                await reveal.click();
                await expect(originalCategory).toHaveAttribute(
                    'aria-current',
                    'true'
                );
                await expect(
                    page.locator(
                        'app-workspace-shell-header input[type="search"]'
                    )
                ).toHaveValue('');
                await expect(page.locator('#live-channels')).toBeFocused();
                const activeRow = channelItemByTitle(page, second).first();
                await expect(activeRow).toBeVisible();
                await expect(activeRow).toHaveClass(/active/);
                await expect(reveal).toHaveCount(0);
                expect(
                    await media.evaluate(
                        (element, previous) => element === previous,
                        originalMedia
                    )
                ).toBe(true);
                await expect(media).toHaveJSProperty('src', originalSource);
                await waitForRemoteStatus(
                    request,
                    remotePort,
                    (status) =>
                        status.channelName === second &&
                        status.channelNumber === 2
                );
                await page.screenshot({
                    path: test.info().outputPath(`${mode}-revealed-dark.png`),
                });
                // Category-only root browsing does not change the URL; a
                // router no-op must still reveal without restarting playback.
                await browsedCategory.click();
                await expect(reveal).toBeVisible();
                await reveal.click();
                await expect(originalCategory).toHaveAttribute(
                    'aria-current',
                    'true'
                );
                await expect(activeRow).toBeVisible();
                expect(
                    await media.evaluate(
                        (element, previous) => element === previous,
                        originalMedia
                    )
                ).toBe(true);
                await originalMedia?.dispose();
            } finally {
                await closeElectronApp(app);
            }
        });
    }

    test('@remote-control @m3u @electron applies remote volume commands to the selected built-in video player', async ({
        dataDir,
        request,
    }) => {
        const remotePort = await reserveFreePort();
        const channelName = 'Remote HTML5 Channel';
        const playlistFile = writeTemporaryM3uFile(
            dataDir,
            'remote-control-video.m3u',
            [
                {
                    groupTitle: 'Remote',
                    name: channelName,
                    url: 'https://example.channels/remote-html5-player.m3u8',
                },
            ]
        );
        const app = await launchElectronApp(dataDir);

        try {
            await openSettings(app.mainWindow);
            await openSettingsSection(app.mainWindow, 'playback');
            await selectSettingsOption(
                app.mainWindow,
                'select-video-player',
                'html5'
            );
            await enableRemoteControl(app.mainWindow, remotePort);
            await saveSettings(app.mainWindow);
            await waitForRemoteControlServer(request, remotePort);

            await goToDashboard(app.mainWindow);
            await importM3uPlaylistFromNativeDialog(app, playlistFile);
            await waitForM3uCatalog(app.mainWindow);
            await channelItemByTitle(app.mainWindow, channelName)
                .first()
                .click();

            const playerVideo = app.mainWindow
                .locator('app-html-video-player video')
                .first();
            await expect(playerVideo).toHaveCount(1, { timeout: 20000 });
            await waitForRemoteStatus(request, remotePort, (status) => {
                return (
                    status.portal === 'm3u' &&
                    status.channelName === channelName &&
                    status.supportsVolume === true &&
                    roundVolume(status.volume) === 1
                );
            });

            await postRemoteCommand(request, remotePort, '/volume/down');

            await waitForRemoteStatus(request, remotePort, (status) => {
                return (
                    status.portal === 'm3u' &&
                    status.channelName === channelName &&
                    status.supportsVolume === true &&
                    roundVolume(status.volume) === 0.9 &&
                    status.muted === false
                );
            });
            await expect
                .poll(() =>
                    readMediaVolume(
                        app.mainWindow,
                        'app-html-video-player video'
                    )
                )
                .toBe(0.9);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@remote-control @m3u @electron never lists an M3U radio station and steps over it — Aurora has no radio', async ({
        dataDir,
        request,
    }) => {
        // Aurora has no radio (Hugo, 17 Nov 2026 at 03:28: « pour la radio,
        // ouais, si tu peux tout enlever »): a playlist's radio="true" entry
        // is dropped on import, so the list never shows it and the remote's
        // channel numbers and next-channel step go straight over it.
        const remotePort = await reserveFreePort();
        const firstChannel = 'Remote First Channel';
        const station = 'Remote Old Radio Station';
        const secondChannel = 'Remote Second Channel';
        const playlistFile = writeTemporaryM3uFile(
            dataDir,
            'remote-control-no-radio.m3u',
            [
                {
                    groupTitle: 'Remote',
                    name: firstChannel,
                    url: 'https://example.channels/remote-first.m3u8',
                },
                {
                    groupTitle: 'Remote',
                    name: station,
                    radio: true,
                    url: 'https://example.channels/remote-radio-stream.mp3',
                },
                {
                    groupTitle: 'Remote',
                    name: secondChannel,
                    url: 'https://example.channels/remote-second.m3u8',
                },
            ]
        );
        const app = await launchElectronApp(dataDir);

        try {
            await openSettings(app.mainWindow);
            await enableRemoteControl(app.mainWindow, remotePort);
            await saveSettings(app.mainWindow);
            await waitForRemoteControlServer(request, remotePort);

            await goToDashboard(app.mainWindow);
            await importM3uPlaylistFromNativeDialog(app, playlistFile);
            await waitForM3uCatalog(app.mainWindow);

            await expect(
                channelItemByTitle(app.mainWindow, firstChannel).first()
            ).toBeVisible();
            await expect(
                channelItemByTitle(app.mainWindow, secondChannel).first()
            ).toBeVisible();
            await expect(
                channelItemByTitle(app.mainWindow, station)
            ).toHaveCount(0);

            await channelItemByTitle(app.mainWindow, firstChannel)
                .first()
                .click();
            await waitForRemoteStatus(
                request,
                remotePort,
                (status) =>
                    status.portal === 'm3u' &&
                    status.channelName === firstChannel &&
                    status.channelNumber === 1
            );

            await postRemoteCommand(request, remotePort, '/channel/down');

            await waitForRemoteStatus(
                request,
                remotePort,
                (status) =>
                    status.portal === 'm3u' &&
                    status.channelName === secondChannel &&
                    status.channelNumber === 2
            );
        } finally {
            await closeElectronApp(app);
        }
    });
});

async function selectSettingsOption(
    page: Page,
    selectTestId: string,
    optionTestId: string
): Promise<void> {
    await page.getByTestId(selectTestId).click();
    await page.getByTestId(optionTestId).click();
}

async function reserveFreePort(): Promise<number> {
    return new Promise((resolve, reject) => {
        const server = createNetServer();

        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const address = server.address() as AddressInfo | null;
            if (!address) {
                server.close();
                reject(new Error('Could not reserve a remote control port.'));
                return;
            }

            server.close(() => resolve(address.port));
        });
    });
}

async function waitForRemoteControlServer(
    request: APIRequestContext,
    port: number
): Promise<void> {
    await waitForRemoteStatus(
        request,
        port,
        (status) => status.portal === 'unknown' && status.isLiveView === false
    );
}

async function waitForRemoteStatus(
    request: APIRequestContext,
    port: number,
    predicate: (status: RemoteControlStatus) => boolean
): Promise<RemoteControlStatus> {
    // Typed through an assertion so the poll callback's writes stay visible
    // to the return below instead of narrowing to the initial null.
    let latestStatus = null as RemoteControlStatus | null;

    try {
        await expect
            .poll(
                async () => {
                    latestStatus = await getRemoteStatus(request, port);
                    return latestStatus ? predicate(latestStatus) : false;
                },
                { timeout: 20000 }
            )
            .toBe(true);
    } catch (error) {
        // The predicate alone says nothing about how far the status got;
        // surface the last payload so a CI failure is diagnosable.
        throw new Error(
            `Remote status never matched. Last status: ${JSON.stringify(latestStatus)}`,
            { cause: error }
        );
    }

    if (!latestStatus) {
        throw new Error('Remote status poll passed without a status payload');
    }
    return latestStatus;
}

async function getRemoteStatus(
    request: APIRequestContext,
    port: number
): Promise<RemoteControlStatus | null> {
    try {
        const response = await request.get(remoteControlUrl(port, '/status'), {
            timeout: 1000,
        });

        if (!response.ok()) {
            return null;
        }

        return (await response.json()) as RemoteControlStatus;
    } catch {
        return null;
    }
}

async function postRemoteCommand(
    request: APIRequestContext,
    port: number,
    path: string,
    data: Record<string, unknown> = {}
): Promise<void> {
    const response = await request.post(remoteControlUrl(port, path), {
        data,
    });

    expect(response.ok()).toBe(true);
}

function remoteControlUrl(port: number, path: string): string {
    return `http://127.0.0.1:${port}/api/remote-control${path}`;
}

async function readMediaVolume(page: Page, selector: string): Promise<number> {
    return page
        .locator(selector)
        .first()
        .evaluate((element) => {
            return Number((element as HTMLMediaElement).volume.toFixed(2));
        });
}

function roundVolume(volume: number | undefined): number | null {
    if (volume === undefined) {
        return null;
    }

    return Number(volume.toFixed(2));
}
