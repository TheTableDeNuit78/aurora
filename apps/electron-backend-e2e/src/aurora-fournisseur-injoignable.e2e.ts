import { createServer, request } from 'node:http';
import type { Socket } from 'node:net';
import type { Locator, Page } from '@playwright/test';
import {
    addStalkerPortal,
    addXtreamPortal,
    closeElectronApp,
    defaultXtreamPassword,
    defaultXtreamUsername,
    expect,
    launchElectronApp,
    resetMockServers,
    stalkerMockServer,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// 3R-PC-REPRENDRE-CONTENEUR-F5 (Hugo, 10 Dec 2026 at 02:01: Prison Break
// S01E11, « conteneur pas pris en charge … MPV, VLC ou IINA »; 02:24: « j'ai
// le meme probleme sur pc quand je fais juste reprendre »). His provider
// refused every connection that night (ECONNREFUSED from 03:00 to 03:59,
// lecteur-mkv/guet.txt), and the player blamed the file. A title that fails
// before its first picture is asked again by the host (C425 B): a server that
// lets no connection in is the cause, and the player says so — never the
// file, never MPV or VLC, which would get nothing more — and the title gets
// no ⚠ (the provider is down, not the title).
// ---------------------------------------------------------------------------

/**
 * 3R-DELAI-INJOIGNABLE-11S-F4 (the 4th window, 10 Dec 2026): from the click
 * on « Lire » to the provider's word. The failed title's ask waited for the
 * hold « Compte plein » keeps 10 s after a start — the word at 10.06 s in the
 * exe (3 runs), the player's failure at 0.2 s —; a start whose player failed
 * now lets it go. Well below that hold, with room for a loaded machine and
 * Playwright's polling.
 */
const PROVIDER_WORD_WITHIN_MS = 6_000;

/** How many titles the app has listed as muted, all accounts together. */
const mutedListed = () =>
    Object.keys(localStorage)
        .filter((key) => key.startsWith('aurora-muted-titles-'))
        .map(
            (key) =>
                (JSON.parse(localStorage.getItem(key) ?? '[]') as unknown[])
                    .length
        )
        .reduce((sum, length) => sum + length, 0);

/**
 * The provider: the mock Xtream server behind a port of its own, which
 * `close()` shuts for good — every connection then refused, as Hugo's was
 * from 03:00 to 03:59 — and `failStreams()` turns into what it answered after:
 * every film and episode « 200 », text/html, « FAILED TO CONNECT »
 * (lecteur-mkv/corps-0413.txt), its catalogue still served. `stall()`
 * (3R-BANDEAU-STALKER-DELAI-F4): a portal that drags — each request let in,
 * never answered, until the request runs out of time. `failSheets(status)`
 * (3R-PC-XTREAM-5XX-DIT-CONNEXION-F5): a panel that answers a film's sheet
 * (`get_vod_info`) with an error status, its catalogue still served.
 */
async function providerServer(target: string) {
    const sockets = new Set<Socket>();
    let streamsFail = false;
    let stalled = false;
    let sheetsFailWith: number | null = null;
    const server = createServer((req, res) => {
        if (stalled) return;
        const url = new URL(req.url ?? '/', target);
        if (
            sheetsFailWith !== null &&
            url.searchParams.get('action') === 'get_vod_info'
        ) {
            res.writeHead(sheetsFailWith, {
                'Content-Type': 'text/html; charset=UTF-8',
            });
            res.end('Service Unavailable');
            return;
        }
        if (streamsFail && /^\/(movie|series)\//.test(url.pathname)) {
            res.writeHead(200, {
                'Content-Type': 'text/html; charset=UTF-8',
                'Access-Control-Allow-Origin': '*',
            });
            res.end('FAILED TO CONNECT');
            return;
        }
        const upstream = request(
            url,
            {
                method: req.method,
                headers: { ...req.headers, host: url.host },
            },
            (answer) => {
                res.writeHead(answer.statusCode ?? 502, answer.headers);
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
    let open = true;
    return {
        url: `http://127.0.0.1:${address.port}`,
        failStreams: () => {
            streamsFail = true;
        },
        stall: () => {
            stalled = true;
        },
        failSheets: (status: number) => {
            sheetsFailWith = status;
        },
        close: () =>
            new Promise<void>((resolve) => {
                if (!open) return resolve();
                open = false;
                server.close(() => resolve());
                for (const socket of sockets) socket.destroy();
            }),
    };
}

/**
 * Every toast opened from now on, noted (its text) with the most shown at
 * once: a new toast replaces the last (MatSnackBar), so a poll would miss one.
 */
const recordToasts = (page: Page) =>
    page.evaluate(() => {
        const record = { seen: new Map<Element, string>(), most: 0 };
        (window as unknown as { toasts: typeof record }).toasts = record;
        new MutationObserver(() => {
            const shown = document.querySelectorAll('mat-snack-bar-container');
            record.most = Math.max(record.most, shown.length);
            for (const t of shown)
                record.seen.set(
                    t,
                    t.textContent?.replace(/\s+/g, ' ').trim() ||
                        (record.seen.get(t) ?? '')
                );
        }).observe(document.body, {
            childList: true,
            subtree: true,
            characterData: true,
        });
    });

/** What the recorded toasts said, each sentence once, and the most at once. */
const recordedToasts = (page: Page) =>
    page.evaluate(() => {
        const record = (
            window as unknown as {
                toasts: { seen: Map<Element, string>; most: number };
            }
        ).toasts;
        return {
            texts: [...new Set(record.seen.values())].filter(Boolean),
            most: record.most,
        };
    });

/**
 * What the player says, as read: its badge, headline and description — not
 * the folded « Technical details », which keep the engine's own code.
 */
const said = (banner: Locator) =>
    banner
        .locator(
            '.web-player-diagnostic__badge, .web-player-diagnostic__headline, .web-player-diagnostic__description'
        )
        .allInnerTexts()
        .then((texts) => texts.join(' '));

/**
 * 3R-DIAG-SANS-CAUSE-F5 (Hugo, 10 Dec 2026 at 02:07: his copied diagnostic
 * could not tell the provider from the app): what « Copier le diagnostic »
 * copies, caught in the page before the machine's clipboard (the CDK copies
 * through `execCommand('copy')` on a hidden textarea of its own).
 */
async function copiedDiagnostic(page: Page, banner: Locator) {
    await page.evaluate(() => {
        const host = window as unknown as { copied: string[] };
        host.copied = [];
        document.execCommand = (command: string) => {
            if (command !== 'copy') return false;
            const area = [
                ...document.querySelectorAll<HTMLTextAreaElement>(
                    'textarea[aria-hidden="true"]'
                ),
            ].pop();
            host.copied.push(area?.value ?? '');
            return true;
        };
    });
    await banner.getByTestId('playback-copy-diagnostic').click();
    await expect(
        banner.getByTestId('playback-copy-diagnostic-status')
    ).toContainText(/copied/i);
    const copied = await page.evaluate(
        () => (window as unknown as { copied: string[] }).copied
    );
    expect(copied).toHaveLength(1);
    // Never the address nor the account.
    for (const secret of [
        '127.0.0.1',
        defaultXtreamUsername,
        defaultXtreamPassword,
        '/movie/',
    ])
        expect(copied[0]).not.toContain(secret);
    return JSON.parse(copied[0]) as Record<string, unknown>;
}

test.describe('Aurora: a provider down — no connection, or its page in the video’s place (3R-PC-REPRENDRE-CONTENEUR-F5)', () => {
    test('« Lire » fails, the player says the provider is not answering — never the file, MPV or VLC — and no ⚠', async ({
        dataDir,
        request: api,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(api, ['xtream']);
        const provider = await providerServer(xtreamMockServer);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const cards = page
            .locator('app-grid-list.category-content-grid--showcase')
            .locator('mat-card');
        const banner = page.getByTestId('playback-diagnostic-banner');
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, { serverUrl: provider.url });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-movies').click();
            await expect(cards.first()).toBeVisible({ timeout: 30_000 });
            await cards.first().click();
            await page.waitForURL(
                /\/workspace\/xtreams\/[^/]+\/vod\/[^/]+\/[^/]+$/
            );
            await expect(page.locator('button.play-btn').first()).toBeVisible({
                timeout: 30_000,
            });

            // The provider goes: its port refuses every connection.
            await provider.close();
            await page.locator('button.play-btn').first().click();
            const clicked = Date.now();

            await expect(banner).toContainText(
                'Your provider is not answering',
                {
                    timeout: 60_000,
                }
            );
            const took = Date.now() - clicked;
            test.info().annotations.push({
                type: 'provider-word-ms',
                description: String(took),
            });
            expect(took).toBeLessThan(PROVIDER_WORD_WITHIN_MS);
            await expect(banner).toContainText(
                "No connection to your provider's server"
            );
            await expect(banner).toContainText('Try again in a moment.');
            expect(await said(banner)).not.toMatch(
                /container|could not be opened|MPV|VLC|IINA/i
            );
            // 3R-REESSAYER-INDICE-INJOIGNABLE-F4: under « Réessayer », when —
            // not « no other compatible player », which blamed the player.
            const retry = banner.getByTestId('playback-retry');
            await expect(retry).toContainText(
                'Try again once your provider answers again'
            );
            await expect(retry).not.toContainText('compatible player');
            const offers = await banner
                .locator('.web-player-diagnostic__player-card')
                .evaluateAll((found) =>
                    found.map((card) => card.getAttribute('data-test-id'))
                );
            expect(offers.filter((id) => /vlc|mpv/i.test(id ?? ''))).toEqual(
                []
            );
            await expect(banner.getByTestId('playback-codec-hint')).toHaveCount(
                0
            );
            // The provider is down, not the title: no ⚠.
            expect(await page.evaluate(mutedListed)).toBe(0);
            // 3R-DIAG-SANS-CAUSE-F5: the copy says the loading failed at its
            // start, and the server let no connection in.
            expect(await copiedDiagnostic(page, banner)).toMatchObject({
                phase: 'load',
                positionSeconds: 0,
                positionBuffered: false,
                providerProbe: 'unreachable',
            });
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: test.info().outputPath('fournisseur-injoignable.png'),
            });
        } finally {
            await closeElectronApp(app);
            await provider.close();
        }
    });

    // 3R-BANDEAU-XTREAM-TECHNIQUE-F4 (the 4th window, 10 Dec 2026, seen in the
    // packaged app on a copy of Hugo's profile): his provider down, opening a
    // film's card showed « Échec de la requête Xtream : Error invoking remote
    // method 'XTREAM_REQUEST': HostConnectivityGuardError: Portal http://… is
    // not responding; skipped after repeated connection failures » — English,
    // the server's address in clear. The card is drawn from the catalogue, so
    // that toast is the only sign the provider is down before « Lire »: it
    // says so, in plain words.
    test('a film’s card opened with the provider down: the toast says it is not answering, in plain words — no address', async ({
        dataDir,
        request: api,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(api, ['xtream']);
        const provider = await providerServer(xtreamMockServer);
        // The connection guard on, as in the app (the fixtures switch it off).
        const app = await launchElectronApp(dataDir, {
            omitEnvKeys: ['IPTVNATOR_DISABLE_CONNECTIVITY_GUARD'],
        });
        const page = app.mainWindow;
        const cards = page
            .locator('app-grid-list.category-content-grid--showcase')
            .locator('mat-card');
        const toast = page.locator('mat-snack-bar-container');
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, { serverUrl: provider.url });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-movies').click();
            await expect(cards.first()).toBeVisible({ timeout: 30_000 });

            // The provider goes. In the app, its background requests trip the
            // guard (two failures in a row: host-connectivity-guard.ts); here
            // two are asked straight through the bridge, which shows nothing.
            await provider.close();
            for (let attempt = 0; attempt < 2; attempt++) {
                await page.evaluate(
                    async ({ url, username, password }) => {
                        try {
                            await window.electron.xtreamRequest({
                                url,
                                params: {
                                    username,
                                    password,
                                    action: 'get_account_info',
                                },
                            });
                        } catch {
                            // Refused: the provider is down.
                        }
                    },
                    {
                        url: provider.url,
                        username: defaultXtreamUsername,
                        password: defaultXtreamPassword,
                    }
                );
            }
            await expect(toast).toBeHidden();

            await cards.first().click();
            await expect(toast).toContainText(
                'Your provider is not answering right now',
                { timeout: 30_000 }
            );
            await expect(toast).toContainText('Try again in a moment.');
            const shown = await toast.innerText();
            for (const technical of [
                'Xtream request failed',
                'XTREAM_REQUEST',
                'Portal',
                '127.0.0.1',
                'skipped after',
            ])
                expect(shown).not.toContain(technical);
            await page.screenshot({
                path: test
                    .info()
                    .outputPath('bandeau-fournisseur-injoignable.png'),
            });
        } finally {
            await closeElectronApp(app);
            await provider.close();
        }
    });

    // Seen in the packaged app at 11:41 (bandeau/case-1): the card's own
    // requests were the first to fail, the guard not open yet — those said
    // « Échec de la requête Xtream : Échec de la connexion au serveur Xtream »
    // next to the plain sentence, two toasts for one click. Nothing trips
    // the guard beforehand here.
    test('a film’s card opened just as the provider went: one toast, the plain sentence alone', async ({
        dataDir,
        request: api,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(api, ['xtream']);
        const provider = await providerServer(xtreamMockServer);
        const app = await launchElectronApp(dataDir, {
            omitEnvKeys: ['IPTVNATOR_DISABLE_CONNECTIVITY_GUARD'],
        });
        const page = app.mainWindow;
        const cards = page
            .locator('app-grid-list.category-content-grid--showcase')
            .locator('mat-card');
        const toast = page.locator('mat-snack-bar-container');
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, { serverUrl: provider.url });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-movies').click();
            await expect(cards.first()).toBeVisible({ timeout: 30_000 });
            await expect(toast).toBeHidden();
            await recordToasts(page);

            await provider.close();
            await cards.first().click();
            await expect(toast).toBeVisible({ timeout: 30_000 });
            // A toast lasts 5 s: all gone, those of the card's other failed
            // requests were noted too.
            await expect(toast).toHaveCount(0, { timeout: 30_000 });
            const { texts, most } = await recordedToasts(page);
            test.info().annotations.push({
                type: 'toasts',
                description: JSON.stringify(texts),
            });
            expect(texts).toHaveLength(1);
            expect(texts[0]).toContain(
                'Your provider is not answering right now'
            );
            expect(most).toBe(1);
        } finally {
            await closeElectronApp(app);
            await provider.close();
        }
    });

    // 3R-BANDEAU-STALKER-AVANT-GARDE-F4 (the 4th window, 10 Dec 2026): the
    // same before-the-guard toast for a Stalker portal said « Échec de la
    // requête Stalker : Error invoking remote method 'STALKER_REQUEST':
    // Error: connect ECONNREFUSED <address> » — English, the address shown.
    test('a Stalker portal gone as a title opens: one toast, the plain sentence alone — no address', async ({
        dataDir,
    }) => {
        test.setTimeout(300_000);
        const provider = await providerServer(stalkerMockServer);
        const app = await launchElectronApp(dataDir, {
            omitEnvKeys: ['IPTVNATOR_DISABLE_CONNECTIVITY_GUARD'],
        });
        const page = app.mainWindow;
        const toast = page.locator('mat-snack-bar-container');
        try {
            await addStalkerPortal(page, {
                macAddress: '00:1A:79:18:44:02',
                name: 'Stalker gone',
                portalUrl: `${provider.url}/portal.php`,
            });
            const title = page.getByRole('button', {
                name: 'Fixture Paginated',
                exact: true,
            });
            await expect(title).toBeVisible({ timeout: 30_000 });
            await expect(toast).toHaveCount(0, { timeout: 30_000 });
            await recordToasts(page);

            await provider.close();
            await title.click();
            await expect(toast).toBeVisible({ timeout: 30_000 });
            await expect(toast).toHaveCount(0, { timeout: 30_000 });
            const { texts, most } = await recordedToasts(page);
            test.info().annotations.push({
                type: 'toasts',
                description: JSON.stringify(texts),
            });
            expect(texts).toHaveLength(1);
            expect(texts[0]).toContain(
                'Your provider is not answering right now'
            );
            expect(texts[0]).not.toContain(new URL(provider.url).host);
            expect(most).toBe(1);
        } finally {
            await closeElectronApp(app);
            await provider.close();
        }
    });

    // 3R-BANDEAU-STALKER-DELAI-F4 (cédée à la 5, 10 Dec 2026 at 20:01): a
    // Stalker portal that drags said « Échec de la requête Stalker : timeout
    // of 15000ms exceeded (statut —) » — English, once the 15 s ran out.
    test('a Stalker portal that drags as a title opens: the plain sentence, never the time-out in English', async ({
        dataDir,
    }) => {
        test.setTimeout(300_000);
        const provider = await providerServer(stalkerMockServer);
        const app = await launchElectronApp(dataDir, {
            omitEnvKeys: ['IPTVNATOR_DISABLE_CONNECTIVITY_GUARD'],
        });
        const page = app.mainWindow;
        const toast = page.locator('mat-snack-bar-container');
        try {
            // The paginated fixture answers this MAC alone (its own data
            // dir and server: no clash with the test above); `…:44:03` is
            // the flat series' (stalker-mock-server handlers).
            await addStalkerPortal(page, {
                macAddress: '00:1A:79:18:44:02',
                name: 'Stalker slow',
                portalUrl: `${provider.url}/portal.php`,
            });
            const title = page.getByRole('button', {
                name: 'Fixture Paginated',
                exact: true,
            });
            await expect(title).toBeVisible({ timeout: 30_000 });
            await expect(toast).toHaveCount(0, { timeout: 30_000 });
            await recordToasts(page);

            provider.stall();
            await title.click();
            // The portal's own time-out (15 s), then the toast.
            await expect(toast).toBeVisible({ timeout: 60_000 });
            await expect(toast).toHaveCount(0, { timeout: 30_000 });
            const { texts } = await recordedToasts(page);
            test.info().annotations.push({
                type: 'toasts',
                description: JSON.stringify(texts),
            });
            expect(texts.length).toBeGreaterThan(0);
            for (const text of texts) {
                expect(text).toContain(
                    'Your provider is not answering right now'
                );
                expect(text).not.toMatch(/timeout|ETIMEDOUT|ECONNABORTED/);
                expect(text).not.toContain(new URL(provider.url).host);
            }
        } finally {
            await closeElectronApp(app);
            await provider.close();
        }
    });

    // 3R-PC-XTREAM-DELAI-APRES-CONNEXION-F5 (the 5th window, 11 Dec 2026 at
    // 04:16, read in xtream.events.ts): an Xtream panel that lets the
    // connection in and then never answers runs out of axios' 30 s with
    // `ECONNABORTED` after the handshake — « inconclusive » for the guard
    // (host-connectivity-guard.ts), so the envelope is thrown without the
    // `toString` a refused connection gets: the renderer may read nothing but
    // « [object Object] ». The toast must say the provider is not answering —
    // and the film's sheet, its head kept, why the rest did not come (on the
    // old code, its toast come and gone, it still showed its placeholders).
    test('an Xtream panel that lets the connection in, then drags as a film’s card opens: the plain sentence', async ({
        dataDir,
        request: api,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(api, ['xtream']);
        const provider = await providerServer(xtreamMockServer);
        const app = await launchElectronApp(dataDir, {
            omitEnvKeys: ['IPTVNATOR_DISABLE_CONNECTIVITY_GUARD'],
        });
        const page = app.mainWindow;
        const cards = page
            .locator('app-grid-list.category-content-grid--showcase')
            .locator('mat-card');
        const toast = page.locator('mat-snack-bar-container');
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, { serverUrl: provider.url });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-movies').click();
            await expect(cards.first()).toBeVisible({ timeout: 30_000 });
            await expect(toast).toBeHidden();
            await recordToasts(page);

            provider.stall();
            await cards.first().click();
            const clickedAt = Date.now();
            // Axios' own 30 s, then the toast.
            await expect(toast).toBeVisible({ timeout: 90_000 });
            const toastMs = Date.now() - clickedAt;
            // The sheet says why, from the same failure (detail-failure-cause.ts).
            // `data-testid`, as the sheet writes it: getByTestId reads this
            // suite's `data-test-id` (playwright.config.ts) and found nothing.
            await expect(
                page.locator('[data-testid="vod-detail-failure-text"]')
            ).toContainText('Your provider is not answering', {
                timeout: 60_000,
            });
            const sheetLineMs = Date.now() - clickedAt;
            await expect(toast).toHaveCount(0, { timeout: 30_000 });
            const { texts } = await recordedToasts(page);
            test.info().annotations.push(
                { type: 'toasts', description: JSON.stringify(texts) },
                {
                    type: 'after-click-ms',
                    description: JSON.stringify({ toastMs, sheetLineMs }),
                }
            );
            expect(texts.length).toBeGreaterThan(0);
            for (const text of texts) {
                expect(text).toContain(
                    'Your provider is not answering right now'
                );
                expect(text).not.toMatch(
                    /timeout|ECONNABORTED|object Object|XTREAM_REQUEST/
                );
                expect(text).not.toContain(new URL(provider.url).host);
            }
        } finally {
            await closeElectronApp(app);
            await provider.close();
        }
    });

    // 3R-PC-XTREAM-5XX-DIT-CONNEXION-F5 (the 5th window, 11 Dec 2026): a panel
    // that ANSWERED a film's sheet with an error rejected with a plain object,
    // read « [object Object] » by the renderer, whose toast said « Xtream
    // request failed: Failed to connect to Xtream server » — the connection,
    // which had worked. It says the provider could not answer this request;
    // the sheet keeps « could not load », with its « Réessayer ».
    test('an Xtream panel that answers a film’s card with an error (503): the plain sentence, never the connection', async ({
        dataDir,
        request: api,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(api, ['xtream']);
        const provider = await providerServer(xtreamMockServer);
        const app = await launchElectronApp(dataDir, {
            omitEnvKeys: ['IPTVNATOR_DISABLE_CONNECTIVITY_GUARD'],
        });
        const page = app.mainWindow;
        const cards = page
            .locator('app-grid-list.category-content-grid--showcase')
            .locator('mat-card');
        const toast = page.locator('mat-snack-bar-container');
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, { serverUrl: provider.url });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-movies').click();
            await expect(cards.first()).toBeVisible({ timeout: 30_000 });
            await expect(toast).toBeHidden();
            await recordToasts(page);

            provider.failSheets(503);
            await cards.first().click();
            // `data-testid`, as the sheet writes it (see the test above).
            const sheetLine = page.locator(
                '[data-testid="vod-detail-failure-text"]'
            );
            // Both on screen first, whatever they say: the capture holds what
            // the old code said too (its « before »).
            await expect(toast).toBeVisible({ timeout: 30_000 });
            await expect(sheetLine).toBeVisible({ timeout: 30_000 });
            await page.screenshot({
                path: test
                    .info()
                    .outputPath('bandeau-fournisseur-erreur-503.png'),
            });
            await expect(toast).toContainText(
                'Your provider could not answer this request'
            );
            await expect(toast).toContainText('Try again in a moment.');
            await expect(sheetLine).toContainText("Couldn't load this title");
            const { texts } = await recordedToasts(page);
            test.info().annotations.push({
                type: 'toasts',
                description: JSON.stringify(texts),
            });
            expect(texts.length).toBeGreaterThan(0);
            for (const text of texts) {
                expect(text).toContain(
                    'Your provider could not answer this request'
                );
                expect(text).not.toMatch(
                    /Failed to connect|object Object|XTREAM_REQUEST|Xtream request failed|Provider answered|503/
                );
                expect(text).not.toContain(new URL(provider.url).host);
            }
        } finally {
            await closeElectronApp(app);
            await provider.close();
        }
    });

    // Back at 03:59, the provider answered its page in every video's place:
    // the player said « ce fichier n'a pas pu être ouvert ». No picture, no
    // sound — the provider sends nothing for it (C425 B), and says so.
    test('its page « FAILED TO CONNECT » in the film’s place: the provider sends nothing, and the card gets its ⚠', async ({
        dataDir,
        request: api,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(api, ['xtream']);
        const provider = await providerServer(xtreamMockServer);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const cards = page
            .locator('app-grid-list.category-content-grid--showcase')
            .locator('mat-card');
        const banner = page.getByTestId('playback-diagnostic-banner');
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, { serverUrl: provider.url });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-movies').click();
            await expect(cards.first()).toBeVisible({ timeout: 30_000 });
            await cards.first().click();
            await page.waitForURL(
                /\/workspace\/xtreams\/[^/]+\/vod\/[^/]+\/[^/]+$/
            );
            await expect(page.locator('button.play-btn').first()).toBeVisible({
                timeout: 30_000,
            });
            expect(await page.evaluate(mutedListed)).toBe(0);

            provider.failStreams();
            await page.locator('button.play-btn').first().click();
            const clicked = Date.now();

            await expect(banner).toContainText(
                'Your provider is not sending this film right now',
                { timeout: 60_000 }
            );
            const took = Date.now() - clicked;
            test.info().annotations.push({
                type: 'provider-word-ms',
                description: String(took),
            });
            expect(took).toBeLessThan(PROVIDER_WORD_WITHIN_MS);
            expect(await said(banner)).not.toMatch(
                /container|could not be opened|MPV|VLC|IINA/i
            );
            await expect
                .poll(() => page.evaluate(mutedListed), { timeout: 30_000 })
                .toBe(1);
            // 3R-DIAG-SANS-CAUSE-F5: the copy says what the server answered —
            // « 200 », not a byte of video (his provider at 04:13).
            expect(await copiedDiagnostic(page, banner)).toMatchObject({
                phase: 'load',
                providerProbe: 'answered',
                providerHttpStatus: 200,
                providerEmptyBody: true,
                providerSilent: true,
            });
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: test.info().outputPath('fournisseur-page-erreur.png'),
            });
        } finally {
            await closeElectronApp(app);
            await provider.close();
        }
    });
});
