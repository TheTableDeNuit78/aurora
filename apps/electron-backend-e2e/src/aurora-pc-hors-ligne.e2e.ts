import { createServer, request } from 'node:http';
import type { Socket } from 'node:net';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// 3R-PC-BANDEAU-HORS-LIGNE-F5 (the 5th window, 11 Dec 2026; the phone's
// 3R-TEL-BANDEAU-HORS-LIGNE-F5 and RESTE-APRES-RETOUR-F5, seen on the
// captures of 3R-FICHE-HORS-LIGNE-F5 — Hugo, 10 Dec 2026 at 20:54:
// « impossible de charger cette fiche. C'est quand je n'ai pas de connexion »).
// On the PC without any network, a film's card said « Your provider is not
// answering » in its toast, next to the sheet's « No Internet connection »:
// two reasons for one outage. The toast says the connection now, as the sheet
// and the phone do — and goes with the answer that brings the sheet back,
// rather than staying up to 5 s next to it.
// ---------------------------------------------------------------------------

/** The toast's own life (MatSnackBar `duration`), never reached when it goes with the answer. */
const TOAST_LIFE_MS = 5_000;

/** A film's name in a sheet's answer, read as sent (compressed or not). */
function sheetName(raw: Buffer, encoding: string): string | undefined {
    try {
        const body = encoding.includes('gzip')
            ? gunzipSync(raw)
            : encoding.includes('br')
              ? brotliDecompressSync(raw)
              : encoding.includes('deflate')
                ? inflateSync(raw)
                : raw;
        const sheet = JSON.parse(body.toString('utf8'));
        return sheet?.movie_data?.name ?? sheet?.info?.name;
    } catch {
        return undefined;
    }
}

/**
 * The provider: the mock Xtream server behind a port of its own. `cut()`
 * shuts it — every connection refused, as when the PC's network is gone —
 * and `restore()` opens the same port again. `sheetsSent`: the names of the
 * films whose sheet it sent in full.
 */
async function providerServer(target: string) {
    const sockets = new Set<Socket>();
    const sheetsSent = new Set<string>();
    const server = createServer((req, res) => {
        const url = new URL(req.url ?? '/', target);
        const upstream = request(
            url,
            {
                method: req.method,
                headers: { ...req.headers, host: url.host },
            },
            (answer) => {
                res.writeHead(answer.statusCode ?? 502, answer.headers);
                if (url.searchParams.get('action') === 'get_vod_info') {
                    const chunks: Buffer[] = [];
                    answer.on('data', (chunk: Buffer) => chunks.push(chunk));
                    answer.on('end', () => {
                        const name = sheetName(
                            Buffer.concat(chunks),
                            String(answer.headers['content-encoding'] ?? '')
                        );
                        if (name) sheetsSent.add(name);
                    });
                }
                answer.pipe(res);
            }
        );
        upstream.on('error', () => {
            if (!res.headersSent) res.writeHead(502);
            res.end();
        });
        req.pipe(upstream);
    });
    server.on('connection', (socket) => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', () => resolve())
    );
    const address = server.address();
    if (!address || typeof address === 'string') {
        throw new Error('The provider has no port.');
    }
    const port = address.port;
    let open = true;
    const cut = () =>
        new Promise<void>((resolve) => {
            if (!open) return resolve();
            open = false;
            server.close(() => resolve());
            for (const socket of sockets) socket.destroy();
        });
    return {
        url: `http://127.0.0.1:${port}`,
        sheetsSent: sheetsSent as ReadonlySet<string>,
        cut,
        restore: () =>
            new Promise<void>((resolve, reject) => {
                if (open) return resolve();
                server.once('error', reject);
                server.listen(port, '127.0.0.1', () => {
                    open = true;
                    server.off('error', reject);
                    resolve();
                });
            }),
        close: cut,
    };
}

/** Chromium's offline mode: the page sees it, `online` fires when it ends. */
async function setNetwork(page: Page, online: boolean): Promise<void> {
    await page.context().setOffline(!online);
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(online);
}

/**
 * From now on, in the page's own clock: when the first toast showed and when
 * none was left, when the sheet's failure line showed and when it went — and
 * every toast's text, each sentence once (a new toast replaces the last).
 */
const watchPage = (page: Page) =>
    page.evaluate(() => {
        const seen = {
            toastShown: 0,
            toastGone: 0,
            lineShown: 0,
            lineGone: 0,
            texts: [] as string[],
        };
        (window as unknown as { seen: typeof seen }).seen = seen;
        new MutationObserver(() => {
            const now = performance.now();
            const toasts = document.querySelectorAll('mat-snack-bar-container');
            if (toasts.length && !seen.toastShown) seen.toastShown = now;
            if (!toasts.length && seen.toastShown && !seen.toastGone)
                seen.toastGone = now;
            for (const toast of toasts) {
                const text = toast.textContent?.replace(/\s+/g, ' ').trim();
                if (text && !seen.texts.includes(text)) seen.texts.push(text);
            }
            const line = document.querySelector(
                '[data-testid="vod-detail-failure"]'
            );
            if (line && !seen.lineShown) seen.lineShown = now;
            if (!line && seen.lineShown && !seen.lineGone) seen.lineGone = now;
        }).observe(document.body, {
            childList: true,
            subtree: true,
            characterData: true,
        });
    });

type Seen = {
    toastShown: number;
    toastGone: number;
    lineShown: number;
    lineGone: number;
    texts: string[];
};

const seenSoFar = (page: Page) =>
    page.evaluate(() => (window as unknown as { seen: Seen }).seen);

/**
 * The first of the grid's first 12 cards whose sheet the provider never sent:
 * the app cannot hold it. The app reads some sheets ahead on its own — the 4th
 * card's, before the film tab was even ready (the provider's log, 11 Dec 2026:
 * notes/fenetre-5-bandeau-b/pc-hors-ligne/diag-requetes-*.json) — and opened,
 * such a card shows its whole sheet, offline as online.
 */
async function cardNeverSent(
    cards: Locator,
    sent: ReadonlySet<string>
): Promise<Locator> {
    const count = Math.min(await cards.count(), 12);
    for (let i = 0; i < count; i++) {
        const label = (await cards.nth(i).getAttribute('aria-label')) ?? '';
        if (label && ![...sent].some((name) => label.startsWith(name))) {
            return cards.nth(i);
        }
    }
    throw new Error(`Each card's sheet was sent: ${[...sent].join(' ; ')}`);
}

/**
 * Aurora on the film tab with its provider behind `provider`; then the
 * provider cut and the PC offline, and a card whose sheet never came —
 * never hovered, never read ahead — opened. Its toast is captured as soon as
 * it shows, whatever the code: on the old one, the same capture is the
 * « before » (C495 C).
 */
async function openOffline(
    page: Page,
    provider: Awaited<ReturnType<typeof providerServer>>,
    capture: string
): Promise<Locator> {
    const cards = page
        .locator('app-grid-list.category-content-grid--showcase')
        .locator('mat-card');
    const toast = page.locator('mat-snack-bar-container');
    await page.setViewportSize({ width: 1600, height: 900 });
    await addXtreamPortal(page, { serverUrl: provider.url });
    await waitForXtreamWorkspaceReady(page);
    await page.getByTestId('bar-tab-movies').click();
    await expect(cards.nth(3)).toBeVisible({ timeout: 30_000 });
    await expect(toast).toBeHidden();
    // The pointer off the cards: hovering asks a card's sheet ahead
    // (`sheet-prefetch.directive.ts`).
    await page.mouse.move(1, 1);

    await provider.cut();
    await setNetwork(page, false);
    // Chosen once the provider is cut: no sheet can come after.
    const card = await cardNeverSent(cards, provider.sheetsSent);
    await watchPage(page);
    await card.click();
    await expect(toast).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: test.info().outputPath(capture) });
    return toast;
}

test.describe('Aurora: the PC without any network — the toast says so, and goes with the sheet that comes back (3R-PC-BANDEAU-HORS-LIGNE-F5)', () => {
    test('a film’s card opened offline: the toast says no Internet connection, never the provider', async ({
        dataDir,
        request: api,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(api, ['xtream']);
        const provider = await providerServer(xtreamMockServer);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            const toast = await openOffline(
                page,
                provider,
                'bandeau-pc-hors-ligne.png'
            );
            await expect(toast).toContainText(
                'No Internet connection: try again once it is back.'
            );
            await expect(toast).not.toContainText('provider');
            // The sheet says the same (detail-failure-cause.ts).
            await expect(
                page.locator('[data-testid="vod-detail-failure-text"]')
            ).toContainText('No Internet connection', { timeout: 30_000 });
            // Every toast of the card's failed requests, the same sentence.
            await expect(toast).toHaveCount(0, { timeout: 30_000 });
            const { texts } = await seenSoFar(page);
            test.info().annotations.push({
                type: 'toasts',
                description: JSON.stringify(texts),
            });
            expect(texts.length).toBeGreaterThan(0);
            for (const text of texts) {
                expect(text).toContain('No Internet connection');
                expect(text).not.toMatch(
                    /provider|Xtream request failed|XTREAM_REQUEST|127\.0\.0\.1/
                );
            }
        } finally {
            await setNetwork(page, true).catch(() => undefined);
            await closeElectronApp(app);
            await provider.close();
        }
    });

    test('the network back: the toast goes with the sheet that came back, not 5 s later', async ({
        dataDir,
        request: api,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(api, ['xtream']);
        const provider = await providerServer(xtreamMockServer);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await openOffline(page, provider, 'bandeau-pc-avant-retour.png');
            await expect(
                page.locator('[data-testid="vod-detail-failure"]')
            ).toBeVisible({ timeout: 15_000 });

            await provider.restore();
            await setNetwork(page, true);
            await expect(
                page.locator('[data-testid="vod-detail-failure"]')
            ).toHaveCount(0, { timeout: 20_000 });
            await expect
                .poll(async () => (await seenSoFar(page)).toastGone, {
                    timeout: 10_000,
                })
                .toBeGreaterThan(0);
            const seen = await seenSoFar(page);
            test.info().annotations.push({
                type: 'times-ms',
                description: JSON.stringify(seen),
            });
            // No false green: the sheet came back while the toast still had
            // time to live — on the old code, it would have stayed.
            expect(
                seen.lineGone - seen.toastShown,
                'the sheet back before the toast’s own end'
            ).toBeLessThan(TOAST_LIFE_MS - 1_000);
            // The toast went with the answer, not by its own time.
            expect(seen.toastGone - seen.toastShown).toBeLessThan(
                TOAST_LIFE_MS - 500
            );
            expect(Math.abs(seen.toastGone - seen.lineGone)).toBeLessThan(
                1_500
            );
            await page.screenshot({
                path: test
                    .info()
                    .outputPath('fiche-pc-revenue-sans-bandeau.png'),
            });
        } finally {
            await setNetwork(page, true).catch(() => undefined);
            await closeElectronApp(app);
            await provider.close();
        }
    });
});
