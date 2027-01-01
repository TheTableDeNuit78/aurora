import {
    STORAGE_BACKEND_URL,
    emptyServer,
    newServerPage,
    newServerPageWithoutLocks,
    seedBrowserPlaylist,
    seedLegacySharedUpload,
    verifyEditedSourceChannels,
    verifySharedStalkerIdentityEditing,
    verifyLegacyUploadedChannelIdentity,
} from './server-storage-pwa.helpers';
import { readFile } from 'node:fs/promises';
import { verifyConcurrentSourcePruning } from './source-pruning-pwa.helpers';
import { verifyConcurrentSourceDeletion } from './source-clearing-pwa.helpers';
import { verifySourceCleanupOwnership } from './source-cleanup-ownership.helpers';
import {
    verifyCachedSourcesDuringMaterialization,
    verifyConcurrentSourceProjection,
} from './source-projection-pwa.helpers';
import { verifyDelayedBrowserSourceRefresh } from './source-refresh-pwa.helpers';
import {
    verifyNewerDisconnect,
    verifyReplacedConnection,
} from './source-connection-pwa.helpers';
import { verifyCanonicalM3uEpgOptOut } from './m3u-epg-import-server.helpers';
import { expect, test } from './fixtures';
import {
    addM3uUrlPlaylist,
    enterAccount,
    openSources,
    openSourceEditor,
    updateSourceDialog,
    sourceNamed,
    sourceRowByTitle,
} from './sources-pwa.helpers';
import { openBarTab } from './workspace-bar.helpers';
import { m3uChannels } from './m3u-channels.helpers';

test.describe('server storage @self-hosted @persistence', () => {
    // These tests share one server database, and so would the other browser
    // projects: keep it to one browser.
    test.describe.configure({ mode: 'serial' });
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'One shared server database'
    );

    test.beforeEach(async ({ request }) => emptyServer(request));

    test('one device: its library opens while a URL is read, an EPG opt-out keeps the canonical ID, new headers replace the channels, a late refresh is discarded, a shared Stalker identity is kept', async ({
        browser,
        request,
    }) => {
        test.setTimeout(120_000);
        const page = await newServerPage(browser);
        try {
            await test.step('opens the app and cached sources while URL materialization is pending', async () => {
                await verifyCachedSourcesDuringMaterialization(page, request);
            });

            await test.step('keeps M3U EPG opt-out when a sibling supplies the canonical source ID', async () => {
                await emptyServer(request);
                await verifyCanonicalM3uEpgOptOut(page, request);
            });

            await test.step('replaces the editing client channels after changing shared M3U request headers', async () => {
                await verifyEditedSourceChannels(page, request);
            });

            await test.step('discards a delayed browser M3U refresh after another device changes the URL', async () => {
                await verifyDelayedBrowserSourceRefresh(page, request);
            });

            // Last: with an account, « Sources » is its poster, without the M3U rows.
            await test.step('retains shared Stalker identity after folding additional fields and saving a title', async () => {
                await verifySharedStalkerIdentityEditing(page, request);
            });
        } finally {
            await page.context().close();
        }
    });

    test('owns source cleanup across tabs without Web Locks, whatever ends the owner', async ({
        browser,
    }) => {
        await verifySourceCleanupOwnership(browser);
    });

    test('a playlist added on one device appears on another, and its changes in every tab', async ({
        browser,
        request,
    }) => {
        test.setTimeout(120_000);
        const first = await newServerPage(browser);
        const second = await newServerPage(browser);
        try {
            await test.step('a playlist added on one device appears on another', async () => {
                await openSources(first);
                await addM3uUrlPlaylist(first, 'Shared M3U');

                await openSources(second);
                await expect(
                    sourceRowByTitle(second, 'Shared M3U')
                ).toBeVisible();

                // Every source type ("Sources"; "M3U Playlists" keeps M3U only).
                await openBarTab(first, 'Sources');
                const editor = await openSourceEditor(first, 'Shared M3U');
                await updateSourceDialog(editor, {
                    title: 'Renamed shared M3U',
                });
                await editor
                    .locator('mat-dialog-actions')
                    .getByRole('button', { name: 'Save', exact: true })
                    .click();
                await expect(editor).toBeHidden();
                await expect(
                    sourceRowByTitle(second, 'Renamed shared M3U')
                ).toBeVisible({ timeout: 25000 });
            });

            await test.step('updates sibling tabs after another tab projects a rename or deletion', async () => {
                const id = 'sibling-tabs';
                const original = {
                    _id: id,
                    title: 'Shared in tabs',
                    count: 1,
                    playlist: {
                        header: { raw: '#EXTM3U' },
                        items: [
                            {
                                id: 'one',
                                name: 'Channel',
                                url: 'https://streams.example.test/live.ts',
                            },
                        ],
                    },
                };
                expect(
                    (
                        await request.put(
                            `${STORAGE_BACKEND_URL}/v1/playlists/${id}`,
                            {
                                data: original,
                            }
                        )
                    ).ok()
                ).toBe(true);
                await openSources(first);
                const sibling = await first.context().newPage();
                await openSources(sibling);
                await expect(
                    sourceRowByTitle(sibling, original.title)
                ).toBeVisible();
                expect(
                    (
                        await request.put(
                            `${STORAGE_BACKEND_URL}/v1/playlists/${id}`,
                            { data: { ...original, title: 'Renamed in tabs' } }
                        )
                    ).ok()
                ).toBe(true);
                await first.evaluate(() =>
                    window.dispatchEvent(new Event('focus'))
                );
                await expect(
                    sourceRowByTitle(first, 'Renamed in tabs')
                ).toBeVisible();
                await sibling.evaluate(() =>
                    window.dispatchEvent(new Event('focus'))
                );
                await expect(
                    sourceRowByTitle(sibling, 'Renamed in tabs')
                ).toBeVisible();
                expect(
                    (
                        await request.delete(
                            `${STORAGE_BACKEND_URL}/v1/playlists/${id}`
                        )
                    ).ok()
                ).toBe(true);
                await first.evaluate(() =>
                    window.dispatchEvent(new Event('focus'))
                );
                await expect(
                    sourceRowByTitle(first, 'Renamed in tabs')
                ).toHaveCount(0);
                await sibling.evaluate(() =>
                    window.dispatchEvent(new Event('focus'))
                );
                await expect(
                    sourceRowByTitle(sibling, 'Renamed in tabs')
                ).toHaveCount(0);
            });
        } finally {
            await first.context().close();
            await second.context().close();
        }
    });

    test('two tabs without Web Locks: an older inventory never undoes what a sibling added, edited or deleted', async ({
        browser,
        request,
    }) => {
        test.setTimeout(120_000);
        const first = await newServerPageWithoutLocks(browser);
        try {
            await test.step('retains a sibling tab source and its activity while an older inventory is materializing', async () => {
                await verifyConcurrentSourcePruning(first, request);
            });

            for (const change of ['edit', 'delete'] as const) {
                await test.step(`discards an older inventory download after a sibling ${change}`, async () => {
                    await verifyConcurrentSourceProjection(
                        first,
                        request,
                        change
                    );
                });
            }
        } finally {
            await first.context().close();
        }
    });

    test('two tabs without Web Locks: a deletion spares the sources added after it', async ({
        browser,
        request,
    }) => {
        test.setTimeout(120_000);
        const first = await newServerPageWithoutLocks(browser);
        try {
            for (const reuseId of [false, true]) {
                await test.step(`keeps sibling sources created after a server clear (reused ID: ${reuseId})`, async () => {
                    await verifyConcurrentSourceDeletion(
                        first,
                        request,
                        'all',
                        reuseId
                    );
                });
                await emptyServer(request);
            }
            await test.step('keeps a replacement source and its activity after a delayed single-source DELETE', async () => {
                await verifyConcurrentSourceDeletion(
                    first,
                    request,
                    'single',
                    true
                );
            });
        } finally {
            await first.context().close();
        }
    });

    test('a newer disconnect from another tab is kept; a connection replaced at the same URL requires its own token', async ({
        browser,
        request,
    }) => {
        test.setTimeout(120_000);
        const page = await newServerPage(browser);
        try {
            await test.step('keeps a newer disconnect from another tab when pending discovery recovers', async () => {
                await verifyNewerDisconnect(page);
            });

            await test.step('requires the new instance token after another tab replaces a connection at the same URL', async () => {
                await verifyReplacedConnection(page, request);
            });
        } finally {
            await page.context().close();
        }
    });

    test('provider credentials stay here after a failed edit reveals another server, or once the instance is replaced', async ({
        browser,
        request,
    }) => {
        test.setTimeout(120_000);
        const page = await newServerPage(browser);
        const id = 'mutation-identity';
        const title = 'Mutation guarded source';
        expect(
            (
                await request.put(`${STORAGE_BACKEND_URL}/v1/playlists/${id}`, {
                    data: {
                        _id: id,
                        title,
                        serverUrl: `http://localhost:${process.env['XTREAM_MOCK_PORT'] ?? '3211'}`,
                        username: 'user1',
                        password: 'pass1',
                    },
                })
            ).ok()
        ).toBe(true);
        try {
            const instance = await (
                await request.get(`${STORAGE_BACKEND_URL}/v1/instance`)
            ).json();
            let replaced = false;
            let failure: 'instance-changed' | 'network' | 'gateway' =
                'instance-changed';
            await page.route(`${STORAGE_BACKEND_URL}/v1/instance`, (route) =>
                replaced
                    ? route.fulfill({
                          json: {
                              ...instance,
                              instanceId: 'replacement-instance',
                          },
                      })
                    : route.continue()
            );
            await page.route(
                `${STORAGE_BACKEND_URL}/v1/sources/${id}`,
                (route) => {
                    if (route.request().method() !== 'PATCH')
                        return route.continue();
                    replaced = true;
                    if (failure === 'network') return route.abort('failed');
                    if (failure === 'gateway')
                        return route.fulfill({
                            status: 502,
                            contentType: 'text/html',
                            body: 'Gateway unavailable',
                        });
                    return route.fulfill({
                        status: 409,
                        json: { code: 'instance_changed' },
                    });
                }
            );
            // The source row's health check and the Comptes poster read
            // the account on arrival; under load their requests can leave
            // after this listener, to the instance verified on arrival.
            // As in the identity test above, observe new requests only
            // once the edit has reached the replaced server.
            const outgoing: string[] = [];
            page.on('request', (request) => {
                const url = new URL(request.url());
                if (
                    replaced &&
                    url.origin === STORAGE_BACKEND_URL &&
                    ['/xtream', '/provider-targets'].includes(url.pathname)
                )
                    outgoing.push(request.url());
            });
            for (const next of [
                'instance-changed',
                'network',
                'gateway',
            ] as const) {
                await test.step(`blocks provider credentials after a ${next} source edit failure`, async () => {
                    failure = next;
                    await openSources(page);
                    const dialog = await openSourceEditor(page, title);
                    await updateSourceDialog(dialog, {
                        title: 'Rejected rename',
                    });
                    await page.evaluate(
                        (apiUrl) =>
                            sessionStorage.setItem(
                                `iptvnator:server-token:${JSON.stringify([apiUrl, JSON.parse(localStorage.getItem('iptvnator:source-server')!).instanceId])}`,
                                'synthetic-saved-secret'
                            ),
                        STORAGE_BACKEND_URL
                    );
                    await dialog
                        .locator('mat-dialog-actions')
                        .getByRole('button', { name: 'Save', exact: true })
                        .click();
                    await expect(
                        page.locator('[data-test-id="source-sync-status"]')
                    ).toContainText(
                        failure === 'instance-changed'
                            ? 'The server identity changed'
                            : 'Server unavailable'
                    );
                    expect(replaced).toBe(true);
                    await dialog
                        .getByRole('button', { name: 'Close', exact: true })
                        .click();
                    await expect(dialog).toBeHidden();
                    // Opened as Hugo does since R3: its card on « Comptes ».
                    await enterAccount(page, title);
                    await expect(
                        page.locator('app-playlist-error-view')
                    ).toBeVisible();
                    expect(outgoing).toEqual([]);
                    // The right server answers again, for the round that follows.
                    replaced = false;
                    outgoing.length = 0;
                    await page.evaluate(() => sessionStorage.clear());
                });
            }
            // Last: its replacement answers until the page closes.
            await test.step('withholds saved server and provider credentials after the instance is replaced', async () => {
                const id = 'identity-guard';
                const title = 'Identity guarded source';
                expect(
                    (
                        await request.put(
                            `${STORAGE_BACKEND_URL}/v1/playlists/${id}`,
                            {
                                data: {
                                    _id: id,
                                    title,
                                    serverUrl: `http://localhost:${process.env['XTREAM_MOCK_PORT'] ?? '3211'}`,
                                    username: 'user1',
                                    password: 'pass1',
                                },
                            }
                        )
                    ).ok()
                ).toBe(true);
                await openSources(page);
                // S2-6: an account is named on its poster, no longer on a row.
                await expect(sourceNamed(page, title).first()).toBeVisible();
                await page.evaluate(
                    (apiUrl) =>
                        sessionStorage.setItem(
                            `iptvnator:server-token:${JSON.stringify([apiUrl, JSON.parse(localStorage.getItem('iptvnator:source-server')!).instanceId])}`,
                            'synthetic-saved-secret'
                        ),
                    STORAGE_BACKEND_URL
                );
                const probe = await (
                    await request.get(`${STORAGE_BACKEND_URL}/v1/instance`)
                ).json();
                await page.route(
                    `${STORAGE_BACKEND_URL}/v1/instance`,
                    (route) =>
                        route.fulfill({
                            json: {
                                ...probe,
                                instanceId: 'replacement-instance',
                            },
                        })
                );
                const outgoing: string[] = [];
                let identityRejected = false;
                page.on('request', (request) => {
                    if (
                        identityRejected &&
                        request.url().startsWith(`${STORAGE_BACKEND_URL}/`) &&
                        !request.url().endsWith('/v1/instance')
                    )
                        outgoing.push(request.url());
                    if (request.url().endsWith('/v1/instance'))
                        expect(
                            request.headers()['authorization']
                        ).toBeUndefined();
                });
                await page.bringToFront();
                const replaced = page.waitForResponse(
                    `${STORAGE_BACKEND_URL}/v1/instance`
                );
                await page.evaluate(() =>
                    window.dispatchEvent(new Event('focus'))
                );
                await replaced;
                const status = page.locator(
                    '[data-test-id="source-sync-status"]'
                );
                await expect(status).toContainText(
                    'The server identity changed'
                );
                // Background source-health calls may precede the identity response.
                // Observe new requests only after the rejection has been applied.
                identityRejected = true;
                // Opened as Hugo does since R3: its card on « Comptes ».
                await enterAccount(page, title);
                await expect(
                    page.locator('app-playlist-error-view')
                ).toBeVisible();
                expect(outgoing).toEqual([]);
                // A fresh boot with the cached library must verify identity before
                // an active portal can send anything to the replacement either.
                await page.reload();
                await expect(status).toContainText(
                    'The server identity changed'
                );
                await expect(
                    page.locator('app-playlist-error-view')
                ).toBeVisible();
                expect(outgoing).toEqual([]);
            });
        } finally {
            await page.context().close();
        }
    });

    test('provider credentials stay here after a proxy outage reveals a replacement server', async ({
        browser,
        request,
    }) => {
        test.setTimeout(120_000);
        const page = await newServerPage(browser);
        try {
            for (const [transport, other] of [
                ['provider-targets', 'stalker'],
                ['stalker', 'provider-targets'],
            ]) {
                await test.step(`blocks provider credentials after a ${transport} proxy outage reveals a replacement server`, async () => {
                    const title = `Outage guarded ${transport}`;
                    const id = `outage-${transport}`;
                    expect(
                        (
                            await request.put(
                                `${STORAGE_BACKEND_URL}/v1/playlists/${id}`,
                                {
                                    data: {
                                        _id: id,
                                        title,
                                        portalUrl: `http://localhost:${process.env['MOCK_PORT'] ?? '3210'}/portal.php`,
                                        macAddress: '00:1A:79:5F:00:02',
                                    },
                                }
                            )
                        ).ok()
                    ).toBe(true);
                    await openSources(page);
                    // The former round's account is gone: its health check would open the outage.
                    await expect(
                        sourceNamed(page, title).first()
                    ).toBeVisible();
                    await expect(
                        sourceNamed(page, `Outage guarded ${other}`)
                    ).toHaveCount(0);
                    const instance = await (
                        await request.get(`${STORAGE_BACKEND_URL}/v1/instance`)
                    ).json();
                    await page.evaluate(
                        ({ apiUrl, instanceId }) =>
                            sessionStorage.setItem(
                                `iptvnator:server-token:${JSON.stringify([apiUrl, instanceId])}`,
                                'synthetic-nas-secret'
                            ),
                        {
                            apiUrl: STORAGE_BACKEND_URL,
                            instanceId: instance.instanceId,
                        }
                    );
                    let outage = false;
                    const laterProxyCalls: string[] = [];
                    const probeTokens: Array<string | undefined> = [];
                    await page.route(
                        `${STORAGE_BACKEND_URL}/v1/instance`,
                        (route) => {
                            probeTokens.push(
                                route.request().headers()['authorization']
                            );
                            return route.fulfill({
                                json: {
                                    ...instance,
                                    instanceId: outage
                                        ? 'replacement'
                                        : instance.instanceId,
                                },
                            });
                        }
                    );
                    await page.route(
                        `${STORAGE_BACKEND_URL}/${transport}*`,
                        (route) => {
                            outage = true;
                            return route.fulfill({
                                status: 502,
                                contentType: 'text/html',
                                body: 'Gateway unavailable',
                            });
                        }
                    );
                    page.on('request', (request) => {
                        const url = new URL(request.url());
                        if (
                            outage &&
                            url.origin === STORAGE_BACKEND_URL &&
                            ['/provider-targets', '/stalker'].includes(
                                url.pathname
                            )
                        )
                            laterProxyCalls.push(request.url());
                    });
                    // Opened as Hugo does since R3: its card on « Comptes ».
                    await enterAccount(page, title);
                    await expect.poll(() => outage).toBe(true);
                    // The column says it, and the page has nothing to show.
                    await expect(
                        page.locator('app-workspace-context-error-view')
                    ).toBeVisible();
                    await expect(
                        page.locator('app-catalog-empty-list')
                    ).toBeVisible();
                    // Re-check an edited connection without reloading the app or
                    // discarding the failed request's in-memory verification state.
                    // "Sources" lists every type: the first link to the page,
                    // "M3U Playlists", keeps M3U only and hid this portal.
                    await openBarTab(page, 'Sources');
                    const dialog = await openSourceEditor(page, title);
                    await updateSourceDialog(dialog, {
                        macAddress: '00:1A:79:5F:00:03',
                    });
                    await dialog
                        .locator('mat-dialog-actions')
                        .getByRole('button', { name: 'Save', exact: true })
                        .click();
                    await expect
                        .poll(() => probeTokens.length)
                        .toBeGreaterThan(0);
                    expect(
                        probeTokens.every((token) => token === undefined)
                    ).toBe(true);
                    expect(laterProxyCalls).toEqual([]);
                    // The right server answers again, for the round that follows.
                    await page.unroute(`${STORAGE_BACKEND_URL}/v1/instance`);
                    await page.unroute(`${STORAGE_BACKEND_URL}/${transport}*`);
                    await page.evaluate(() => sessionStorage.clear());
                    await emptyServer(request);
                });
            }
        } finally {
            await page.context().close();
        }
    });

    test('an established browser keeps its old cache, activity and parked restore, adopts them once, and tells the channels of a shared upload apart', async ({
        browser,
        request,
    }) => {
        test.setTimeout(120_000);
        const page = await newServerPage(browser);
        const m3uId = 'legacy-m3u';
        const stalkerId = 'legacy-stalker';
        const stream = 'https://streams.example.test/legacy.ts';
        const m3u = {
            _id: m3uId,
            title: 'Legacy M3U',
            hiddenGroupTitles: ['Hidden legacy group'],
            manualEpgUrls: ['https://epg.example.test/manual.xml'],
            disabledEpgUrls: ['https://epg.example.test/disabled.xml'],
            detectedEpgUrls: [
                'https://epg.example.test/detected.xml',
                'https://epg.example.test/disabled.xml',
            ],
            epgUrls: [
                'https://epg.example.test/detected.xml',
                'https://epg.example.test/manual.xml',
            ],
            count: 1,
            favorites: [stream],
            recentlyViewed: [
                {
                    source: 'm3u',
                    id: 'channel',
                    url: stream,
                    title: 'Legacy channel',
                    category_id: 'live',
                    added_at: '2026-10-26',
                },
            ],
            playlist: {
                header: { raw: '#EXTM3U' },
                items: [{ id: 'channel', name: 'Legacy channel', url: stream }],
            },
        };
        const stalker = {
            _id: stalkerId,
            title: 'Legacy Stalker',
            portalUrl: 'https://portal.example.test/portal.php',
            macAddress: '02:00:00:00:00:01',
            favorites: [
                {
                    id: 'movie',
                    name: 'Legacy movie',
                    category_id: 'vod',
                    cmd: 'legacy-command',
                },
            ],
            recentlyViewed: [
                {
                    id: 'movie',
                    name: 'Legacy watched',
                    category_id: 'vod',
                    cmd: 'legacy-command',
                },
            ],
            stalkerToken: 'never-copy-this-session',
        };
        for (const row of [m3u, stalker])
            expect(
                (
                    await request.put(
                        `${STORAGE_BACKEND_URL}/v1/playlists/${row._id}`,
                        { data: row }
                    )
                ).ok()
            ).toBe(true);
        const cachedId = 'legacy-cache-source';
        const seeded = await request.put(
            `${STORAGE_BACKEND_URL}/v1/playlists/${cachedId}`,
            {
                data: {
                    _id: cachedId,
                    title: 'Legacy cache source',
                    serverUrl: 'https://unreachable.example.test',
                    username: 'legacy',
                    password: 'synthetic',
                },
            }
        );
        expect(seeded.ok()).toBe(true);
        const parkedId = 'legacy-parked-restore';
        expect(
            (
                await request.put(
                    `${STORAGE_BACKEND_URL}/v1/playlists/${parkedId}`,
                    {
                        data: {
                            _id: parkedId,
                            title: 'Parked restore',
                            serverUrl: 'https://unreachable.example.test',
                            username: 'legacy',
                            password: 'synthetic',
                        },
                    }
                )
            ).ok()
        ).toBe(true);
        await seedLegacySharedUpload(request);
        const instance = await (
            await request.get(`${STORAGE_BACKEND_URL}/v1/instance`)
        ).json();
        // The old cache alone marks the browser as established; its other mark,
        // `cache-owner`, is proven by legacy-playlist-activity.spec.ts.
        await page.addInitScript(
            ({ instanceId, cachedId, parkedId }) => {
                localStorage.setItem(
                    `iptvnator-server:cache:${instanceId}:xtream-favorites`,
                    JSON.stringify({ [cachedId]: ['movie:987654'] })
                );
                localStorage.setItem(
                    `iptvnator-server:cache:${instanceId}:xtream-collection-items`,
                    JSON.stringify({
                        [cachedId]: {
                            'movie:987654': {
                                id: 987654,
                                xtream_id: 987654,
                                type: 'movie',
                                title: 'Preserved legacy favorite',
                                tmdb_id: 100,
                                release_year: 2000,
                            },
                        },
                    })
                );
                localStorage.setItem(
                    `xtream-restore-${parkedId}`,
                    JSON.stringify({
                        hiddenCategories: [],
                        favorites: [
                            {
                                xtreamId: 987656,
                                contentType: 'movie',
                                snapshot: { title: 'Parked favorite' },
                            },
                        ],
                        recentlyViewed: [],
                        playbackPositions: [],
                    })
                );
            },
            { instanceId: instance.instanceId, cachedId, parkedId }
        );
        const legacyReads: string[] = [];
        page.on('request', (outgoing) => {
            if (
                new URL(outgoing.url()).pathname === '/v1/playlists' &&
                outgoing.method() === 'GET'
            )
                legacyReads.push(outgoing.url());
        });
        const activityRequests: string[] = [];
        page.on('request', (outgoing) => {
            if (outgoing.url().includes('/v1/user-state'))
                activityRequests.push(outgoing.method());
        });
        async function exportActivity() {
            await page.goto('/workspace/settings/backup');
            const downloading = page.waitForEvent('download');
            await page
                .getByRole('button', { name: 'Export', exact: true })
                .click();
            const path = await (await downloading).path();
            if (!path) throw new Error('Missing local backup');
            return JSON.parse(await readFile(path, 'utf8'));
        }
        type Backup = Awaited<ReturnType<typeof exportActivity>>;
        const exportedEntry = (backup: Backup, id: string) =>
            backup.playlists.find(
                (row: { exportedId: string }) => row.exportedId === id
            );
        async function expectParkedRestore(backup: Backup) {
            expect(exportedEntry(backup, parkedId).userState.favorites).toEqual(
                [
                    expect.objectContaining({
                        xtreamId: 987656,
                        contentType: 'movie',
                        snapshot: { title: 'Parked favorite' },
                    }),
                ]
            );
            await expect
                .poll(() =>
                    page.evaluate(
                        ({ instanceId, id }) =>
                            localStorage.getItem(
                                `iptvnator-server:${instanceId}:xtream-restore-${id}`
                            ),
                        { instanceId: instance.instanceId, id: parkedId }
                    )
                )
                .not.toBeNull();
        }
        try {
            await test.step('the old cache is visible, without asking the server for activity', async () => {
                await page.goto('/workspace/global-favorites');
                await expect(
                    page.getByRole('button', {
                        name: 'Preserved legacy favorite',
                        exact: true,
                    })
                ).toBeVisible();
            });

            const first = await exportActivity();
            await test.step('the old cache is exported as local activity', async () => {
                expect(
                    exportedEntry(first, cachedId).userState.favorites[0]
                ).toMatchObject({
                    xtreamId: 987654,
                    contentType: 'movie',
                    snapshot: { title: 'Preserved legacy favorite' },
                });
                expect(activityRequests).toEqual([]);
            });

            await test.step('M3U and Stalker activity is adopted', async () => {
                const m3uEntry = first.playlists.find(
                    (row: { exportedId: string }) => row.exportedId === m3uId
                );
                const stalkerEntry = first.playlists.find(
                    (row: { exportedId: string }) =>
                        row.exportedId === stalkerId
                );
                const migrated = await page.evaluate(
                    ({ instanceId, id }) =>
                        new Promise<Record<string, unknown>>(
                            (resolve, reject) => {
                                const opening = indexedDB.open(
                                    `iptvnator-server:${instanceId}`
                                );
                                opening.onerror = () => reject(opening.error);
                                opening.onsuccess = () => {
                                    const db = opening.result;
                                    const reading = db
                                        .transaction('playlists', 'readonly')
                                        .objectStore('playlists')
                                        .get(id);
                                    reading.onerror = () => {
                                        db.close();
                                        reject(reading.error);
                                    };
                                    reading.onsuccess = () => {
                                        db.close();
                                        resolve(reading.result);
                                    };
                                };
                            }
                        ),
                    { instanceId: instance.instanceId, id: m3uId }
                );
                expect(migrated).toMatchObject({
                    hiddenGroupTitles: m3u.hiddenGroupTitles,
                    manualEpgUrls: m3u.manualEpgUrls,
                    disabledEpgUrls: m3u.disabledEpgUrls,
                    detectedEpgUrls: m3u.detectedEpgUrls,
                    epgUrls: m3u.epgUrls,
                });
                expect(m3uEntry.userState).toMatchObject({
                    hiddenGroupTitles: m3u.hiddenGroupTitles,
                    favorites: [stream],
                    recentlyViewed: [expect.objectContaining({ url: stream })],
                });
                expect(stalkerEntry.userState).toMatchObject({
                    favorites: [
                        expect.objectContaining({ name: 'Legacy movie' }),
                    ],
                    recentlyViewed: [
                        expect.objectContaining({ name: 'Legacy watched' }),
                    ],
                });
                expect(JSON.stringify(first)).not.toContain(
                    'never-copy-this-session'
                );
            });

            await test.step('the parked restore is exported as it is', async () => {
                await expectParkedRestore(first);
            });

            await test.step('nothing is adopted twice, and the parked restore outlives a reload', async () => {
                expect(
                    (
                        await request.put(
                            `${STORAGE_BACKEND_URL}/v1/playlists/${m3uId}`,
                            {
                                data: {
                                    ...m3u,
                                    favorites: [],
                                    recentlyViewed: [],
                                },
                            }
                        )
                    ).ok()
                ).toBe(true);
                const second = await exportActivity();
                expect(
                    second.playlists.find(
                        (row: { exportedId: string }) =>
                            row.exportedId === m3uId
                    ).userState.favorites
                ).toEqual([stream]);
                expect(legacyReads).toHaveLength(1);
                await expectParkedRestore(second);
            });

            await test.step('assigns distinct channel IDs to a shared upload', async () => {
                await verifyLegacyUploadedChannelIdentity(
                    page,
                    instance.instanceId
                );
            });
        } finally {
            await page.context().close();
        }
    });

    test('imports legacy top-level browser sources explicitly without replacing the original profile', async ({
        browser,
        request,
    }) => {
        const page = await newServerPage(browser);
        await page.addInitScript(() =>
            Object.defineProperty(crypto, 'randomUUID', {
                configurable: true,
                value: undefined,
            })
        );
        await seedBrowserPlaylist(page, 'browser-only', 'Browser only');

        await page.goto('/workspace/sources');
        await expect(page.locator('mat-dialog-container')).toHaveCount(0);
        await expect(sourceRowByTitle(page, 'Browser only')).toHaveCount(0);
        await page.goto('/workspace/settings/server');
        await page.locator('[data-test-id="source-server-import"]').click();
        await expect(page.locator('app-settings-server-section li')).toHaveText(
            ['Browser only']
        );
        await page
            .locator('[data-test-id="source-server-import-confirm"]')
            .click();
        await expect(
            page.locator('[data-test-id="source-server-import-confirm"]')
        ).toBeHidden();
        const response = await request.get(
            `${STORAGE_BACKEND_URL}/v1/playlists?view=meta`
        );
        const metas = await response.json();
        expect(metas).toEqual([
            expect.objectContaining({ title: 'Browser only' }),
        ]);
        expect(metas[0]._id).not.toBe('browser-only');
        const source = await request.get(
            `${STORAGE_BACKEND_URL}/v1/sources/${metas[0]._id}`
        );
        expect(await source.json()).toMatchObject({
            kind: 'm3u-text',
            rawM3u: '#EXTM3U\n#EXTINF:-1,Channel\nhttps://example.invalid/c1.m3u8',
        });
        await openSources(page);
        await expect(sourceRowByTitle(page, 'Browser only')).toBeVisible();
        // The row's name starts with its title, then says what the row
        // writes (its type, its channels, the day it was added).
        await sourceRowByTitle(page, 'Browser only')
            .getByRole('button', { name: /^Browser only,/u })
            .click();
        await expect(m3uChannels(page).first()).toContainText('Channel');
        await page.context().close();
    });

    test('durable Xtream backup snapshots stay local across shared source restore and explicit removal, with or without activity on the server', async ({
        browser,
        request,
    }) => {
        test.setTimeout(120_000);
        const first = await newServerPage(browser);
        const second = await newServerPage(browser);
        const activityRequests: string[] = [];
        first.on('request', (request) => {
            if (new URL(request.url()).pathname.includes('/v1/user-state'))
                activityRequests.push(request.method());
        });
        const offline = (url: URL) => url.pathname === '/xtream';
        try {
            for (const existingServerActivity of [false, true]) {
                await test.step(`existingServerActivity=${existingServerActivity}`, async () => {
                    // Its own ID and name: this browser still knows the former round’s.
                    const playlistId = `durable-server-favorite-${existingServerActivity}`;
                    const title = existingServerActivity
                        ? 'Server favorites'
                        : 'Offline favorites';
                    const manifest = {
                        kind: 'iptvnator-playlist-backup',
                        version: 1,
                        exportedAt: new Date().toISOString(),
                        includeSecrets: true,
                        playlists: [
                            {
                                portalType: 'xtream',
                                exportedId: playlistId,
                                title,
                                autoRefresh: false,
                                connection: {
                                    serverUrl: existingServerActivity
                                        ? `http://localhost:${process.env['XTREAM_MOCK_PORT'] ?? '3211'}`
                                        : 'https://offline.example.invalid',
                                    username: existingServerActivity
                                        ? 'user1'
                                        : 'synthetic',
                                    password: existingServerActivity
                                        ? 'pass1'
                                        : 'synthetic',
                                },
                                userState: {
                                    hiddenCategories: [],
                                    favorites: [
                                        {
                                            xtreamId: 987655,
                                            contentType: 'movie',
                                            addedAt: '2020-01-01',
                                            position: 4,
                                            snapshot: {
                                                title: 'Saved server original',
                                                tmdbId: 100,
                                                releaseYear: 2000,
                                            },
                                        },
                                    ],
                                    recentlyViewed: [],
                                    playbackPositions: [],
                                    collectionItems: [
                                        {
                                            id: 987655,
                                            xtream_id: 987655,
                                            type: 'movie',
                                            title: 'Wrong cache replacement',
                                            tmdb_id: 200,
                                            release_year: 2026,
                                        },
                                    ],
                                },
                            },
                        ],
                    };
                    if (existingServerActivity) {
                        const source = await request.put(
                            `${STORAGE_BACKEND_URL}/v1/playlists/${playlistId}`,
                            {
                                data: {
                                    _id: playlistId,
                                    title,
                                    ...manifest.playlists[0].connection,
                                },
                            }
                        );
                        expect(source.ok()).toBe(true);
                        const seeded = await request.put(
                            `${STORAGE_BACKEND_URL}/v1/user-state/xtream-favorites/${playlistId}`,
                            {
                                data: { value: ['live:99'] },
                                headers: { 'If-None-Match': '*' },
                            }
                        );
                        expect(seeded.ok()).toBe(true);
                    }
                    if (!existingServerActivity)
                        for (const device of [first, second])
                            await device.route(offline, (route) =>
                                route.abort()
                            );
                    await first.goto('/workspace/settings/backup');
                    const chooser = first.waitForEvent('filechooser');
                    await first
                        .getByRole('button', { name: 'Import', exact: true })
                        .click();
                    await (
                        await chooser
                    ).setFiles({
                        name: 'server-favorites.json',
                        mimeType: 'application/json',
                        buffer: Buffer.from(JSON.stringify(manifest)),
                    });
                    await expect(
                        first.getByText(
                            new RegExp('Backup import finished: .*0 failed')
                        )
                    ).toBeVisible();
                    const entries = (
                        await (
                            await request.get(
                                `${STORAGE_BACKEND_URL}/v1/user-state`
                            )
                        ).json()
                    ).entries;
                    expect(entries['xtream-favorites']).toEqual(
                        existingServerActivity
                            ? { [playlistId]: ['live:99'] }
                            : {}
                    );
                    expect(entries['xtream-collection-items']).toEqual({});
                    await second.goto('/workspace/global-favorites');
                    await expect(
                        second.getByRole('button', {
                            name: 'Saved server original',
                            exact: true,
                        })
                    ).toHaveCount(0);
                    // The source is shared, while the importing device owns its backup activity.
                    await openSources(second);
                    await expect(
                        sourceNamed(second, title).first()
                    ).toBeVisible();
                    const downloading = first.waitForEvent('download');
                    await first
                        .getByRole('button', { name: 'Export', exact: true })
                        .click();
                    const path = await (await downloading).path();
                    if (!path) throw new Error('Missing local backup');
                    const exported = JSON.parse(await readFile(path, 'utf8'));
                    expect(
                        exported.playlists.find(
                            (row: { title: string }) => row.title === title
                        ).userState.favorites[0]
                    ).toMatchObject(
                        manifest.playlists[0].userState.favorites[0]
                    );
                    await first.goto('/workspace/global-favorites');
                    await expect(
                        first.getByRole('button', {
                            name: 'Saved server original',
                            exact: true,
                        })
                    ).toBeVisible();
                    await first
                        .getByRole('button', {
                            name: 'Remove from favorites',
                            exact: true,
                        })
                        .click();
                    await first.reload();
                    await expect(
                        first.getByRole('button', {
                            name: 'Saved server original',
                            exact: true,
                        })
                    ).toHaveCount(0);
                    const retained = (
                        await (
                            await request.get(
                                `${STORAGE_BACKEND_URL}/v1/user-state`
                            )
                        ).json()
                    ).entries;
                    expect(retained).toEqual(entries);
                    expect(activityRequests).toEqual([]);
                    for (const device of [first, second])
                        await device.unroute(offline);
                    await emptyServer(request);
                });
            }
        } finally {
            await first.context().close();
            await second.context().close();
        }
    });
});
