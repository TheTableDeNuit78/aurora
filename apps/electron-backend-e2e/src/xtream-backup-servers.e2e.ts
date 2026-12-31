import type { Page } from '@playwright/test';
import { createServer, request as httpRequest } from 'node:http';
import type { Socket } from 'node:net';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSources,
    resetMockServers,
    test,
    xtreamMockServer,
} from './electron-test-fixtures';
import {
    expectRendererReloadedOnRoute,
    reloadFromRenderer,
} from './renderer-reload.support';
import {
    configureLiveFormat,
    expectLiveFormatPlaying,
    liveChannels,
} from './xtream-live-format.fixture';

// C96-2 B (Hugo, 20 Nov 2026 at 14:07: « C96-1 A , 2 B »): an Xtream account
// keeps backup addresses of the same provider; when its main address stops
// answering, the app goes on through the next one. The Comptes poster says
// so under « Server » (`notes/maquettes-validees/comptes.html`).

/** Nothing listens on the discard port: the main address refuses at once. */
const DEAD_PRINCIPAL = 'http://127.0.0.1:9';

/**
 * A main address that can go down mid-session: it relays everything to the
 * mock Xtream server until `close()` cuts it, open streams included.
 */
async function startRelay(target: string) {
    const upstream = new URL(target);
    const sockets = new Set<Socket>();
    const server = createServer((incoming, outgoing) => {
        const forward = httpRequest(
            {
                host: upstream.hostname,
                port: upstream.port,
                method: incoming.method,
                path: incoming.url,
                headers: { ...incoming.headers, host: upstream.host },
            },
            (answer) => {
                outgoing.writeHead(answer.statusCode ?? 502, answer.headers);
                answer.pipe(outgoing);
            }
        );
        forward.on('error', () => outgoing.destroy());
        incoming.pipe(forward);
    });
    server.on('connection', (socket) => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const { port } = server.address() as { port: number };
    let closed = false;
    return {
        url: `http://127.0.0.1:${port}`,
        close: async () => {
            if (closed) return;
            closed = true;
            const done = new Promise((resolve) => server.close(resolve));
            for (const socket of sockets) socket.destroy();
            await done;
        },
    };
}

/** The player's video moves on: its time grows over a second. */
async function expectVideoMovingOn(page: Page) {
    const video = page.locator('app-web-player-view video').first();
    const time = () =>
        video.evaluate((element: HTMLVideoElement) => element.currentTime);
    await expect
        .poll(
            async () => {
                const before = await time();
                await page.waitForTimeout(1_000);
                return (await time()) - before;
            },
            { timeout: 60_000 }
        )
        .toBeGreaterThan(0.3);
}

test.describe('Aurora: an account’s backup addresses (C96-2 B)', () => {
    test('plays a channel again on the backup when the main address goes down, opens an account whose main address is down through its backup, and says so on its poster', async ({
        dataDir,
        request,
    }, testInfo) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const principal = await startRelay(xtreamMockServer);
        const backupOrigin = new URL(xtreamMockServer).origin;
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const streams: { origin: string; status: number }[] = [];
        page.on('response', (response) => {
            if (response.url().includes('/live/enregistre/enregistre/'))
                streams.push({
                    origin: new URL(response.url()).origin,
                    status: response.status(),
                });
        });
        try {
            // The built-in player reads the provider's MPEG-TS itself.
            await configureLiveFormat(page, 'html5', 'ts');
            await addXtreamPortal(page, {
                name: 'Bascule',
                serverUrl: principal.url,
                username: 'enregistre',
                password: 'enregistre',
                backupServerUrls: xtreamMockServer,
                contentTypes: ['live'],
            });

            // The channel plays from the main address.
            await page
                .getByRole('link', { name: 'Live TV', exact: true })
                .click();
            await page.locator('.context-panel .category-item').first().click();
            await liveChannels(page).first().click();
            await expectLiveFormatPlaying(page, 'html5');
            expect(streams).toContainEqual({
                origin: principal.url,
                status: 200,
            });
            expect(streams.some((s) => s.origin === backupOrigin)).toBe(false);

            // The main address goes down: the same channel plays again from
            // the backup, without a click.
            await principal.close();
            await expect
                .poll(
                    () =>
                        streams.some(
                            (s) => s.origin === backupOrigin && s.status === 200
                        ),
                    { timeout: 90_000 }
                )
                .toBe(true);
            await expectVideoMovingOn(page);
            await page.screenshot({
                path: testInfo.outputPath('direct-secours-reprend.png'),
            });

            await openSources(page);
            await expect(page.getByTestId('account-server')).toContainText(
                'the main one does not answer · a backup does',
                { timeout: 30_000 }
            );

            // An account added while its main address is down. The page loads
            // anew first: the channel above would go on small, and its
            // catalogue stay in memory.
            await reloadFromRenderer(app);
            await expectRendererReloadedOnRoute(page, /\/workspace\/sources/);
            await addXtreamPortal(page, {
                name: 'Secours',
                serverUrl: DEAD_PRINCIPAL,
                backupServerUrls: xtreamMockServer,
                contentTypes: ['live'],
            });

            // The catalogue comes in although the main address is dead.
            await page.getByTestId('bar-tab-live').click();
            await expect(
                page
                    .locator('app-grid-list.live-all-items-grid mat-card')
                    .first()
            ).toBeVisible({ timeout: 60_000 });

            // The poster asks the main address first, then says a backup
            // answered for it.
            await openSources(page);
            const poster = page.getByTestId('account-poster');
            await expect(poster.locator('.poster__name')).toHaveText('Secours');
            await expect(page.getByTestId('account-state')).toHaveText(
                'Active',
                { timeout: 30_000 }
            );
            await expect(page.getByTestId('account-server')).toContainText(
                /\d+ ms/u
            );
            await expect(page.getByTestId('account-server')).toContainText(
                'the main one does not answer · a backup does'
            );
            await poster.screenshot({
                path: testInfo.outputPath('comptes-secours-repond.png'),
            });

            // The mock-up's case: the main address answers, one backup kept.
            await addXtreamPortal(page, {
                name: 'Principal',
                username: 'enregistre',
                password: 'enregistre',
                backupServerUrls: DEAD_PRINCIPAL,
                contentTypes: ['live'],
            });
            await page.getByTestId('bar-tab-live').click();
            await expect(
                page
                    .locator('app-grid-list.live-all-items-grid mat-card')
                    .first()
            ).toBeVisible({ timeout: 60_000 });
            await openSources(page);
            await expect(poster.locator('.poster__name')).toHaveText(
                'Principal'
            );
            await expect(page.getByTestId('account-server')).toContainText(
                'the main one answers · 1 backup',
                { timeout: 30_000 }
            );
            await poster.screenshot({
                path: testInfo.outputPath('comptes-principal-repond.png'),
            });
        } finally {
            await closeElectronApp(app);
            await principal.close();
        }
    });
});
