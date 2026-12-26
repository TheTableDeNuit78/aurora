import { createServer, request as forwardRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
    addXtreamPortal,
    clickCategoryByNameExact,
    clickGridListCardByTitle,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import {
    fetchXtreamVodFixture,
    getXtreamTitle,
    pickDistinctTitles,
} from './portal-mock-fixtures';

// Temporary, never committed: the picture before and after of
// DEFAUT-DISPONIBLES-LISTE-VIDE-SERVEUR-COUPE-F6. It passes on both codes.
const portalA = { username: 'multisrc1', password: 'multisrc1' };
const portalB = { username: 'multisrc2', password: 'multisrc2' };

test('pictures « Disponibles » when the server cuts every check', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(300_000);
    await resetMockServers(request, ['xtream']);
    const upstream = new URL(xtreamMockServer);
    const cut: string[] = [];
    // The mock, but for the light request: cut without an answer.
    const relay = createServer((asked, answer) => {
        if (asked.method === 'HEAD') {
            cut.push(asked.url ?? '');
            asked.socket.destroy();
            return;
        }
        const forwarded = forwardRequest(
            {
                headers: { ...asked.headers, host: upstream.host },
                hostname: upstream.hostname,
                method: asked.method,
                path: asked.url,
                port: upstream.port,
            },
            (given) => {
                answer.writeHead(given.statusCode ?? 502, given.headers);
                given.pipe(answer);
            }
        );
        forwarded.on('error', () => answer.destroy());
        asked.pipe(forwarded);
    });
    await new Promise<void>((resolve) => relay.listen(0, '127.0.0.1', resolve));
    const serverUrl = `http://127.0.0.1:${(relay.address() as AddressInfo).port}`;

    const vod = await fetchXtreamVodFixture(request, portalA);
    const [title] = pickDistinctTitles(vod.items, getXtreamTitle);
    let app = await launchElectronApp(dataDir);
    try {
        for (const [portal, name] of [
            [portalA, 'Mon compte'],
            [portalB, 'Compte du salon'],
        ] as const) {
            await addXtreamPortal(app.mainWindow, {
                ...portal,
                name,
                serverUrl,
            });
            await waitForXtreamWorkspaceReady(app.mainWindow);
        }
        // The rest in French, as Hugo sees it: read at the next start.
        await app.mainWindow.evaluate(() =>
            localStorage.setItem('iptvnator:preferred-language', 'fr')
        );
        await closeElectronApp(app);
        app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        await page.setViewportSize({ width: 1600, height: 900 });
        await page.getByTestId('bar-tab-movies').click();
        await clickCategoryByNameExact(page, vod.categoryName);
        await clickGridListCardByTitle(page, title);

        await page.locator('[data-testid="vod-more-menu"]').click();
        await page.locator('[data-test-id="vod-menu-sources"]').click();
        await expect(page.locator('app-vod-source-row')).toHaveCount(2);
        const before = cut.length;
        await page.locator('.sources-menu__chips .filter-chip').nth(1).click();
        await expect.poll(() => cut.length - before).toBe(2);
        await expect(
            page.locator('.sources-menu__empty, .sources-menu__unconfirmed')
        ).toBeVisible();
        // Nothing more is asked once both checks were cut.
        await page.waitForTimeout(3_000);
        expect(cut.length - before).toBe(2);
        await page.screenshot({
            path: test.info().outputPath('disponibles-coupe.png'),
        });
    } finally {
        await closeElectronApp(app);
        relay.closeAllConnections();
        relay.close();
    }
});
