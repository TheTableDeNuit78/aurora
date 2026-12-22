import { createServer, IncomingMessage, Server, ServerResponse } from 'http';
import { mkdirSync, readFileSync } from 'fs';
import { basename, join } from 'path';
import type { CDPSession } from '@playwright/test';
import {
    channelItemByTitle,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    LaunchedElectronApp,
    openAddPlaylistDialog,
    openPlaylistRecent,
    openPlaylistFavorites,
    openGlobalRecent,
    openGlobalFavorites,
    switchUnifiedCollectionScope,
    test,
    waitForM3uCatalog,
    workspaceRoot,
} from './electron-test-fixtures';
import { startAndConfirmPlayback } from './playable-stream-fixture';
import { SYSTEM_CLIPBOARD_LOCK, useSystemClipboard } from './e2e-locks';
import { takeRendererHeapSnapshot } from './performance/m3u-import-renderer-artifacts';

/**
 * DASH + ClearKey playback in the real Electron runtime — the only automated
 * proof that ClearKey EME works in the packaged `file://` renderer (secure
 * context). Uses the shared offline fixtures from apps/web-e2e/src/fixtures.
 */

// The diagnostics are read back from the machine's clipboard (e2e-locks.ts).
test.describe.configure({ lock: SYSTEM_CLIPBOARD_LOCK });

const DASH_FIXTURE_DIR = join(workspaceRoot, 'apps/web-e2e/src/fixtures/dash');
const PLAYBACK_FIXTURE_DIR = join(
    workspaceRoot,
    'apps/web-e2e/src/fixtures/playback'
);

type PlaybackFixture = {
    readonly contentType: string;
    readonly path: string;
};

const FIXTURE_FILES: ReadonlyMap<string, PlaybackFixture> = new Map([
    [
        'clearkey.mpd',
        {
            contentType: 'application/dash+xml',
            path: join(DASH_FIXTURE_DIR, 'clearkey.mpd'),
        },
    ],
    [
        'clearkey-video.mp4',
        {
            contentType: 'video/mp4',
            path: join(DASH_FIXTURE_DIR, 'clearkey-video.mp4'),
        },
    ],
    [
        'clearkey-audio.mp4',
        {
            contentType: 'video/mp4',
            path: join(DASH_FIXTURE_DIR, 'clearkey-audio.mp4'),
        },
    ],
    [
        'unsupported.mkv',
        {
            contentType: 'video/matroska',
            path: join(PLAYBACK_FIXTURE_DIR, 'unsupported.mkv'),
        },
    ],
]);

const CLEARKEY_KID = '00112233445566778899aabbccddeeff';
const CLEARKEY_KEY = 'ffeeddccbbaa99887766554433221100';

type DashFixtureServer = {
    close: () => Promise<void>;
    /** Resolves when the next `?slow=1` manifest request reaches the server. */
    nextSlowManifest: () => Promise<void>;
    origin: string;
};

/** How long a `?slow=1` manifest is held back: long enough for a zap to land
 * while Shaka's load() still waits for it, short enough to never hang. */
const SLOW_MANIFEST_MS = 4_000;

/** Serves the explicit offline fixture allowlist with HTTP Range support
 * (Shaka fetches init segments and the sidx via byte ranges). A manifest
 * asked with `?slow=1` is answered after {@link SLOW_MANIFEST_MS}. */
async function startDashFixtureServer(): Promise<DashFixtureServer> {
    const slowWaiters: (() => void)[] = [];
    const server: Server = createServer((request, response) => {
        const [pathname, query = ''] = (request.url ?? '').split('?');
        const fileName = basename(pathname);
        const fixture = FIXTURE_FILES.get(fileName);
        if (!fixture) {
            response.writeHead(404);
            response.end('not found');
            return;
        }
        if (
            fileName === 'clearkey.mpd' &&
            new URLSearchParams(query).get('slow') === '1'
        ) {
            slowWaiters.shift()?.();
            const timer = setTimeout(() => {
                if (!response.destroyed) {
                    serveFixture(request, response, fixture);
                }
            }, SLOW_MANIFEST_MS);
            response.once('close', () => clearTimeout(timer));
            return;
        }
        serveFixture(request, response, fixture);
    });

    await new Promise<void>((resolvePromise, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            server.off('error', reject);
            resolvePromise();
        });
    });
    const address = server.address();
    if (!address || typeof address === 'string') {
        throw new Error('Failed to resolve dash fixture server address.');
    }

    return {
        origin: `http://127.0.0.1:${address.port}`,
        nextSlowManifest: () =>
            new Promise<void>((resolvePromise) =>
                slowWaiters.push(resolvePromise)
            ),
        close: () =>
            new Promise<void>((resolvePromise, reject) => {
                // A held-back manifest must not keep the server open.
                server.closeAllConnections();
                server.close((error) =>
                    error ? reject(error) : resolvePromise()
                );
            }),
    };
}

function serveFixture(
    request: IncomingMessage,
    response: ServerResponse,
    fixture: PlaybackFixture
): void {
    let body: Buffer;
    try {
        body = readFileSync(fixture.path);
    } catch {
        response.writeHead(404);
        response.end('not found');
        return;
    }

    const range = /bytes=(\d+)-(\d+)?/.exec(request.headers.range ?? '');
    if (!range) {
        response.writeHead(200, {
            'Content-Type': fixture.contentType,
            'Accept-Ranges': 'bytes',
            'Access-Control-Allow-Origin': '*',
            'Content-Length': body.length,
        });
        response.end(body);
        return;
    }

    const start = Number(range[1]);
    const end = range[2] ? Number(range[2]) : body.length - 1;
    const chunk = body.subarray(start, end + 1);
    response.writeHead(206, {
        'Content-Type': fixture.contentType,
        'Accept-Ranges': 'bytes',
        'Access-Control-Allow-Origin': '*',
        'Content-Range': `bytes ${start}-${end}/${body.length}`,
        'Content-Length': chunk.length,
    });
    response.end(chunk);
}

function buildClearKeyLicense(): string {
    // Regression for #1466: ordinary Base64 includes + and / in this key.
    return JSON.stringify({
        keys: [
            {
                kty: 'oct',
                kid: Buffer.from(CLEARKEY_KID, 'hex').toString('base64'),
                k: Buffer.from(CLEARKEY_KEY, 'hex').toString('base64'),
            },
        ],
        type: 'temporary',
    });
}

function buildDashPlaylist(origin: string): string {
    const license = buildClearKeyLicense();
    return [
        '#EXTM3U',
        '#EXTINF:-1 tvg-id="ck-dash" group-title="DASH",ClearKey DASH',
        '#KODIPROP:inputstream.adaptive.license_type=clearkey',
        `#KODIPROP:inputstream.adaptive.license_key=${license}`,
        `${origin}/clearkey.mpd`,
        '#EXTINF:-1 tvg-id="wv-dash" group-title="DASH",Widevine DASH',
        '#KODIPROP:inputstream.adaptive.license_type=com.widevine.alpha',
        '#KODIPROP:inputstream.adaptive.license_key=https://license.example.com/wv',
        `${origin}/clearkey.mpd?widevine=1`,
        '#EXTINF:-1 tvg-id="unsupported-mkv" group-title="DASH",Unsupported MKV',
        `${origin}/unsupported.mkv`,
    ].join('\n');
}

async function importDashPlaylistFromText(
    app: LaunchedElectronApp,
    playlist: string
): Promise<void> {
    await openAddPlaylistDialog(app.mainWindow);
    const dialog = app.mainWindow.locator('mat-dialog-container').last();
    await dialog.getByRole('radio', { name: /Raw m3u text/i }).click();
    await dialog.locator('textarea').fill(playlist);
    await dialog
        .getByRole('button', { name: 'Add playlist', exact: true })
        .click();
    await dialog.waitFor({ state: 'detached' });
    await waitForM3uCatalog(app.mainWindow);
}

/** Two DASH channels: one whose manifest is held back (a zap lands while
 * Shaka's load() still waits for it), one that plays at once. */
function buildZappingPlaylist(origin: string): string {
    const license = buildClearKeyLicense();
    return [
        '#EXTM3U',
        '#EXTINF:-1 tvg-id="ck-dash" group-title="DASH",ClearKey DASH',
        '#KODIPROP:inputstream.adaptive.license_type=clearkey',
        `#KODIPROP:inputstream.adaptive.license_key=${license}`,
        `${origin}/clearkey.mpd`,
        '#EXTINF:-1 tvg-id="ck-dash-slow" group-title="DASH",ClearKey DASH slow',
        '#KODIPROP:inputstream.adaptive.license_type=clearkey',
        `#KODIPROP:inputstream.adaptive.license_key=${license}`,
        `${origin}/clearkey.mpd?slow=1`,
    ].join('\n');
}

/** Media objects that a destroyed player must release. `MediaSource` covers
 * `ManagedMediaSource` (same prototype chain). */
const RELEASED_MEDIA_PROTOTYPES = [
    'MediaSource',
    'SourceBuffer',
    'MediaKeySession',
] as const;

type ReleasedMediaCounts = Record<
    (typeof RELEASED_MEDIA_PROTOTYPES)[number],
    number
>;

/** Live instances in the renderer heap after two full garbage collections
 * (`Runtime.queryObjects` walks the heap; it would also list garbage that
 * was not collected yet). */
async function countLiveMediaObjects(
    session: CDPSession
): Promise<ReleasedMediaCounts> {
    await session.send('HeapProfiler.enable');
    await session.send('HeapProfiler.collectGarbage');
    await session.send('HeapProfiler.collectGarbage');
    const counts = {} as ReleasedMediaCounts;
    for (const name of RELEASED_MEDIA_PROTOTYPES) {
        const { result: prototype } = await session.send('Runtime.evaluate', {
            expression: `${name}.prototype`,
        });
        if (!prototype.objectId) {
            throw new Error(`renderer-has-no-${name}`);
        }
        const { objects } = await session.send('Runtime.queryObjects', {
            prototypeObjectId: prototype.objectId,
        });
        const { result } = await session.send('Runtime.callFunctionOn', {
            objectId: objects.objectId,
            functionDeclaration: 'function () { return this.length; }',
            returnByValue: true,
        });
        await session.send('Runtime.releaseObject', {
            objectId: prototype.objectId,
        });
        if (objects.objectId) {
            await session.send('Runtime.releaseObject', {
                objectId: objects.objectId,
            });
        }
        counts[name] = Number(result.value);
    }
    return counts;
}

/** With AURORA_MEMLAB_DIR set, keeps a renderer heap snapshot for
 * `memlab find-leaks --baseline --target --final` (each leak is then judged
 * on its retainer chain, never on the count alone). */
async function keepHeapSnapshotForMemlab(
    session: CDPSession,
    name: 'baseline' | 'target' | 'final'
): Promise<void> {
    const dir = process.env['AURORA_MEMLAB_DIR'];
    if (!dir) {
        return;
    }
    mkdirSync(dir, { recursive: true });
    await takeRendererHeapSnapshot(session, join(dir, `${name}.heapsnapshot`));
}

for (const configuredPlayer of ['html5']) {
    test(`@electron @dash ClearKey reopens from recent and favorites collections with ${configuredPlayer}`, async ({
        dataDir,
    }) => {
        const fixtureServer = await startDashFixtureServer();
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await importDashPlaylistFromText(
                app,
                buildDashPlaylist(fixtureServer.origin)
            );
            const channel = channelItemByTitle(page, 'ClearKey DASH').first();
            // Recent history records the channel once it has really played.
            await startAndConfirmPlayback(page, () => channel.click());
            await channel.locator('.favorite-button').click();
            // The registry's star (C99 A: no icon font, so no ligature text).
            await expect(
                channel.locator('.favorite-button mat-icon')
            ).toHaveAttribute('data-mat-icon-name', 'star');

            for (const openCollection of [
                openPlaylistRecent,
                openPlaylistFavorites,
                openGlobalRecent,
                openGlobalFavorites,
            ]) {
                await openCollection(page);
                if (
                    openCollection === openGlobalRecent ||
                    openCollection === openGlobalFavorites
                ) {
                    await switchUnifiedCollectionScope(page, 'All playlists');
                }
                const collection = page.locator('app-unified-live-tab');
                await channelItemByTitle(page, 'ClearKey DASH').first().click();
                const video = collection
                    .locator('app-web-player-view video')
                    .first();
                await expect(video).toBeVisible();
                await expect
                    .poll(
                        () =>
                            video.evaluate(
                                (element: HTMLVideoElement) =>
                                    element.currentTime
                            ),
                        { timeout: 20_000 }
                    )
                    .toBeGreaterThan(0.5);
                await expect(
                    page.getByTestId('playback-diagnostic-banner')
                ).toBeHidden();
            }
        } finally {
            await closeElectronApp(app);
            await fixtureServer.close();
        }
    });
}

test('@electron @dash ClearKey DASH shows no MPV or VLC card, transferable or not', async ({
    dataDir,
}) => {
    const fixtureServer = await startDashFixtureServer();
    const app = await launchElectronApp(dataDir);

    try {
        const unsupportedFixtureResponse = await app.mainWindow.evaluate(
            async (url) => {
                const response = await fetch(url);
                const body = await response.text();
                return {
                    body,
                    bodyBytes: new TextEncoder().encode(body).byteLength,
                    contentLength: response.headers.get('content-length'),
                    contentType: response.headers.get('content-type'),
                    rendererProtocol: window.location.protocol,
                    status: response.status,
                };
            },
            `${fixtureServer.origin}/unsupported.mkv`
        );
        expect(unsupportedFixtureResponse).toEqual({
            body: 'This fixture intentionally declares Matroska without playable media bytes.\n',
            bodyBytes: 75,
            contentLength: '75',
            contentType: 'video/matroska',
            rendererProtocol: 'file:',
            status: 200,
        });

        await importDashPlaylistFromText(
            app,
            buildDashPlaylist(fixtureServer.origin)
        );

        // Happy path: ClearKey EME decrypts and playback advances.
        await channelItemByTitle(app.mainWindow, 'ClearKey DASH')
            .first()
            .click();
        const video = app.mainWindow
            .locator('app-web-player-view video')
            .first();
        await expect(video).toBeVisible({ timeout: 15_000 });
        await expect
            .poll(
                () =>
                    video.evaluate(
                        (element: HTMLVideoElement) => element.currentTime
                    ),
                { timeout: 20_000 }
            )
            .toBeGreaterThan(0.5);
        await expect(
            app.mainWindow.getByTestId('playback-diagnostic-banner')
        ).toBeHidden();

        // Negative: an unsupported license type must not crash — it shows the
        // DRM diagnostic instead.
        await channelItemByTitle(app.mainWindow, 'Widevine DASH')
            .first()
            .click();
        const banner = app.mainWindow.getByTestId('playback-diagnostic-banner');
        await expect(banner).toBeVisible({ timeout: 15_000 });
        await expect(banner).toContainText(
            'This player does not support the stream’s DRM configuration.'
        );
        await expect(
            banner.locator('[data-test-id="playback-fallback-mpv"]')
        ).toHaveCount(0);
        await expect(
            banner.locator('[data-test-id="playback-fallback-vlc"]')
        ).toHaveCount(0);
        // 3R-LECTEURS-HTML5-SEUL-F5: DRM with no other source — no card at
        // all (retrying lifts no encryption); the title and Copy URL stay.
        await expect(
            banner.locator('.web-player-diagnostic__player-card')
        ).toHaveCount(0);
        await expect(
            banner.getByTestId('playback-alternative-sources')
        ).toHaveCount(0);
        await expect(banner).toContainText(
            'Protected playback could not continue'
        );
        await expect(banner.getByTestId('playback-copy-url')).toBeVisible();
        const widevineDetails = banner.locator(
            '[data-test-id="playback-diagnostic-details"]'
        );
        await widevineDetails.locator('summary').click();
        await expect(widevineDetails).toContainText('drm-or-encryption');
        await expect(widevineDetails).toContainText('Widevine');
        const copyDiagnostic = banner.getByRole('button', {
            name: 'Copy diagnostics',
            exact: true,
        });
        await useSystemClipboard(app.mainWindow);
        await copyDiagnostic.click();
        await expect(
            banner.getByTestId('playback-copy-diagnostic-status')
        ).toHaveText('Diagnostics copied');
        const drmReport = await app.electronApp.evaluate(({ clipboard }) =>
            clipboard.readText()
        );
        expect(JSON.parse(drmReport)).toMatchObject({
            app: 'Aurora',
            runtime: 'electron',
            code: 'drm-or-encryption',
            drmSystems: ['widevine'],
        });
        for (const secret of [
            fixtureServer.origin,
            'license.example.com',
            CLEARKEY_KEY,
            CLEARKEY_KID,
        ]) {
            expect(drmReport).not.toContain(secret);
        }

        await channelItemByTitle(app.mainWindow, 'Unsupported MKV')
            .first()
            .click();
        // 3R-DIAG-CONTENEUR-PAR-EXTENSION-F5: never read, still
        // « unsupported-container » (below), its title no longer guessing.
        await expect(banner).toContainText('This file could not be opened', {
            timeout: 15_000,
        });
        const mkvDetails = banner.locator(
            '[data-test-id="playback-diagnostic-details"]'
        );
        await mkvDetails.locator('summary').click();
        await expect(mkvDetails).toContainText('unsupported-container');
        await expect(
            banner.getByTestId('playback-copy-diagnostic-status')
        ).toBeEmpty();
        await copyDiagnostic.click();
        const mkvReport = JSON.parse(
            await app.electronApp.evaluate(({ clipboard }) =>
                clipboard.readText()
            )
        );
        expect(mkvReport).toMatchObject({
            code: 'unsupported-container',
            drmSystems: [],
        });
        expect(mkvReport).not.toHaveProperty('runtimeSupport');

        // 3R-LECTEURS-HTML5-SEUL-F5: a transferable source — still no MPV or
        // VLC card; the retry card (`playback-retry`) alone (no other source).
        const mpvFallback = banner.locator(
            '[data-test-id="playback-fallback-mpv"]'
        );
        const vlcFallback = banner.locator(
            '[data-test-id="playback-fallback-vlc"]'
        );
        await expect(mpvFallback).toHaveCount(0);
        await expect(vlcFallback).toHaveCount(0);
        await expect(banner).toContainText('Copy the URL or try again');
        const retryCard = banner.getByTestId('playback-retry');
        await expect(retryCard).toBeVisible();
        await expect(retryCard).toHaveClass(
            /web-player-diagnostic__player-card--primary/
        );
        await expect(
            banner.locator('.web-player-diagnostic__player-card')
        ).toHaveCount(1);
        await expect(
            banner.getByTestId('playback-alternative-sources')
        ).toHaveCount(0);
    } finally {
        await closeElectronApp(app);
        await fixtureServer.close();
    }
});

/**
 * A zap that lands while a DASH manifest is still loading makes
 * `player.destroy()` interrupt `load()` (ShakaVideoSession teardown). Before
 * Shaka 5.2.17 the interrupted unload skipped its cleanup and kept the
 * MediaSource and its buffered media alive (shaka-player #10928, #10886).
 * Ten such zaps, then the dashboard: no more media objects may stay alive
 * than before them, and the channel zapped to must really play every time.
 */
test('@electron @dash zapping during a DASH load releases every media object', async ({
    dataDir,
}) => {
    test.setTimeout(180_000);
    const fixtureServer = await startDashFixtureServer();
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    const session = await page.context().newCDPSession(page);
    try {
        await importDashPlaylistFromText(
            app,
            buildZappingPlaylist(fixtureServer.origin)
        );
        const before = await countLiveMediaObjects(session);
        await keepHeapSnapshotForMemlab(session, 'baseline');

        const video = page.locator('app-web-player-view video').first();
        for (let zap = 0; zap < 10; zap += 1) {
            const slowManifestAsked = fixtureServer.nextSlowManifest();
            await channelItemByTitle(page, 'ClearKey DASH slow')
                .first()
                .click();
            // The held-back manifest reached the server: attach() is done
            // and load() is waiting for it.
            await slowManifestAsked;
            await channelItemByTitle(page, 'ClearKey DASH').first().click();
            await expect
                .poll(
                    () =>
                        video.evaluate(
                            (element: HTMLVideoElement) => element.currentTime
                        ),
                    { timeout: 20_000 }
                )
                .toBeGreaterThan(0.5);
        }
        await keepHeapSnapshotForMemlab(session, 'target');

        await goToDashboard(page);
        await expect(page.locator('app-web-player-view video')).toHaveCount(0);
        const after = await countLiveMediaObjects(session);
        await keepHeapSnapshotForMemlab(session, 'final');
        expect(after).toEqual(before);
    } finally {
        await session.detach().catch(() => undefined);
        await closeElectronApp(app);
        await fixtureServer.close();
    }
});
