import type { Page } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'path';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    type LaunchedElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    workspaceRoot,
} from './electron-test-fixtures';
import { startSlowXtreamPortal } from './support/slow-xtream-portal';
import { openActiveAccount } from './support/open-active-account';

// ---------------------------------------------------------------------------
// C158 a (Hugo, 27 Nov 2026 at 16:16: « C158A »): the series imported before
// H26 4-8 kept no backdrop of their list, and a completed catalogue is read
// from the database, never asked again — their sheet waited for the detail to
// show one. Once per account, the main process now asks the list again in the
// background and the database worker writes each series' list backdrop where
// its row has none; then the account is marked done for good.
// Here: an account imported, then made as an import of before H26 4-8 left it
// (the backdrops emptied, the mark removed); the app started again, its fill
// on at once (in e2e runs it is off unless its delay is set). The rows get
// their list's backdrop, the account is marked, and a sheet opened while its
// detail is held shows the list's backdrop.
// The same three launches carry the other search done at rest (idea 55): fifty
// logos on a site that no longer answers, the same ones on another site of the
// account. The second launch searches, and the old addresses show their
// pictures; the third searches nothing, and shows them from what was kept.
// ---------------------------------------------------------------------------

const ACCOUNT = { username: 'marketing', password: 'marketing' };
const DETAIL_DELAY_MS = 6_000;
const SOONER_MS = 3_000;
const FILL_KEY = 'xtream-series-backdrop-fill:';

/** One statement on the app's database, beside its worker (WAL). */
async function sql(
    app: LaunchedElectronApp,
    dataDir: string,
    statement: string
): Promise<unknown> {
    return app.electronApp.evaluate(
        (_electron, { file, dependency, statement }) => {
            const Database = process
                    .getBuiltinModule('module')
                    .createRequire(dependency)(dependency),
                db = new Database(file);
            try {
                return db.prepare(statement).reader
                    ? db.prepare(statement).all()
                    : db.prepare(statement).run();
            } finally {
                db.close();
            }
        },
        {
            file: join(dataDir, 'databases/iptvnator.db'),
            dependency: join(workspaceRoot, 'node_modules/better-sqlite3'),
            statement,
        }
    );
}

/** The first non-empty backdrop a list item names, as the import keeps it. */
function firstBackdrop(value: unknown): string | undefined {
    for (const address of Array.isArray(value) ? value : [value]) {
        const trimmed = typeof address === 'string' ? address.trim() : '';
        if (trimmed) return trimmed;
    }
    return undefined;
}

/** The new site of the logos, and the address of one that is gone. */
async function startLogoSites() {
    const png = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        'base64'
    );
    const listen = async () => {
        const server = createServer((request, response) => {
            const held = /^\/logos\/\d+\.png$/.test(request.url ?? '');
            response.writeHead(held ? 200 : 404, {
                'content-type': held ? 'image/png' : 'text/plain',
                'cache-control': 'no-store',
            });
            response.end(held ? png : undefined);
        });
        await new Promise<void>((resolve) =>
            server.listen(0, '127.0.0.1', resolve)
        );
        const { port } = server.address() as AddressInfo;
        const close = () =>
            new Promise<void>((resolve) => {
                server.closeAllConnections();
                server.close(() => resolve());
            });
        return { origin: `http://127.0.0.1:${port}`, close };
    };
    // Both open at once: two ports.
    const [now, gone] = await Promise.all([listen(), listen()]);
    await gone.close();
    return { now: now.origin, gone: gone.origin, close: now.close };
}

/** Whether the page shows the picture of this address. */
const shows = (page: Page, address: string) =>
    page.evaluate(
        (src) =>
            new Promise<boolean>((resolve) => {
                const image = new Image();
                image.onload = () => resolve(image.naturalWidth > 0);
                image.onerror = () => resolve(false);
                image.src = src;
            }),
        address
    );

type SeriesRow = { xtream_id: number; backdrop_url: string | null };

test.describe('Aurora: the series imported before their list backdrops get them once (C158 a)', () => {
    test('emptied backdrops come back from the list at the next start, once, and the sheet shows them before its detail', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const portal = await startSlowXtreamPortal();
        const logos = await startLogoSites();
        try {
            const listed = (await (
                await request.get(
                    `${portal.origin}/player_api.php?username=${ACCOUNT.username}&password=${ACCOUNT.password}&action=get_series`
                )
            ).json()) as {
                series_id: number | string;
                backdrop_path?: unknown;
            }[];
            const expected = new Map(
                listed
                    .map((item) => [
                        Number(item.series_id),
                        firstBackdrop(item.backdrop_path),
                    ])
                    .filter((pair): pair is [number, string] => !!pair[1])
            );
            expect(
                expected.size,
                'series with a list backdrop'
            ).toBeGreaterThan(0);

            // 1. The account imported; its fill off (an e2e run, no delay set).
            let app = await launchElectronApp(dataDir);
            let playlistId = '';
            try {
                const page = app.mainWindow;
                await page.setViewportSize({ width: 1600, height: 900 });
                await addXtreamPortal(page, {
                    serverUrl: portal.origin,
                    ...ACCOUNT,
                });
                await waitForXtreamWorkspaceReady(page);
                await page.getByTestId('bar-tab-series').click();
                await page
                    .locator(
                        'app-workspace-context-panel .category-item:visible'
                    )
                    .first()
                    .click();
                await expect(
                    page.locator('.category-content-layout mat-card').first()
                ).toBeVisible({ timeout: 30_000 });
                const status = (await sql(
                    app,
                    dataDir,
                    "SELECT key FROM app_state WHERE key LIKE 'xtream-import-status:%:series' AND value = 'completed'"
                )) as { key: string }[];
                expect(status).toHaveLength(1);
                playlistId = status[0].key.split(':')[1];
                // A new import keeps the backdrops itself and marks the account.
                expect(
                    await sql(
                        app,
                        dataDir,
                        `SELECT value FROM app_state WHERE key = '${FILL_KEY}${playlistId}'`
                    )
                ).toEqual([{ value: 'done' }]);

                // 2. As an import of before H26 4-8 left it.
                await sql(
                    app,
                    dataDir,
                    "UPDATE content SET backdrop_url = NULL WHERE type = 'series'"
                );
                await sql(
                    app,
                    dataDir,
                    `DELETE FROM app_state WHERE key = '${FILL_KEY}${playlistId}'`
                );
                // Fifty channels with a logo of each site.
                await sql(
                    app,
                    dataDir,
                    `INSERT INTO content (category_id, xtream_id, title, type, poster_url)
                     WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 100)
                     SELECT (SELECT id FROM categories WHERE type = 'live' LIMIT 1), 900000 + i, 'Logo ' || i, 'live',
                            CASE WHEN i > 50 THEN '${logos.now}' ELSE '${logos.gone}' END || '/logos/' || i || '.png' FROM n`
                );
                // read once: the picture itself settles it, loaded or failed
                expect(await shows(page, `${logos.now}/logos/1.png`)).toBe(
                    true
                );
                // read once: asked again, the new address could be known by then
                expect(await shows(page, `${logos.gone}/logos/1.png`)).toBe(
                    false
                );
            } finally {
                await closeElectronApp(app);
            }

            // 3. Started again, its fill on at once.
            const fillOn = {
                env: { AURORA_SERIES_BACKDROP_FILL_START_MS: '0' },
            };
            const launched = Date.now();
            app = await launchElectronApp(dataDir, {
                env: { ...fillOn.env, AURORA_MOVED_PICTURES_START_MS: '0' },
            });
            let filledAfterMs = 0;
            try {
                const page = app.mainWindow;
                await page.setViewportSize({ width: 1600, height: 900 });
                await expect
                    .poll(
                        async () =>
                            sql(
                                app,
                                dataDir,
                                `SELECT value FROM app_state WHERE key = '${FILL_KEY}${playlistId}'`
                            ),
                        { timeout: 60_000 }
                    )
                    .toEqual([{ value: 'done' }]);
                filledAfterMs = Date.now() - launched;
                const rows = (await sql(
                    app,
                    dataDir,
                    "SELECT xtream_id, backdrop_url FROM content WHERE type = 'series'"
                )) as SeriesRow[];
                expect(rows.length).toBeGreaterThan(0);
                for (const row of rows) {
                    expect(row.backdrop_url, `series ${row.xtream_id}`).toBe(
                        expected.get(row.xtream_id) ?? null
                    );
                }
                console.log(
                    `[C158 a] ${rows.length} series filled, the account marked ${filledAfterMs} ms after the launch`
                );
                // The logos of the site that is gone, from the one that holds them.
                await expect
                    .poll(() => shows(page, `${logos.gone}/logos/2.png`), {
                        timeout: 60_000,
                    })
                    .toBe(true);

                // 4. A sheet opened while its detail is held: the list's backdrop.
                // A restart shows the last view: the account opened again
                // from its source row (aurora-opened-sheets.e2e.ts).
                await openActiveAccount(page);
                portal.setDelays({ get_series_info: DETAIL_DELAY_MS });
                await page.getByTestId('bar-tab-series').click();
                await page
                    .locator(
                        'app-workspace-context-panel .category-item:visible'
                    )
                    .first()
                    .click();
                const card = page
                    .locator('.category-content-layout mat-card')
                    .first();
                await expect(card).toBeVisible({ timeout: 30_000 });
                await card.click();
                await expect(page).toHaveURL(/\/series\/[^/]+\/\d+/);
                const serialId = Number(
                    /\/series\/[^/]+\/(\d+)/.exec(page.url())?.[1]
                );
                const backdrop = expected.get(serialId);
                expect(
                    backdrop,
                    `the list's backdrop of ${serialId}`
                ).toBeTruthy();
                await expect(
                    page.locator('[data-test-id="hero-pending-description"]')
                ).toBeVisible({ timeout: SOONER_MS });
                await expect(
                    page.locator('[data-test-id="hero-backdrop"] img')
                ).toHaveAttribute('src', backdrop as string, {
                    timeout: SOONER_MS,
                });
                // Still before the detail.
                await expect(
                    page.locator('[data-test-id="hero-pending-description"]')
                ).toBeVisible();

                // 5. Emptied again, the mark kept: as the done account it is.
                await sql(
                    app,
                    dataDir,
                    "UPDATE content SET backdrop_url = NULL WHERE type = 'series'"
                );
            } finally {
                await closeElectronApp(app);
            }

            // 6. Once per account, even after a restart: nothing asked again.
            app = await launchElectronApp(dataDir, fillOn);
            try {
                // No search in this launch: what the last one kept.
                // read once: a retry would let this launch find it by itself
                expect(
                    await shows(app.mainWindow, `${logos.gone}/logos/3.png`)
                ).toBe(true);
                // read once: the picture itself settles it, loaded or failed
                expect(
                    await shows(app.mainWindow, `${logos.gone}/none.png`)
                ).toBe(false);
                await openActiveAccount(app.mainWindow);
                const waitMs = Math.max(5_000, filledAfterMs * 3);
                await app.mainWindow.waitForTimeout(waitMs);
                expect(
                    await sql(
                        app,
                        dataDir,
                        "SELECT COUNT(*) AS n FROM content WHERE type = 'series' AND backdrop_url IS NOT NULL"
                    ),
                    `no series filled again within ${waitMs} ms (the first fill took ${filledAfterMs} ms)`
                ).toEqual([{ n: 0 }]);
            } finally {
                await closeElectronApp(app);
            }
        } finally {
            await portal.close();
            await logos.close();
        }
    });
});
