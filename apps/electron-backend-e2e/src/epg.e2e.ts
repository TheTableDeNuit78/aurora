import { writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { Page } from '@playwright/test';
import {
    buildM3uContent,
    CHANNEL_STAR,
    channelItemByTitle,
    closeElectronApp,
    createMutableTextServer,
    expect,
    goToDashboard,
    importM3uPlaylistFromUrl,
    launchElectronApp,
    openWorkspaceSection,
    openSettings,
    openSettingsSection,
    saveSettings,
    setSwitch,
    test,
    waitForM3uCatalog,
} from './electron-test-fixtures';
import { guideImports, watchGuideImports } from './guide-imports.helpers';
import { watchPaintedText } from './painted-text.helpers';
import { laterWithASlowGuide, launchWithItsGuide } from './slow-guide.helpers';

const fallbackLogoSvg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" rx="20" fill="#16436b"/><text x="48" y="58" text-anchor="middle" font-size="28" font-family="Arial" fill="#f5f7fb">GN</text></svg>`
).toString('base64');
const fallbackLogoDataUrl = `data:image/svg+xml;base64,${fallbackLogoSvg}`;
const epgFixtureXml = `<?xml version="1.0" encoding="UTF-8"?>
<tv>
  <channel id="guide-news">
    <display-name>Guide News</display-name>
  </channel>
  <programme start="20260328070000 +0000" stop="20260328080000 +0000" channel="guide-news">
    <title>Guide Bulletin</title>
    <desc>EPG refresh smoke test.</desc>
  </programme>
</tv>
`;

function createCurrentXmltvFixture(
    channelId: string,
    channelName: string,
    programTitle: string,
    iconUrl?: string,
    referenceTime = Date.now()
): string {
    const start = new Date(referenceTime - 15 * 60 * 1000);
    const stop = new Date(referenceTime + 45 * 60 * 1000);

    return `<?xml version="1.0" encoding="UTF-8"?>
<tv>
  <channel id="${channelId}">
    <display-name>${channelName}</display-name>
    ${iconUrl ? `<icon src="${iconUrl}"/>` : ''}
  </channel>
  <programme start="${formatXmltvDate(start)} +0000" stop="${formatXmltvDate(stop)} +0000" channel="${channelId}">
    <title>${programTitle}</title>
    <desc>M3U-declared EPG source smoke test.</desc>
  </programme>
</tv>
`;
}

function formatXmltvDate(date: Date): string {
    const pad = (value: number) => String(value).padStart(2, '0');

    return [
        date.getUTCFullYear(),
        pad(date.getUTCMonth() + 1),
        pad(date.getUTCDate()),
        pad(date.getUTCHours()),
        pad(date.getUTCMinutes()),
        pad(date.getUTCSeconds()),
    ].join('');
}

async function createGzipEpgServer(xml: string, doubleGzip: boolean) {
    const file = gzipSync(xml);
    const body = doubleGzip ? gzipSync(file) : file;
    const server = createServer((_request, response) => {
        response.writeHead(200, {
            'Content-Type': 'application/gzip',
            'Content-Encoding': 'gzip',
        });
        response.end(body);
    });
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') {
        throw new Error('Expected a TCP address for the XMLTV fixture server');
    }
    return {
        url: `http://127.0.0.1:${address.port}/guide.xml.gz`,
        close: () =>
            new Promise<void>((resolve, reject) => {
                server.close((error) => (error ? reject(error) : resolve()));
            }),
    };
}

test.describe('Electron EPG', () => {
    test('@epg @electron saves unrelated settings when EPG reconciliation is unavailable, and mirrors them when source cleanup fails', async ({
        dataDir,
    }) => {
        // Two tests' budgets: « mirrors saved desktop settings when source
        // cleanup fails » goes on in this one (below).
        test.setTimeout(120000);
        const app = await launchElectronApp(dataDir);
        try {
            await openSettings(app.mainWindow);
            await openSettingsSection(app.mainWindow, 'general');
            // After startup, make any unexpected reconciliation fail.
            await app.electronApp.evaluate(({ ipcMain }) => {
                ipcMain.removeHandler('EPG_RECONCILE_SOURCES');
                ipcMain.handle('EPG_RECONCILE_SOURCES', () => {
                    throw new Error('Synthetic migration failure');
                });
            });
            const french = app.mainWindow
                .getByTestId('show-french-content-only-toggle')
                .getByRole('switch');
            await setSwitch(french, false);
            await expect(
                app.mainWindow.getByTestId('settings-unsaved-bar')
            ).toBeVisible();
            await saveSettings(app.mainWindow);
            await expect(
                app.mainWindow.getByTestId('settings-unsaved-bar')
            ).not.toBeVisible();
            const savedFrench = async () =>
                JSON.parse(
                    await readFile(
                        join(dataDir, 'config', 'config.json'),
                        'utf8'
                    )
                ).FRENCH_CONTENT_ONLY;
            await expect.poll(savedFrench).toBe(false);
            await goToDashboard(app.mainWindow);
            await expect(
                app.mainWindow.getByTestId('unsaved-dialog-save')
            ).not.toBeVisible();

            // « mirrors saved desktop settings when source cleanup fails » was
            // a test of its own, one more launch on the same failing
            // reconciliation; it goes on here (3O-CHASSE-EPG-FONDUS-F1, Hugo
            // #2446), met this time by a save that changes the EPG sources.
            // The switch goes back ON: the « false » saved above is already in
            // config.json, so only « true » proves this save's mirror.
            await openSettings(app.mainWindow);
            await openSettingsSection(app.mainWindow, 'general');
            await setSwitch(french, true);
            await openSettingsSection(app.mainWindow, 'epg');
            await app.mainWindow
                .getByRole('button', { name: 'Add EPG source' })
                .click();
            await app.mainWindow
                .locator('.epg-source-row input')
                .fill('https://example.invalid/guide.xml');
            await app.mainWindow
                .getByTestId('save-settings')
                .click({ noWaitAfter: true });
            await expect(
                app.mainWindow.getByText(
                    'Failed to clear EPG data. Please try again.',
                    { exact: true }
                )
            ).toBeVisible();
            await expect(
                app.mainWindow.getByTestId('settings-unsaved-bar')
            ).toBeVisible();
            await expect.poll(savedFrench).toBe(true);
            // Restore cleanup so the explicit retry can finish and close normally.
            await app.electronApp.evaluate(({ ipcMain }) => {
                ipcMain.removeHandler('EPG_RECONCILE_SOURCES');
                ipcMain.handle('EPG_RECONCILE_SOURCES', () => ({
                    success: true,
                    removedUrls: [],
                }));
            });
            await app.mainWindow.getByTestId('epg-source-remove').click();
            await saveSettings(app.mainWindow);
            await expect(
                app.mainWindow.getByTestId('settings-unsaved-bar')
            ).not.toBeVisible();
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@epg @electron omits source secrets from main and parser-worker diagnostics, then imports double and single gzip with UTF-8 across decompression chunks', async ({
        dataDir,
    }) => {
        // Three tests' budgets: the two gzip imports go on in this one (below).
        test.setTimeout(180000);
        const server = await createMutableTextServer(epgFixtureXml, {
            contentType: 'application/xml; charset=utf-8',
            resourcePath: '/epg-path-secret/guide.xml',
        });
        const app = await launchElectronApp(dataDir);
        const sourceUrl = `${server.resourceUrl}?custom=epg-query-secret`;
        let diagnostics = '';
        const capture = (chunk: Buffer) => {
            diagnostics += chunk.toString();
        };
        const process = app.electronApp.process();
        process.stdout?.on('data', capture);
        process.stderr?.on('data', capture);
        try {
            const imported = await app.mainWindow.evaluate(async (url) => {
                const result = await window.electron.forceFetchEpg(url);
                await window.electron.clearEpgDataForSource(url);
                return result;
            }, sourceUrl);
            expect(imported.success).toBe(true);
            await expect
                .poll(() => diagnostics)
                .toContain('EPG data cleared for source via worker');
            const failed = await app.mainWindow.evaluate(async (url) => {
                const missing = new URL(url);
                missing.pathname += '/missing';
                return window.electron.forceFetchEpg(missing.toString());
            }, sourceUrl);
            expect(failed.success).toBe(false);
            await expect
                .poll(() => diagnostics)
                .toContain('Request failed with status code 404');
            // Worker stdout can lose its final buffered line on termination;
            // the awaited import result and main-process completion are authoritative.
            expect(diagnostics).toContain('[EPG Worker] Fetching EPG source');
            expect(diagnostics).toContain('EPG parsing complete:');
            expect(diagnostics).not.toContain('epg-path-secret');
            expect(diagnostics).not.toContain('epg-query-secret');
            expect(await getEpgChannelCount(app.mainWindow)).toBe(0);

            // « imports double gzip… » and « imports single gzip with UTF-8
            // across decompression chunks » were two tests of their own, two
            // more launches that only called forceFetchEpg; they go on here
            // (3O-CHASSE-EPG-FONDUS-F1, Hugo #2446). Each source is cleared
            // after its checks, so the next one again reads a single channel.
            const title = 'Été 日本 🎬 Новости';
            const xml = createCurrentXmltvFixture(
                'gzip-news',
                'Gzip Новости 東京 📺',
                title
            );
            // Gunzip emits 16 KiB chunks. Put the first byte of É at the end
            // of one chunk so the real parser worker must carry UTF-8 state.
            const titleOffset = Buffer.byteLength(
                xml.slice(0, xml.indexOf(title))
            );
            const padding = ' '.repeat(16 * 1024 - 1 - titleOffset - 7);
            const paddedXml = xml.replace('<tv>', `<tv><!--${padding}-->`);
            expect(Buffer.from(paddedXml)[16 * 1024 - 1]).toBe(0xc3);
            expect(Buffer.from(paddedXml)[16 * 1024]).toBe(0x89);
            for (const doubleGzip of [true, false]) {
                const gzipServer = await createGzipEpgServer(
                    paddedXml,
                    doubleGzip
                );
                try {
                    const result = await app.mainWindow.evaluate(
                        (url) => window.electron.forceFetchEpg(url),
                        gzipServer.url
                    );
                    expect(result.success).toBe(true);
                    expect(await getEpgChannelCount(app.mainWindow)).toBe(1);
                    const metadata = await app.mainWindow.evaluate(() =>
                        window.electron.getEpgChannelMetadata(['gzip-news'])
                    );
                    expect(metadata['gzip-news']).toMatchObject({
                        displayName: 'Gzip Новости 東京 📺',
                    });
                    const programs = await app.mainWindow.evaluate(() =>
                        window.electron.getChannelPrograms('gzip-news')
                    );
                    expect(programs.map((program) => program.title)).toEqual([
                        title,
                    ]);
                    await app.mainWindow.evaluate(
                        (url) => window.electron.clearEpgDataForSource(url),
                        gzipServer.url
                    );
                    await expect
                        .poll(() => getEpgChannelCount(app.mainWindow))
                        .toBe(0);
                } finally {
                    await gzipServer.close();
                }
            }
        } finally {
            process.stdout?.off('data', capture);
            process.stderr?.off('data', capture);
            await closeElectronApp(app);
            await server.close();
        }
    });

    test('@epg @electron imports a local gzipped XMLTV file given as an absolute path', async ({
        dataDir,
    }) => {
        const localGuide = join(dataDir, 'local guide.xml.gz');
        writeFileSync(localGuide, gzipSync(epgFixtureXml));
        const app = await launchElectronApp(dataDir);

        try {
            await openSettings(app.mainWindow);
            await openSettingsSection(app.mainWindow, 'epg');
            await expect(
                app.mainWindow.getByTestId('epg-source-formats')
            ).toContainText('file://');
            await app.mainWindow
                .getByRole('button', { name: 'Add EPG source' })
                .click();
            const field = app.mainWindow
                .locator('.epg-source-row input')
                .first();
            await field.fill('guide.xml');
            // Material reveals errors once the control is touched.
            await field.blur();
            await expect(
                app.mainWindow.locator('.epg-source-row mat-error')
            ).toBeVisible();
            await field.fill(localGuide);
            await expect(
                app.mainWindow.locator('.epg-source-row mat-error')
            ).toHaveCount(0);

            // Native dialogs cannot be driven from Playwright: stub them in
            // the main process. A hand-typed path is confirmed once through
            // the message box; a refused path is reported, never read.
            await app.electronApp.evaluate(({ dialog }) => {
                dialog.showMessageBox = (async () => ({
                    response: 1,
                    checkboxChecked: false,
                })) as typeof dialog.showMessageBox;
            });
            await watchGuideImports(app.mainWindow);
            await app.mainWindow.getByTestId('epg-source-refresh').click();
            const failure = app.mainWindow.getByTestId('epg-import-failure');
            await expect(failure).toContainText('was not allowed');
            // The row says the cause in the app's words
            // (EPG.IMPORT_ERROR_FILE_REFUSED); the main process's own message
            // stays in its bubble.
            await expect(
                app.mainWindow.getByTestId('epg-import-failure-cause')
            ).toHaveAttribute('title', /local file was not allowed/);
            expect(await getEpgChannelCount(app.mainWindow)).toBe(0);

            await app.electronApp.evaluate(({ dialog }) => {
                dialog.showMessageBox = (async () => ({
                    response: 0,
                    checkboxChecked: false,
                })) as typeof dialog.showMessageBox;
            });
            await app.mainWindow.getByTestId('epg-import-retry').click();
            await expect
                .poll(() => getEpgChannelCount(app.mainWindow), {
                    timeout: 30000,
                })
                .toBeGreaterThan(0);
            await expect
                .poll(() => guideImports(app.mainWindow))
                .toEqual({ [localGuide]: 'complete' });
            await expect(failure).toHaveCount(0);

            // A file chosen in the native picker is trusted without a prompt.
            const browsedGuide = join(dataDir, 'browsed guide.xml.gz');
            writeFileSync(browsedGuide, gzipSync(epgFixtureXml));
            await app.electronApp.evaluate(({ dialog }, filePath) => {
                dialog.showOpenDialog = (async () => ({
                    canceled: false,
                    filePaths: [filePath],
                })) as typeof dialog.showOpenDialog;
                dialog.showMessageBox = (async () => {
                    throw new Error('picked files must not prompt');
                }) as typeof dialog.showMessageBox;
            }, browsedGuide);
            await app.mainWindow.getByTestId('epg-source-browse').click();
            await expect(field).toHaveValue(browsedGuide);
            await app.mainWindow.getByTestId('epg-source-refresh').click();
            await expect
                .poll(() => guideImports(app.mainWindow))
                .toEqual({
                    [localGuide]: 'complete',
                    [browsedGuide]: 'complete',
                });
            await expect(failure).toHaveCount(0);

            // Leave with a pristine form: a dirty settings form arms the
            // main-process close guard, and the app would then wait for a
            // confirmation dialog instead of closing.
            await app.mainWindow.getByTestId('discard-settings').click();
            await expect(
                app.mainWindow.getByTestId('settings-unsaved-bar')
            ).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@epg @electron removes a retained error row after its import worker has finished, then adds an EPG source, fetches guide data, removes its stored EPG data on save', async ({
        dataDir,
    }) => {
        // Two tests' budgets: « adds an EPG source… » goes on in this one.
        test.setTimeout(120000);
        const server = await createMutableTextServer(epgFixtureXml, {
            contentType: 'application/xml',
        });
        const epgServer = await createMutableTextServer(epgFixtureXml, {
            contentType: 'application/xml; charset=utf-8',
            resourcePath: '/guide.xml',
        });
        const app = await launchElectronApp(dataDir);

        try {
            await openSettings(app.mainWindow);
            await openSettingsSection(app.mainWindow, 'epg');
            await app.mainWindow
                .getByRole('button', { name: 'Add EPG source' })
                .click();
            await app.mainWindow
                .locator('.epg-source-row input')
                .fill(server.resourceUrl);
            await watchGuideImports(app.mainWindow);
            await saveSettings(app.mainWindow);
            await expect
                .poll(() => guideImports(app.mainWindow), { timeout: 30000 })
                .toEqual({ [server.resourceUrl]: 'complete' });
            // Capture the actual generation; a force-fetch also awaits termination.
            const generation = await app.mainWindow.evaluate(async (url) => {
                await window.electron.clearEpgDataForSource(url);
                const completed = new Promise<number>((resolve) => {
                    window.electron.onEpgProgress?.((progress) => {
                        if (
                            progress.url === url &&
                            progress.status === 'complete'
                        )
                            resolve(progress.generation ?? 0);
                    });
                });
                await window.electron.forceFetchEpg(url);
                return completed;
            }, server.resourceUrl);
            await app.electronApp.evaluate(
                ({ BrowserWindow }, { url, generation }) => {
                    BrowserWindow.getAllWindows()[0].webContents.send(
                        'EPG_PROGRESS_UPDATE',
                        {
                            url,
                            status: 'error',
                            generation,
                            errorCode: 'invalid-tls-certificate',
                            error: 'Synthetic retained TLS error',
                        }
                    );
                },
                { url: server.resourceUrl, generation }
            );
            const failure = app.mainWindow.getByTestId('epg-import-failure');
            await expect(failure).toHaveCount(1);
            await app.mainWindow.getByTestId('epg-source-remove').click();
            await saveSettings(app.mainWindow);
            await expect(failure).toHaveCount(0);
            await expect.poll(() => getEpgChannelCount(app.mainWindow)).toBe(0);

            // « adds an EPG source, fetches guide data, removes its stored EPG
            // data on save » was a test of its own, one more launch; it goes
            // on here (3O-CHASSE-EPG-FONDUS-F1, Hugo #2446), in this order: the
            // part above ends with no source and no guide data, the start
            // this one had on a fresh launch. The other way round, the save
            // of a source already imported could start an automatic import
            // while the generation above is read.
            await app.mainWindow
                .getByRole('button', { name: 'Add EPG source' })
                .click();
            await app.mainWindow
                .locator('.epg-source-row input')
                .first()
                .fill(epgServer.resourceUrl);

            await app.mainWindow.getByTestId('epg-source-refresh').click();
            await expect
                .poll(() => getEpgChannelCount(app.mainWindow), {
                    timeout: 30000,
                })
                .toBeGreaterThan(0);
            // The source's own row says it is loaded, and nothing floats over
            // the page (Hugo, 19 Dec 2026 at 01:13).
            await expect(
                app.mainWindow.locator('app-epg-source-status .status--fresh')
            ).toHaveCount(1);
            await expect(
                app.mainWindow.getByTestId('epg-import-failure')
            ).toHaveCount(0);

            // Refresh must replace even freshly imported data; the normal
            // twelve-hour freshness shortcut applies only to automatic fetches.
            epgServer.setBody(
                epgFixtureXml.replace('Guide Bulletin', 'Updated Bulletin')
            );
            await app.mainWindow.getByTestId('epg-source-refresh').click();
            await expect
                .poll(() =>
                    app.mainWindow.evaluate(async () =>
                        (
                            await window.electron.getChannelPrograms(
                                'guide-news'
                            )
                        ).map((program) => program.title)
                    )
                )
                .toEqual(['Updated Bulletin']);

            await saveSettings(app.mainWindow);

            await app.mainWindow.getByTestId('epg-source-remove').click();
            await expect(app.mainWindow.locator('.epg-source-row')).toHaveCount(
                0
            );
            // Adding and removing the source row leaves the settings form
            // dirty; save so the unsaved-changes close guard has nothing to
            // ask about when the app closes below — an unanswered dialog
            // would block the close and leak the Electron process.
            await saveSettings(app.mainWindow);

            await expect
                .poll(() => getEpgChannelCount(app.mainWindow), {
                    timeout: 20000,
                })
                .toBe(0);
        } finally {
            await closeElectronApp(app);
            await server.close();
            await epgServer.close();
        }
    });

    test('@epg @electron Refresh all queues configured sources until the active import completes', async ({
        dataDir,
    }) => {
        // Refresh preserves yesterday's programmes for catch-up. Keep both
        // imports in the same future window even when this test crosses UTC
        // midnight, so replacement is independent of archive retention.
        const fixtureTime = Date.now() + 24 * 60 * 60 * 1000;
        let refreshing = false;
        let released = false;
        let releaseFirst: (() => void) | undefined;
        const requests: string[] = [];
        const requestsBeforeRelease: string[] = [];
        const server = createServer((request, response) => {
            const first = request.url === '/first.xml';
            const source = first ? 'first' : 'second';
            let xml = createCurrentXmltvFixture(
                source,
                `${source} News`,
                `${refreshing ? 'Updated' : 'Initial'} ${source} Bulletin`,
                undefined,
                fixtureTime
            );
            response.writeHead(200, { 'Content-Type': 'application/xml' });
            if (refreshing) {
                requests.push(source);
                if (!released) requestsBeforeRelease.push(source);
                if (first) {
                    // The parser flushes 100 channels before this response
                    // finishes, giving the assertion a real SQLite barrier.
                    xml = xml.replace(
                        '<programme ',
                        Array.from(
                            { length: 99 },
                            (_, index) =>
                                `<channel id="batch-${index}"><display-name>Batch ${index}</display-name></channel>`
                        ).join('') + '<programme '
                    );
                    response.write(xml.replace('</tv>', ''));
                    releaseFirst = () => {
                        if (released) return;
                        released = true;
                        response.end('</tv>');
                    };
                    return;
                }
            }
            response.end(xml);
        });
        await new Promise<void>((resolve, reject) => {
            server.once('error', reject);
            server.listen(0, '127.0.0.1', resolve);
        });
        const address = server.address();
        if (!address || typeof address === 'string') {
            throw new Error('Expected a TCP fixture address');
        }
        const origin = `http://127.0.0.1:${address.port}`;
        const app = await launchElectronApp(dataDir);
        try {
            await openSettings(app.mainWindow);
            await openSettingsSection(app.mainWindow, 'epg');
            for (const [index, source] of ['first', 'second'].entries()) {
                await app.mainWindow
                    .getByRole('button', { name: 'Add EPG source' })
                    .click();
                await app.mainWindow
                    .locator('.epg-source-row input')
                    .nth(index)
                    .fill(`${origin}/${source}.xml`);
            }
            await watchGuideImports(app.mainWindow);
            const [first, second] = ['first', 'second'].map(
                (source) => `${origin}/${source}.xml`
            );
            const complete = { [first]: 'complete', [second]: 'complete' };
            await saveSettings(app.mainWindow);
            await expect
                .poll(() => guideImports(app.mainWindow))
                .toEqual(complete);
            expect(await getEpgChannelCount(app.mainWindow)).toBe(2);
            await observeStagedChannels(app.mainWindow);
            refreshing = true;
            await app.mainWindow
                .getByRole('button', { name: 'Refresh all', exact: true })
                .click();
            await expect
                .poll(() => stagedChannelCount(app.mainWindow))
                .toBe(100);
            expect(await getEpgChannelCount(app.mainWindow)).toBe(2);
            const previousPrograms = await app.mainWindow.evaluate(() =>
                window.electron.getChannelPrograms('first')
            );
            expect(previousPrograms.map((program) => program.title)).toEqual([
                'Initial first Bulletin',
            ]);
            expect(
                requests.filter((source) => source === 'second')
            ).toHaveLength(0);
            await expect
                .poll(() => guideImports(app.mainWindow))
                .toEqual({ [first]: 'loading', [second]: 'queued' });
            // Each source's own row says where it is.
            await expect(
                app.mainWindow.locator('app-epg-source-status .status--queued')
            ).toHaveCount(1);
            if (!releaseFirst) throw new Error('First response was not held');
            releaseFirst();
            await expect
                .poll(() => guideImports(app.mainWindow))
                .toEqual(complete);
            expect(requests).toEqual(['first', 'second']);
            // Record the ordering for the entire held interval, including
            // requests that could arrive after the earlier zero-count check.
            expect(requestsBeforeRelease).toEqual(['first']);
            for (const source of ['first', 'second']) {
                const programs = await app.mainWindow.evaluate(
                    (channel) => window.electron.getChannelPrograms(channel),
                    source
                );
                expect(programs.map((program) => program.title)).toEqual([
                    `Updated ${source} Bulletin`,
                ]);
            }
            expect(await getEpgChannelCount(app.mainWindow)).toBe(101);
        } finally {
            releaseFirst?.();
            await closeElectronApp(app);
            server.closeAllConnections();
            await new Promise<void>((resolve, reject) =>
                server.close((error) => (error ? reject(error) : resolve()))
            );
        }
    });

    test('@epg @electron clear all cancels the active import and queued sources', async ({
        dataDir,
    }) => {
        let queuedRequests = 0;
        let streamClosed = false;
        const server = createServer((request, response) => {
            response.writeHead(200, { 'Content-Type': 'application/xml' });
            if (request.url === '/queued.xml') {
                queuedRequests++;
                response.end(epgFixtureXml);
                return;
            }
            response.on('close', () => {
                streamClosed = true;
            });
            // Flush a real SQLite batch, then hold the connection open so
            // Clear All runs while the parser can still write more data.
            response.write(
                '<?xml version="1.0"?><tv>' +
                    Array.from(
                        { length: 100 },
                        (_, index) =>
                            `<channel id="active-${index}"><display-name>Active ${index}</display-name></channel>`
                    ).join('') +
                    // A closing tag is obeyed once the next one is read.
                    '<channel id="held">'
            );
        });
        await new Promise<void>((resolve, reject) => {
            server.once('error', reject);
            server.listen(0, '127.0.0.1', resolve);
        });
        const address = server.address();
        if (!address || typeof address === 'string') {
            throw new Error('Expected a TCP fixture address');
        }
        const origin = `http://127.0.0.1:${address.port}`;
        const app = await launchElectronApp(dataDir);
        let fetch: Promise<unknown> | undefined;
        try {
            await observeStagedChannels(app.mainWindow);
            fetch = app.mainWindow.evaluate(
                (urls) => window.electron.fetchEpg(urls),
                [`${origin}/active.xml`, `${origin}/queued.xml`]
            );
            // Attach a rejection handler immediately; the original promise
            // is still awaited below so a transport failure cannot pass.
            void fetch.catch(() => undefined);
            await expect
                .poll(() => stagedChannelCount(app.mainWindow), {
                    timeout: 30000,
                })
                .toBe(100);
            expect(await getEpgChannelCount(app.mainWindow)).toBe(0);
            const cleared = await app.mainWindow.evaluate(() =>
                window.electron.clearEpgData()
            );
            expect(cleared.success).toBe(true);
            await fetch;
            await expect.poll(() => streamClosed).toBe(true);
            expect(queuedRequests).toBe(0);
            expect(await getEpgChannelCount(app.mainWindow)).toBe(0);
            expect(
                await app.mainWindow.evaluate(() =>
                    window.electron.getChannelPrograms('guide-news')
                )
            ).toEqual([]);
        } finally {
            await closeElectronApp(app);
            await fetch?.catch(() => undefined);
            server.closeAllConnections();
            await new Promise<void>((resolve, reject) =>
                server.close((error) => (error ? reject(error) : resolve()))
            );
        }
    });

    test('@epg @electron removes only the saved source, preserves shared IDs and mappings, and repairs old orphan data on restart', async ({
        dataDir,
    }) => {
        test.setTimeout(120000);
        const first = await createMutableTextServer(
            createCurrentXmltvFixture(
                'shared-news',
                'Shared News',
                'Removed Bulletin'
            ),
            { contentType: 'application/xml', resourcePath: '/first.xml' }
        );
        const second = await createMutableTextServer(
            createCurrentXmltvFixture(
                'shared-news',
                'Shared News',
                'Retained Bulletin'
            ),
            { contentType: 'application/xml', resourcePath: '/second.xml' }
        );
        let app = await launchElectronApp(dataDir);
        try {
            await openSettings(app.mainWindow);
            await openSettingsSection(app.mainWindow, 'epg');
            for (const [index, url] of [
                first.resourceUrl,
                second.resourceUrl,
            ].entries()) {
                await app.mainWindow
                    .getByRole('button', { name: 'Add EPG source' })
                    .click();
                const inputs = app.mainWindow.locator('.epg-source-row input');
                await expect(inputs).toHaveCount(index + 1);
                await inputs.nth(index).fill(url);
            }
            // Both rows stand on the same columns, whatever their states say.
            await expect
                .poll(() =>
                    app.mainWindow.locator('.epg-source-row').evaluateAll(
                        (rows) =>
                            new Set(
                                rows.map((row) =>
                                    [
                                        '.mat-mdc-text-field-wrapper',
                                        '.epg-source-row__state',
                                        '.epg-source-row__actions',
                                    ]
                                        .map((part) => {
                                            const box = row
                                                .querySelector(part)
                                                ?.getBoundingClientRect();
                                            return `${box?.left} ${box?.width}`;
                                        })
                                        .join(' | ')
                                )
                            ).size
                    )
                )
                .toBe(1);
            await saveSettings(app.mainWindow);
            const programs = () =>
                app.mainWindow.evaluate(async () =>
                    (
                        await window.electron.getChannelPrograms('mapped-news')
                    ).map((p) => p.title)
                );
            await app.mainWindow.evaluate(() =>
                window.electron.setEpgMapping('mapped-news', 'shared-news')
            );
            await expect
                .poll(programs, { timeout: 30000 })
                .toEqual(['Removed Bulletin', 'Retained Bulletin']);
            await app.mainWindow
                .locator('.epg-source-row')
                .first()
                .getByTestId('epg-source-remove')
                .click();
            // A staged removal must not delete data before Save.
            expect(await programs()).toContain('Removed Bulletin');
            await saveSettings(app.mainWindow);
            await expect.poll(programs).toEqual(['Retained Bulletin']);
            await closeElectronApp(app);
            app = await launchElectronApp(dataDir);
            await expect.poll(programs).toEqual(['Retained Bulletin']);
            // Simulate a cache left by 0.23: import a source absent from settings.
            await app.mainWindow.evaluate(
                (url) => window.electron.forceFetchEpg(url),
                first.resourceUrl
            );
            await expect.poll(programs).toContain('Removed Bulletin');
            await closeElectronApp(app);
            app = await launchElectronApp(dataDir);
            await expect.poll(programs).toEqual(['Retained Bulletin']);
            await openSettings(app.mainWindow);
            await openSettingsSection(app.mainWindow, 'epg');
            await app.mainWindow.getByTestId('epg-source-remove').click();
            await saveSettings(app.mainWindow);
            await expect.poll(programs).toEqual([]);
            await expect.poll(() => getEpgChannelCount(app.mainWindow)).toBe(0);
            expect(
                await app.mainWindow.evaluate(() =>
                    window.electron.getEpgMapping('mapped-news')
                )
            ).toMatchObject({ epgChannelId: 'shared-news' });
        } finally {
            await closeElectronApp(app);
            await first.close();
            await second.close();
        }
    });

    test('@epg @electron restores the first source name and logo after removing the last metadata writer', async ({
        dataDir,
    }) => {
        const first = await createMutableTextServer(
            createCurrentXmltvFixture(
                'shared-logo',
                'First News',
                'First Bulletin',
                'https://example.com/first.png'
            ),
            { contentType: 'application/xml', resourcePath: '/first.xml' }
        );
        const second = await createMutableTextServer(
            createCurrentXmltvFixture(
                'shared-logo',
                'Second News',
                'Second Bulletin',
                'https://example.com/second.png'
            ),
            { contentType: 'application/xml', resourcePath: '/second.xml' }
        );
        let app = await launchElectronApp(dataDir);
        const metadata = () =>
            app.mainWindow.evaluate(
                async () =>
                    (
                        await window.electron.getEpgChannelMetadata([
                            'shared-logo',
                        ])
                    )['shared-logo']
            );
        try {
            await openSettings(app.mainWindow);
            await openSettingsSection(app.mainWindow, 'epg');
            for (const [index, source] of [first, second].entries()) {
                await app.mainWindow
                    .getByRole('button', { name: 'Add EPG source' })
                    .click();
                const inputs = app.mainWindow.locator('.epg-source-row input');
                await expect(inputs).toHaveCount(index + 1);
                await inputs.nth(index).fill(source.resourceUrl);
                await saveSettings(app.mainWindow);
                await expect.poll(metadata, { timeout: 30000 }).toMatchObject({
                    displayName: index === 0 ? 'First News' : 'Second News',
                    iconUrl: `https://example.com/${index === 0 ? 'first' : 'second'}.png`,
                });
            }
            await app.mainWindow
                .locator('.epg-source-row')
                .nth(1)
                .getByTestId('epg-source-remove')
                .click();
            await saveSettings(app.mainWindow);
            const firstMetadata = {
                displayName: 'First News',
                iconUrl: 'https://example.com/first.png',
            };
            await expect.poll(metadata).toMatchObject(firstMetadata);
            await closeElectronApp(app);
            app = await launchElectronApp(dataDir);
            await expect.poll(metadata).toMatchObject(firstMetadata);
            expect(
                await app.mainWindow.evaluate(async () =>
                    (
                        await window.electron.getChannelPrograms('shared-logo')
                    ).map((p) => p.title)
                )
            ).toEqual(['First Bulletin']);
        } finally {
            await closeElectronApp(app);
            await first.close();
            await second.close();
        }
    });

    test('@epg @electron imports and renders an EPG source declared by an M3U playlist header', async ({
        dataDir,
    }) => {
        test.setTimeout(90000);
        const epgServer = await createMutableTextServer(
            createCurrentXmltvFixture(
                'playlist-guide-news',
                'Playlist Guide News',
                'Playlist Scoped Bulletin'
            ),
            {
                contentType: 'application/xml; charset=utf-8',
                resourcePath: '/guides/ua/playlist-guide.xml',
            }
        );
        const detectedEpgUrls = [
            `${epgServer.origin}/guides/us/ignored.xml`,
            `${epgServer.origin}/guides/de/ignored.xml`,
            epgServer.resourceUrl,
            `${epgServer.origin}/guides/fr/ignored.xml`,
            `${epgServer.origin}/guides/uk/ignored.xml`,
            `${epgServer.origin}/guides/es/ignored.xml`,
        ];
        const playlistContent = buildM3uContent([
            {
                name: 'Playlist Guide News',
                tvgCountry: 'UA',
                tvgId: 'playlist-guide-news',
                url: 'https://example.com/live/playlist-guide-news.m3u8',
            },
        ]).replace(
            '#EXTM3U',
            `#EXTM3U x-tvg-url="${detectedEpgUrls.join(',')}"`
        );
        const playlistServer = await createMutableTextServer(playlistContent, {
            contentType: 'application/x-mpegurl; charset=utf-8',
            resourcePath: '/playlist-with-epg.m3u',
        });
        const app = await launchWithItsGuide(dataDir);

        try {
            await watchGuideImports(app.mainWindow);
            await importM3uPlaylistFromUrl(
                app.mainWindow,
                playlistServer.resourceUrl
            );

            await expect
                .poll(() => guideImports(app.mainWindow), { timeout: 30000 })
                .toEqual({ [epgServer.resourceUrl]: 'complete' });
            await expect
                .poll(() => getEpgChannelCount(app.mainWindow), {
                    timeout: 30000,
                })
                .toBeGreaterThan(0);

            await openWorkspaceSection(app.mainWindow, 'Live TV');

            const channelItem = channelItemByTitle(
                app.mainWindow,
                'Playlist Guide News'
            );
            await expect(channelItem).toBeVisible();
            // Nothing plays: the playlist shows its tiles, not the list's
            // rows (3R-ECRANS-IPTVNATOR-M3U-STALKER-F5, 19 Dec 2026).
            await expect(
                channelItem.locator('.epg-title, .channel-tile-now-title')
            ).toContainText('Playlist Scoped Bulletin', { timeout: 30000 });

            // The page opened again six minutes later, then the list its
            // channel brings as it plays: each says it from its first
            // picture. They came without, then filled
            // (5-DIRECT-M3U-REVENU-EMISSIONS-DES-LA-1RE-IMAGE-F4).
            await goToDashboard(app.mainWindow);
            await expect(channelItem).toHaveCount(0);
            await laterWithASlowGuide(app);
            const tile = await watchPaintedText(app.mainWindow, {
                items: 'app-m3u-live-tiles mat-card.grid-card--tile',
                named: 'Playlist Guide News',
                text: '.channel-tile-now-title',
            });
            const row = await watchPaintedText(app.mainWindow, {
                items: '[data-test-id="channel-item"]',
                named: 'Playlist Guide News',
                text: '.epg-title',
            });
            await openWorkspaceSection(app.mainWindow, 'Live TV');
            await expect(channelItem).toBeVisible({ timeout: 20000 });
            await app.mainWindow.screenshot({
                path: test.info().outputPath('direct-m3u-revenu.png'),
            });
            await expect.poll(tile).toEqual(['Playlist Scoped Bulletin']);
            await laterWithASlowGuide(app);
            await channelItem.click();
            await expect.poll(row).toEqual(['Playlist Scoped Bulletin']);
            await app.mainWindow.screenshot({
                path: test.info().outputPath('direct-m3u-liste.png'),
            });

            await openSettings(app.mainWindow);
            await openSettingsSection(app.mainWindow, 'epg');
            await app.mainWindow
                .getByRole('button', { name: 'Add EPG source' })
                .click();
            await app.mainWindow
                .locator('.epg-source-row input')
                .fill(epgServer.resourceUrl);
            await saveSettings(app.mainWindow);
            await app.mainWindow.getByTestId('epg-source-remove').click();
            await saveSettings(app.mainWindow);
            // The same URL still belongs to the saved M3U playlist.
            const retained = await app.mainWindow.evaluate(async () =>
                window.electron.getChannelPrograms('playlist-guide-news')
            );
            expect(retained.map((program) => program.title)).toContain(
                'Playlist Scoped Bulletin'
            );
        } finally {
            await closeElectronApp(app);
            await playlistServer.close();
            await epgServer.close();
        }
    });

    test("@epg @electron dashboard live rails find a programme that only another playlist's XMLTV carries", async ({
        dataDir,
    }) => {
        test.setTimeout(120000);
        // The reported case: the favourited channel's own playlist declares
        // no guide, Settings hold a global XMLTV that does not know it, and
        // the programme exists only in the guide a DIFFERENT playlist
        // imported. The rails searched the global scope alone and showed
        // nothing, while the "See all" row — resolved unscoped — had it.
        const otherPlaylistEpgServer = await createMutableTextServer(
            createCurrentXmltvFixture(
                'playlist-guide-news',
                'Playlist Guide News',
                'Other Playlist Bulletin'
            ),
            {
                contentType: 'application/xml; charset=utf-8',
                resourcePath: '/guides/other-playlist.xml',
            }
        );
        const globalEpgServer = await createMutableTextServer(
            createCurrentXmltvFixture(
                'global-other',
                'Global Other',
                'Global Other Bulletin'
            ),
            {
                contentType: 'application/xml; charset=utf-8',
                resourcePath: '/guides/global-guide.xml',
            }
        );
        // Declares the guide, so importing it is what puts those programmes
        // in the database under that source.
        const guideOwnerServer = await createMutableTextServer(
            buildM3uContent([
                {
                    name: 'Playlist Guide News',
                    tvgId: 'playlist-guide-news',
                    url: 'https://example.com/live/guide-owner.m3u8',
                },
            ]).replace(
                '#EXTM3U',
                `#EXTM3U x-tvg-url="${otherPlaylistEpgServer.resourceUrl}"`
            ),
            {
                contentType: 'application/x-mpegurl; charset=utf-8',
                resourcePath: '/guide-owner.m3u',
            }
        );
        // Carries the same XMLTV id under its own display name and declares
        // no guide at all — the playlist the dashboard card comes from.
        const guidelessServer = await createMutableTextServer(
            buildM3uContent([
                {
                    name: 'Mirror News',
                    tvgId: 'playlist-guide-news',
                    url: 'https://example.com/live/mirror-news.m3u8',
                },
            ]),
            {
                contentType: 'application/x-mpegurl; charset=utf-8',
                resourcePath: '/guideless.m3u',
            }
        );
        const app = await launchWithItsGuide(dataDir);

        try {
            await watchGuideImports(app.mainWindow);
            await importM3uPlaylistFromUrl(
                app.mainWindow,
                guideOwnerServer.resourceUrl
            );
            await expect
                .poll(() => guideImports(app.mainWindow), { timeout: 30000 })
                .toEqual({ [otherPlaylistEpgServer.resourceUrl]: 'complete' });

            await openSettings(app.mainWindow);
            await openSettingsSection(app.mainWindow, 'epg');
            await app.mainWindow
                .getByRole('button', { name: 'Add EPG source' })
                .click();
            await app.mainWindow
                .locator('.epg-source-row input')
                .first()
                .fill(globalEpgServer.resourceUrl);
            await saveSettings(app.mainWindow);
            await expect
                .poll(() => getEpgChannelCount(app.mainWindow), {
                    timeout: 30000,
                })
                .toBe(2);

            await importM3uPlaylistFromUrl(
                app.mainWindow,
                guidelessServer.resourceUrl
            );

            await openWorkspaceSection(app.mainWindow, 'Live TV');
            const channelItem = channelItemByTitle(
                app.mainWindow,
                'Mirror News'
            );
            await expect(channelItem).toBeVisible({ timeout: 20000 });
            await channelItem.hover();
            const star = channelItem.locator(CHANNEL_STAR).first();
            await star.click();
            // Said on the star itself, on a tile as on a row.
            await expect(star).toHaveAttribute('aria-pressed', 'true');

            await goToDashboard(app.mainWindow);
            const card = app.mainWindow
                .locator('[data-test-id="dashboard-live-favorites-rail-card"]')
                .filter({ hasText: 'Mirror News' })
                .first();
            await expect(card).toBeVisible({ timeout: 20000 });
            await expect(card.locator('.rail__channel-now')).toContainText(
                'Other Playlist Bulletin',
                { timeout: 30000 }
            );

            // The page opened again: the card says it from its first picture.
            // It came without, then filled
            // (5-ACCUEIL-M3U-EN-COURS-DES-LA-1RE-IMAGE-F4).
            await openWorkspaceSection(app.mainWindow, 'Live TV');
            await expect(card).toHaveCount(0);
            await laterWithASlowGuide(app);
            const said = await watchPaintedText(app.mainWindow, {
                items: '[data-test-id="dashboard-live-favorites-rail-card"]',
                named: 'Mirror News',
                text: '.rail__channel-now',
            });
            await goToDashboard(app.mainWindow);
            await expect(card).toBeVisible({ timeout: 20000 });
            await app.mainWindow.screenshot({
                path: test.info().outputPath('accueil-chaine-emission.png'),
            });
            await expect.poll(said).toEqual(['Other Playlist Bulletin']);
        } finally {
            await closeElectronApp(app);
            await guidelessServer.close();
            await guideOwnerServer.close();
            await otherPlaylistEpgServer.close();
            await globalEpgServer.close();
        }
    });

    test('@epg @electron uses the XMLTV channel icon as a fallback when the playlist has no tvg-logo', async ({
        dataDir,
    }) => {
        const playlistServer = await createMutableTextServer(
            buildM3uContent([
                {
                    name: 'Guide News Live',
                    tvgId: 'guide-news',
                    url: 'https://example.com/live/guide-news.m3u8',
                },
            ]),
            {
                contentType: 'application/x-mpegurl; charset=utf-8',
                resourcePath: '/playlist.m3u',
            }
        );
        const epgServer = await createMutableTextServer(
            `<?xml version="1.0" encoding="UTF-8"?>
<tv>
  <channel id="guide-news">
    <display-name>Guide News Live</display-name>
    <icon src="${fallbackLogoDataUrl}"/>
  </channel>
  <programme start="20260328070000 +0000" stop="20260328080000 +0000" channel="guide-news">
    <title>Guide Bulletin</title>
    <desc>EPG logo fallback test.</desc>
  </programme>
</tv>
`,
            {
                contentType: 'application/xml; charset=utf-8',
                resourcePath: '/guide.xml',
            }
        );
        const app = await launchWithItsGuide(dataDir);

        try {
            await importM3uPlaylistFromUrl(
                app.mainWindow,
                playlistServer.resourceUrl
            );
            // The add dialog closes before the imported playlist becomes active.
            await waitForM3uCatalog(app.mainWindow);

            await openSettings(app.mainWindow);
            await openSettingsSection(app.mainWindow, 'epg');
            await app.mainWindow
                .getByRole('button', { name: 'Add EPG source' })
                .click();
            await app.mainWindow
                .locator('.epg-source-row input')
                .first()
                .fill(epgServer.resourceUrl);
            await app.mainWindow.getByTestId('epg-source-refresh').click();

            await expect
                .poll(() => getEpgChannelCount(app.mainWindow), {
                    timeout: 30000,
                })
                .toBeGreaterThan(0);

            // The added source is still only staged in the form — leaving
            // settings without saving would surface the unsaved-changes
            // dialog and block the navigation below.
            await saveSettings(app.mainWindow);

            await openWorkspaceSection(app.mainWindow, 'Live TV');

            const channelItem = channelItemByTitle(
                app.mainWindow,
                'Guide News Live'
            );
            await expect(channelItem).toBeVisible();
            // On the playlist's tiles, as nothing plays; the row's own logo is
            // read once the channel plays.
            await expect(
                channelItem.locator('.channel-tile-logo img')
            ).toHaveAttribute('src', fallbackLogoDataUrl);
            await expect(
                channelItem.getByTestId('channel-tile-initials')
            ).toHaveCount(0);

            // The page opened again never shows the channel's letters: they
            // came first, at each visit (5-DIRECT-M3U-REVENU-LOGOS-DU-GUIDE-F4).
            await goToDashboard(app.mainWindow);
            await expect(channelItem).toHaveCount(0);
            await laterWithASlowGuide(app);
            const letters = await watchPaintedText(app.mainWindow, {
                items: 'app-m3u-live-tiles mat-card.grid-card--tile',
                named: 'Guide News Live',
                text: '[data-test-id="channel-tile-initials"]',
            });
            await openWorkspaceSection(app.mainWindow, 'Live TV');
            await expect(channelItem).toBeVisible();
            await app.mainWindow.screenshot({
                path: test.info().outputPath('direct-m3u-logo.png'),
            });
            await expect.poll(letters).toEqual(['']);
        } finally {
            await closeElectronApp(app);
            await playlistServer.close();
            await epgServer.close();
        }
    });
});

async function getEpgChannelCount(page: Page): Promise<number> {
    return page.evaluate(async () => {
        const result = await window.electron?.getEpgChannels?.();
        return Array.isArray(result?.channels) ? result.channels.length : 0;
    });
}

// Progress confirms a real staging batch without exposing unpublished channels.
async function observeStagedChannels(page: Page): Promise<void> {
    await page.evaluate(() => {
        document.documentElement.dataset['stagedChannels'] = '0';
        window.electron.onEpgProgress?.((progress) => {
            if (progress.status === 'loading' && progress.stats) {
                document.documentElement.dataset['stagedChannels'] = String(
                    progress.stats.totalChannels
                );
            }
        });
    });
}

async function stagedChannelCount(page: Page): Promise<number> {
    return page.evaluate(() =>
        Number(document.documentElement.dataset['stagedChannels'] ?? 0)
    );
}
