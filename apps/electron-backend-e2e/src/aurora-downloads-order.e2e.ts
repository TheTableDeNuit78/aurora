import { mkdirSync } from 'fs';
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import { join } from 'path';
import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    clickFirstGridListCard,
    closeElectronApp,
    expect,
    launchElectronApp,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { startDownload } from './downloads.e2e-support';
import { openDownloads } from './workspace-bar.helpers';

// 4-22, monter ou descendre un téléchargement (Hugo, 9 Dec 2026 at 20:29:
// « Ordonner la file des téléchargements, ouais. Et quand je mets un premier,
// il se télécharge avant le deuxième. »; C553 A, A, A, validated on 15 Dec
// 2026 at 22:10): ↑ ↓ on each waiting line, « Download first » starts it at
// once — the running one steps aside and resumes where it was —, the order
// survives a restart; a server that cannot resume is never cut. 4-40 (idea
// 40): the one a restart cut off starts again on its own, where it was; one
// paused by hand stays paused. The one cut off is known for his own by the
// next Aurora (DEFAUT-COMPTE-PLEIN-TELECHARGEMENT-PUIS-REOUVERT).

const ETAG = '"e2e-order-etag"';

interface OrderServerRequest {
    ifRange?: string;
    path: string;
    range?: string;
}

/**
 * Every path serves the same payload slowly (16 KiB, then 2 KiB a tick), so
 * a download stays running for tens of seconds; with `resumable`, the full
 * response says `Accept-Ranges: bytes` and a Range request gets the rest at
 * once (206).
 */
async function createOrderServer(resumable: boolean) {
    const payload = Buffer.from(
        Array.from({ length: 96 * 1024 }, (_, index) =>
            String(index % 10)
        ).join('')
    );
    const requests: OrderServerRequest[] = [];
    const server = createServer((req, res) => {
        const range = req.headers.range;
        const ifRange = req.headers['if-range'];
        requests.push({
            ifRange: typeof ifRange === 'string' ? ifRange : undefined,
            path: req.url ?? '',
            range: typeof range === 'string' ? range : undefined,
        });
        const offset = Number(/^bytes=(\d+)-$/.exec(range ?? '')?.[1]);
        if (resumable && Number.isFinite(offset)) {
            res.writeHead(206, {
                'Accept-Ranges': 'bytes',
                'Content-Length': payload.length - offset,
                'Content-Range': `bytes ${offset}-${payload.length - 1}/${payload.length}`,
                'Content-Type': 'video/mp4',
                ETag: ETAG,
            });
            res.end(payload.subarray(offset));
            return;
        }
        res.writeHead(200, {
            ...(resumable ? { 'Accept-Ranges': 'bytes', ETag: ETAG } : {}),
            'Content-Length': payload.length,
            'Content-Type': 'video/mp4',
        });
        let sent = 16 * 1024;
        res.write(payload.subarray(0, sent));
        const timer = setInterval(() => {
            if (sent >= payload.length) {
                clearInterval(timer);
                res.end();
                return;
            }
            res.write(payload.subarray(sent, sent + 2 * 1024));
            sent += 2 * 1024;
        }, 1000);
        res.on('close', () => clearInterval(timer));
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const { port } = server.address() as AddressInfo;
    return {
        close: () =>
            new Promise<void>((resolve) => {
                server.closeAllConnections();
                server.close(() => resolve());
            }),
        requests,
        url: (name: string) => `http://127.0.0.1:${port}/media/${name}.mp4`,
    };
}

async function openDownloadsPage(page: Page): Promise<void> {
    await openDownloads(page);
    await page.waitForURL(/\/workspace\/downloads(?:\?.*)?$/);
}

async function getPlaylistId(page: Page, title: string): Promise<string> {
    const playlists = await page.evaluate(
        async () => (await window.electron?.dbGetAppPlaylistMetas?.()) ?? []
    );
    const playlist = playlists.find((entry) => entry.title === title);
    expect(playlist, `playlist "${title}" should exist`).toBeDefined();
    return playlist?._id ?? '';
}

async function useDownloadsFolder(
    app: Awaited<ReturnType<typeof launchElectronApp>>,
    folder: string
): Promise<void> {
    mkdirSync(folder, { recursive: true });
    await app.electronApp.evaluate(({ dialog }, target) => {
        dialog.showOpenDialog = async () =>
            ({
                canceled: false,
                filePaths: [target],
            }) as Awaited<ReturnType<typeof dialog.showOpenDialog>>;
    }, folder);
    await app.mainWindow.getByRole('button', { name: 'Change Folder' }).click();
    await expect(app.mainWindow.getByTestId('downloads-folder')).toContainText(
        folder.split(/[\\/]/).pop() ?? ''
    );
}

/** The titles of « In progress », top to bottom. */
async function activeTitles(page: Page): Promise<string[]> {
    return page
        .getByTestId('downloads-active-section')
        .locator('[role="listitem"]')
        .evaluateAll((rows) =>
            rows.map(
                (row) =>
                    row
                        .querySelector('.download-queue__title')
                        ?.textContent?.trim() ?? ''
            )
        );
}

function row(page: Page, id: number) {
    return page.getByTestId(`download-queue-item-${id}`);
}

async function expectStatus(page: Page, id: number, status: string) {
    await expect(
        row(page, id).locator('.download-queue__status')
    ).toContainText(status, { timeout: 20000 });
}

/** The row's status as the main process keeps it. */
async function storedStatus(page: Page, id: number): Promise<string | null> {
    return page.evaluate(
        async (downloadId) =>
            (await window.electron?.downloadsGet?.(downloadId))?.status ?? null,
        id
    );
}

/**
 * A film's page: what counts his streams (« Compte plein ») is made with the
 * first one — or 30 s after the launch, never in these runs.
 */
async function openAFilm(page: Page): Promise<void> {
    await openWorkspaceSection(page, 'Movies');
    await clickFirstGridListCard(page);
    await expect(page.locator('app-portal-detail-shell')).toBeVisible({
        timeout: 20000,
    });
}

/** The streams the next Aurora takes for his own. */
async function streamsOnDisk(page: Page): Promise<unknown> {
    return page.evaluate(() =>
        JSON.parse(localStorage.getItem('aurora-stopped-streams') ?? '[]')
    );
}

async function downloadFirst(page: Page, id: number, title: string) {
    await row(page, id)
        .getByRole('button', { name: `More actions for ${title}` })
        .click();
    await page
        .getByRole('menuitem', { name: `Download ${title} first` })
        .click();
}

test.describe('Electron download queue order (4-22)', () => {
    test('@downloads @electron moves waiting downloads, puts one first at once, starts the one a restart cut off again on its own, and never cuts a download whose server cannot resume', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(150_000);
        await resetMockServers(request, ['xtream']);
        const server = await createOrderServer(true);
        const plainServer = await createOrderServer(false);
        let app = await launchElectronApp(dataDir);

        try {
            await addXtreamPortal(app.mainWindow, {
                name: 'Order Portal',
                username: 'user1',
                password: 'pass1',
            });
            await waitForXtreamWorkspaceReady(app.mainWindow);
            await openDownloadsPage(app.mainWindow);
            const downloadsDir = join(dataDir, 'e2e-order-downloads');
            await useDownloadsFolder(app, downloadsDir);
            const playlistId = await getPlaylistId(
                app.mainWindow,
                'Order Portal'
            );
            const startFrom =
                (from: typeof server) => (title: string, xtreamId: number) =>
                    startDownload(app.mainWindow, {
                        contentType: 'vod',
                        downloadFolder: downloadsDir,
                        playlistId,
                        title,
                        url: from.url(title.replace(/\s+/g, '-')),
                        xtreamId,
                    });
            const start = startFrom(server);
            const startPlain = startFrom(plainServer);

            const a = await start('Order A', 4221);
            await expectStatus(app.mainWindow, a, 'Downloading');
            const b = await start('Order B', 4222);
            const c = await start('Order C', 4223);
            await expectStatus(app.mainWindow, c, 'Queued');
            await expect
                .poll(() => activeTitles(app.mainWindow))
                .toEqual(['Order A', 'Order B', 'Order C']);
            await app.mainWindow.screenshot({
                animations: 'disabled',
                path: test.info().outputPath('4-22-ORDRE-apres.png'),
            });

            // The running line has no arrows; the last waiting one cannot go
            // lower.
            await expect(
                row(app.mainWindow, a).locator('[data-test-action="move-up"]')
            ).toHaveCount(0);
            await expect(
                row(app.mainWindow, c).getByRole('button', {
                    name: 'Move Order C down the queue',
                })
            ).toBeDisabled();

            // ↓ on B, then ↑ on B: the list follows, the running one stays.
            await row(app.mainWindow, b)
                .getByRole('button', { name: 'Move Order B down the queue' })
                .click();
            await expect
                .poll(() => activeTitles(app.mainWindow))
                .toEqual(['Order A', 'Order C', 'Order B']);
            await row(app.mainWindow, b)
                .getByRole('button', { name: 'Move Order B up the queue' })
                .click();
            await expect
                .poll(() => activeTitles(app.mainWindow))
                .toEqual(['Order A', 'Order B', 'Order C']);

            // « Download first » on C: C starts now, A steps aside just
            // behind it.
            await downloadFirst(app.mainWindow, c, 'Order C');
            await expectStatus(app.mainWindow, c, 'Downloading');
            await expectStatus(app.mainWindow, a, 'Queued');
            await expect
                .poll(() => activeTitles(app.mainWindow))
                .toEqual(['Order C', 'Order A', 'Order B']);
            expect(
                server.requests.some((entry) =>
                    entry.path.endsWith('/Order-C.mp4')
                )
            ).toBe(true);

            // C paused: A comes back where it was, by Range and If-Range.
            await row(app.mainWindow, c)
                .getByRole('button', { name: 'Pause Order C' })
                .click();
            await expectStatus(app.mainWindow, c, 'Paused');
            await expect
                .poll(
                    () =>
                        server.requests.filter(
                            (entry) =>
                                entry.path.endsWith('/Order-A.mp4') &&
                                entry.range
                        ).length,
                    { timeout: 20000 }
                )
                .toBe(1);
            const resumed = server.requests.find(
                (entry) => entry.path.endsWith('/Order-A.mp4') && entry.range
            );
            expect(resumed?.range).toMatch(/^bytes=[1-9]\d*-$/);
            expect(resumed?.ifRange).toBe(ETAG);

            // A finishes (the rest came at once); B, next in line, runs
            // ahead of the paused C. Aurora closes while B runs.
            await expect
                .poll(() => activeTitles(app.mainWindow), { timeout: 20000 })
                .toEqual(['Order B', 'Order C']);
            await expectStatus(app.mainWindow, b, 'Downloading');
            const bRanges = () =>
                server.requests.filter(
                    (entry) =>
                        entry.path.endsWith('/Order-B.mp4') && entry.range
                );
            expect(bRanges()).toHaveLength(0);
            await openAFilm(app.mainWindow);
            const [aStopped, bStopped] = ['Order-A', 'Order-B'].map((name) => ({
                url: server.url(name),
                at: expect.any(Number),
            }));
            // A was done before that first page: it counts too.
            await expect
                .poll(() => streamsOnDisk(app.mainWindow))
                .toEqual([
                    { ...aStopped, download: 'ended' },
                    { ...bStopped, download: 'running' },
                ]);

            await closeElectronApp(app);
            app = await launchElectronApp(dataDir);
            // 4-40: B, cut off by the restart, starts again with no click,
            // where it was (Range, If-Range); before, it came back paused.
            await expect
                .poll(() => bRanges().length, { timeout: 20000 })
                .toBe(1);
            expect(bRanges()[0]?.range).toMatch(/^bytes=[1-9]\d*-$/);
            expect(bRanges()[0]?.ifRange).toBe(ETAG);
            await expect
                .poll(() => storedStatus(app.mainWindow, b), {
                    timeout: 20000,
                })
                .toBe('completed');
            // C, paused by hand, stays paused: never started again.
            expect(await storedStatus(app.mainWindow, c)).toBe('paused');
            // The B Aurora closed on: a stop of his, not another device's
            // (B's own end, a moment ago, may be there as well).
            await openAFilm(app.mainWindow);
            await expect
                .poll(() => streamsOnDisk(app.mainWindow))
                .toEqual(expect.arrayContaining([aStopped, bStopped]));
            await openDownloadsPage(app.mainWindow);
            await expectStatus(app.mainWindow, c, 'Paused');
            await expect
                .poll(() => activeTitles(app.mainWindow))
                .toEqual(['Order C']);
            expect(
                server.requests.filter(
                    (entry) =>
                        entry.path.endsWith('/Order-C.mp4') && entry.range
                )
            ).toHaveLength(0);

            // C leaves the list: the next queue starts empty.
            await row(app.mainWindow, c)
                .getByRole('button', { name: 'More actions for Order C' })
                .click();
            await app.mainWindow
                .getByRole('menuitem', { name: 'Remove Order C from manager' })
                .click();
            await app.mainWindow
                .getByRole('button', {
                    name: 'Remove from manager',
                    exact: true,
                })
                .click();
            await expect(row(app.mainWindow, c)).toHaveCount(0);

            // A server that cannot resume: its download is never cut, and
            // the one put first says it waits.
            const plainA = await startPlain('Plain A', 4231);
            await expectStatus(app.mainWindow, plainA, 'Downloading');
            const plainB = await startPlain('Plain B', 4232);
            const plainC = await startPlain('Plain C', 4233);
            await expectStatus(app.mainWindow, plainC, 'Queued');

            await downloadFirst(app.mainWindow, plainC, 'Plain C');
            await expect(
                row(app.mainWindow, plainC).getByTestId('download-waits-behind')
            ).toContainText('Plain A');
            await app.mainWindow.screenshot({
                animations: 'disabled',
                path: test.info().outputPath('4-22-ATTEND-apres.png'),
            });
            await expect
                .poll(() => activeTitles(app.mainWindow))
                .toEqual(['Plain A', 'Plain C', 'Plain B']);
            // A is never cut: one request, still running.
            await expectStatus(app.mainWindow, plainA, 'Downloading');
            expect(
                plainServer.requests.filter((entry) =>
                    entry.path.endsWith('/Plain-A.mp4')
                )
            ).toHaveLength(1);

            // A stops: C, first in line, starts — and its note goes.
            await row(app.mainWindow, plainA)
                .getByRole('button', { name: 'Pause Plain A' })
                .click();
            await expectStatus(app.mainWindow, plainC, 'Downloading');
            await expectStatus(app.mainWindow, plainB, 'Queued');
            await expect(
                row(app.mainWindow, plainC).getByTestId('download-waits-behind')
            ).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
            await server.close();
            await plainServer.close();
        }
    });
});
