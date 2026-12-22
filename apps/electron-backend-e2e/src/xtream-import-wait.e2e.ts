import { createServer, request as forwardRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSources,
    refreshSource,
    resetMockServers,
    restartElectronApp,
    test,
    waitForXtreamCatalog,
    xtreamMockServer,
} from './electron-test-fixtures';
import { enterAccount } from './support/open-active-account';
import {
    readXtreamImportState,
    xtreamPlaylistIdFromUrl,
} from './xtream-import-wait';

/**
 * Longer than the 5 s the catalog wait gives the loading overlay to appear.
 * The overlay appears only once the account check has answered, which a mock
 * generating a large catalog on its first request can take this long to do.
 */
const ACCOUNT_INFO_DELAY_MS = 7_000;
/** Keeps series importing after the movie cards are already visible. */
const SERIES_LIST_DELAY_MS = 3_000;

interface DelayingProxy {
    readonly origin: string;
    /** Answers at once from now on. */
    speedUp(): void;
    close(): Promise<void>;
}

function portalDelay(url: URL): number {
    if (!url.pathname.endsWith('/player_api.php')) {
        return 0;
    }
    const action = url.searchParams.get('action');
    if (action === null || action === 'get_account_info') {
        return ACCOUNT_INFO_DELAY_MS;
    }
    return action === 'get_series' ? SERIES_LIST_DELAY_MS : 0;
}

/** Forwards GET requests to `target`, delayed by `portalDelay` until sped up. */
async function startDelayingProxy(target: string): Promise<DelayingProxy> {
    const upstream = new URL(target);
    let delaying = true;
    const server = createServer((request, response) => {
        const url = new URL(request.url ?? '/', 'http://proxy.invalid');
        setTimeout(
            () => {
                const forwarded = forwardRequest(
                    {
                        headers: { ...request.headers, host: upstream.host },
                        hostname: upstream.hostname,
                        method: request.method,
                        path: request.url,
                        port: upstream.port,
                    },
                    (answer) => {
                        response.writeHead(
                            answer.statusCode ?? 502,
                            answer.headers
                        );
                        answer.pipe(response);
                    }
                );
                forwarded.on('error', () => response.destroy());
                forwarded.end();
            },
            delaying ? portalDelay(url) : 0
        );
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const { port } = server.address() as AddressInfo;
    return {
        origin: `http://127.0.0.1:${port}`,
        speedUp: () => {
            delaying = false;
        },
        close: () =>
            new Promise<void>((resolve) => {
                server.closeAllConnections();
                server.close(() => resolve());
            }),
    };
}

/**
 * Closing the app right after the wait must not interrupt the import: the next
 * launch reuses a type only when its status reads `completed` and rows exist,
 * and global search finds nothing of a type whose rows are missing.
 */
async function expectCatalogComplete(
    page: Page,
    playlistId = xtreamPlaylistIdFromUrl(page.url())
): Promise<void> {
    expect(playlistId).not.toBeNull();
    const imported = {
        status: 'completed',
        hasCategories: true,
        hasContent: true,
    };
    expect(await readXtreamImportState(page, playlistId as string)).toEqual({
        live: imported,
        movie: imported,
        series: imported,
    });
}

test('@xtream @electron the catalog wait holds on a slow portal, through a slow refresh, and on a saved catalog that loads slowly', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(240_000);
    await resetMockServers(request, ['xtream']);
    const proxy = await startDelayingProxy(xtreamMockServer);
    try {
        const title = 'Slow account check portal';
        let app = await launchElectronApp(dataDir);
        try {
            await test.step('waits for every type when the portal answers after the overlay window', async () => {
                await addXtreamPortal(app.mainWindow, {
                    name: title,
                    serverUrl: proxy.origin,
                });
                await waitForXtreamCatalog(app.mainWindow);
                await expectCatalogComplete(app.mainWindow);
            });

            await test.step('a slow refresh updates the catalog in place: it stays complete, and is whole once the account is free', async () => {
                const playlistId = xtreamPlaylistIdFromUrl(
                    app.mainWindow.url()
                );

                // Since R5 (C216 a) a refresh updates the catalog in place:
                // nothing is deleted, no confirmation, the page stays. While
                // the slow lists are on their way, the catalog reads complete;
                // once the account is free, closing loses nothing.
                await openSources(app.mainWindow);
                await refreshSource(app.mainWindow, title);
                const prepare = app.mainWindow
                    .getByTestId('account-poster')
                    .getByTestId('account-prepare');
                await expect(prepare).toBeDisabled({ timeout: 5000 });
                await expect(
                    app.mainWindow.locator('mat-dialog-container')
                ).toHaveCount(0);
                await expectCatalogComplete(app.mainWindow, playlistId);
                await expect(prepare).toBeEnabled({ timeout: 60_000 });
                await expect(app.mainWindow).toHaveURL(
                    /\/workspace\/sources$/u
                );
                await expectCatalogComplete(app.mainWindow, playlistId);
            });

            await test.step('waits for a saved catalog that loads slowly, with nothing over the page', async () => {
                // From here on, only the saved catalog is slow.
                proxy.speedUp();
                app = await restartElectronApp(app, dataDir);
                await app.electronApp.evaluate(({ ipcMain }) => {
                    type Handler = (...args: unknown[]) => Promise<unknown>;
                    const handlers = (
                        ipcMain as typeof ipcMain & {
                            _invokeHandlers: Map<string, Handler>;
                        }
                    )._invokeHandlers;
                    const readContent = handlers.get('DB_GET_CONTENT');
                    if (!readContent) {
                        throw new Error('Missing Xtream content IPC handler');
                    }
                    ipcMain.removeHandler('DB_GET_CONTENT');
                    ipcMain.handle(
                        'DB_GET_CONTENT',
                        async (event, playlistId, type) => {
                            if (type === 'movie' || type === 'series') {
                                await new Promise((resolve) =>
                                    setTimeout(resolve, 1_800)
                                );
                            }
                            return readContent(event, playlistId, type);
                        }
                    );
                });

                const page = app.mainWindow;
                // Into the account from the bar (S2-6, C167 b: « Comptes » is
                // its poster alone).
                await enterAccount(page, { title });
                await waitForXtreamCatalog(page, { cached: true });

                // A visible card can still be covered by a loading screen.
                const overlay = page.locator(
                    '.workspace-loading-overlay, [data-test-id="aurora-loading-screen"]'
                );
                expect(await overlay.count()).toBe(0);
            });
        } finally {
            await closeElectronApp(app);
        }
    } finally {
        await proxy.close();
    }
});
