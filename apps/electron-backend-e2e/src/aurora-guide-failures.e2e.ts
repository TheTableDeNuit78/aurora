import { createServer } from 'node:http';
import {
    buildM3uContent,
    closeElectronApp,
    createMutableTextServer,
    expect,
    importM3uPlaylistFromUrl,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    test,
} from './electron-test-fixtures';
import { guideImports, watchGuideImports } from './guide-imports.helpers';

const guideXml = `<?xml version="1.0" encoding="UTF-8"?>
<tv>
  <channel id="rivage"><display-name>Rivage</display-name></channel>
  <programme start="20260328070000 +0000" stop="20260328080000 +0000" channel="rivage">
    <title>Le Journal</title>
  </programme>
</tv>
`;

// Hugo, 19 Dec 2026 at 01:13: IPTVnator's « EPG IMPORT » panel no longer
// shows. The guide of a playlist has no row among the sources of Réglages ▸
// EPG: its failure would have been said nowhere.
test("@epg @electron a playlist's failed guide waits in Settings, and Retry loads it", async ({
    dataDir,
}) => {
    let up = false;
    const guide = createServer((_request, response) => {
        response.writeHead(up ? 200 : 503, {
            'Content-Type': 'application/xml; charset=utf-8',
        });
        response.end(up ? guideXml : 'closed');
    });
    await new Promise<void>((resolve, reject) => {
        guide.once('error', reject);
        guide.listen(0, '127.0.0.1', resolve);
    });
    const address = guide.address();
    if (!address || typeof address === 'string') {
        throw new Error('Expected a TCP fixture address');
    }
    const guideUrl = `http://127.0.0.1:${address.port}/guide.xml`;
    const playlist = await createMutableTextServer(
        buildM3uContent([
            {
                name: 'Rivage',
                tvgId: 'rivage',
                url: 'https://example.com/live/rivage.m3u8',
            },
        ]).replace('#EXTM3U', `#EXTM3U x-tvg-url="${guideUrl}"`),
        {
            contentType: 'application/x-mpegurl; charset=utf-8',
            resourcePath: '/rivage.m3u',
        }
    );
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await watchGuideImports(page);
        await importM3uPlaylistFromUrl(page, playlist.resourceUrl);
        await expect
            .poll(() => guideImports(page), { timeout: 30_000 })
            .toEqual({ [guideUrl]: 'error' });
        // Longer than the five seconds IPTVnator's panel kept a failure.
        await page.waitForTimeout(6_000);

        await openSettings(page);
        await openSettingsSection(page, 'epg');
        const failure = page.getByTestId('epg-import-failure');
        await expect(failure).toHaveCount(1);
        await expect(failure).toContainText('127.0.0.1/guide.xml');
        await expect(failure).toContainText('503');
        // The row holds in the page: nothing scrolls sideways.
        expect(
            await failure.evaluate(
                (element) => element.scrollWidth - element.clientWidth
            )
        ).toBe(0);
        await test.info().attach('guide-en-panne', {
            body: await page.screenshot(),
            contentType: 'image/png',
        });

        up = true;
        await page.getByTestId('epg-import-retry').click();
        await expect
            .poll(() => guideImports(page), { timeout: 30_000 })
            .toEqual({ [guideUrl]: 'complete' });
        await expect(failure).toHaveCount(0);
        const programmes = await page.evaluate(() =>
            window.electron.getChannelPrograms('rivage')
        );
        expect(programmes.map((programme) => programme.title)).toEqual([
            'Le Journal',
        ]);
    } finally {
        await closeElectronApp(app);
        await playlist.close();
        guide.closeAllConnections();
        await new Promise<void>((resolve) => guide.close(() => resolve()));
    }
});
