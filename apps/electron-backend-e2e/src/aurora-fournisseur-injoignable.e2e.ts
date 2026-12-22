import { createServer, request } from 'node:http';
import type { Socket } from 'node:net';
import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    defaultXtreamPassword,
    defaultXtreamUsername,
    expect,
    launchElectronApp,
    resetMockServers,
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
 * (lecteur-mkv/corps-0413.txt), its catalogue still served.
 */
async function providerServer(target: string) {
    const sockets = new Set<Socket>();
    let streamsFail = false;
    const server = createServer((req, res) => {
        const url = new URL(req.url ?? '/', target);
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
