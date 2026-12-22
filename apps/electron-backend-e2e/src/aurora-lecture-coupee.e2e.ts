import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Socket } from 'node:net';
import { join } from 'node:path';
import {
    buildM3uContent,
    channelItemByTitle,
    closeElectronApp,
    expect,
    importM3uPlaylistFromNativeDialog,
    launchElectronApp,
    test,
    workspaceRoot,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// 3R-DIAG-CONTENEUR-PAR-EXTENSION-F5 (Hugo, 10 Dec 2026 at 02:01: Prison
// Break S01E11, a .mkv watched for 26 minutes, then « conteneur pas pris en
// charge … MPV, VLC ou IINA »; 02:24: « j'ai le meme probleme sur pc quand je
// fais juste reprendre »). His provider refused every connection that night.
// Measured in this Chromium (lecteur-mkv/mesure-chromium, resultat-3.json):
// a file read for 2 s, its server then closed, opened again → error 4
// « Format error », the very code an unreadable container gives. A file the
// player already read is no container problem — and a file never read keeps
// its own verdict.
//
// 3R-SAUT-BLOQUE-RELAIS-F4 (12 Dec 2026, the 5 agreeing at 08:47): opened
// again, that file goes to the PC's relay, which falls on the closed port; the
// player then asks the server's root whether it lets a connection in. It does
// not: « Your provider is not answering », the plain truth of that night (his
// provider refused everything) and the words C510 B gives a title that falls
// before its first image. « Playback was cut off » stays for the jump stuck
// in a film already playing (the two tests below, unchanged).
// ---------------------------------------------------------------------------

const EPISODE = readFileSync(
    join(workspaceRoot, 'apps/xtream-mock-server/src/fixtures/episode.mkv')
);
/** ~1.7× the clip's bitrate: the player never holds the whole file. */
const BYTES_PER_SECOND = 6000;

/**
 * One slow ranged .mkv; `close()` shuts it for good: its port refuses.
 *
 * Its address answers with a one-time one (302), as Xtream providers'
 * often do. Chromium keeps what it read in memory and serves it again: with
 * a single address, the 205 kB clip reopened played on to 0:08, its server
 * closed (03:49, 03:50; a no-store header and a memory-pressure signal did
 * not change it). Hugo's episode, 26 minutes into a large file, no longer
 * had its start there — a one-time address stands for that.
 */
async function episodeServer(path: string) {
    const sockets = new Set<Socket>();
    let served = 0;
    const server = createServer((req, res) => {
        const asked = new URL(req.url ?? '/', 'http://127.0.0.1');
        if (asked.pathname !== path) {
            res.writeHead(404);
            res.end();
            return;
        }
        if (!asked.searchParams.has('once')) {
            served += 1;
            res.writeHead(302, { Location: `${path}?once=${served}` });
            res.end();
            return;
        }
        const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
        const start = range ? Number(range[1]) : 0;
        const end = range?.[2]
            ? Math.min(Number(range[2]), EPISODE.length - 1)
            : EPISODE.length - 1;
        res.writeHead(range ? 206 : 200, {
            'Content-Type': 'video/x-matroska',
            'Accept-Ranges': 'bytes',
            'Content-Length': String(end - start + 1),
            ...(range
                ? { 'Content-Range': `bytes ${start}-${end}/${EPISODE.length}` }
                : {}),
        });
        let sent = start;
        const tick = setInterval(() => {
            if (res.destroyed) {
                clearInterval(tick);
                return;
            }
            const chunk = EPISODE.subarray(
                sent,
                Math.min(sent + BYTES_PER_SECOND / 10, end + 1)
            );
            sent += chunk.length;
            res.write(chunk);
            if (sent > end) {
                clearInterval(tick);
                res.end();
            }
        }, 100);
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
        throw new Error('The episode server has no port.');
    }
    let open = true;
    return {
        url: `http://127.0.0.1:${address.port}${path}`,
        /** Every request from now on gets this status, with no body. */
        answer: (status: number) => {
            server.removeAllListeners('request');
            server.on('request', (_req, res) => {
                res.writeHead(status, { 'Content-Length': '0' });
                res.end();
            });
            for (const socket of sockets) socket.destroy();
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

test.describe('Aurora: a file the player read, its provider gone (3R-DIAG-CONTENEUR-PAR-EXTENSION-F5)', () => {
    test('@electron @m3u @playback opened again, its provider refusing: it says the provider is not answering — never the container', async ({
        dataDir,
    }) => {
        test.setTimeout(180_000);
        const watched = await episodeServer('/series/u/p/921625.mkv');
        const other = await episodeServer('/series/u/p/921626.mkv');
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const banner = page.getByTestId('playback-diagnostic-banner');
        const video = page.locator('video').first();
        const playedFor = (seconds: number) =>
            expect
                .poll(
                    () =>
                        video.evaluate(
                            (element) =>
                                (element as HTMLVideoElement).currentTime
                        ),
                    { timeout: 60_000 }
                )
                .toBeGreaterThan(seconds);
        try {
            const playlist = join(dataDir, 'lecture-coupee.m3u');
            writeFileSync(
                playlist,
                buildM3uContent([
                    { name: 'Prison Break S01E11', url: watched.url },
                    { name: 'Prison Break S01E12', url: other.url },
                ])
            );
            await importM3uPlaylistFromNativeDialog(app, playlist);

            // Read by the player itself: two seconds played.
            await channelItemByTitle(page, 'Prison Break S01E11')
                .first()
                .click();
            await playedFor(2);
            await expect(banner).toHaveCount(0);

            // The provider goes: its port refuses every connection.
            await watched.close();
            await channelItemByTitle(page, 'Prison Break S01E12')
                .first()
                .click();
            await playedFor(1);

            // « Reprendre »: the same file opened again.
            await channelItemByTitle(page, 'Prison Break S01E11')
                .first()
                .click();
            await expect(banner).toContainText(
                'Your provider is not answering',
                { timeout: 30_000 }
            );
            await expect(banner).toContainText(
                'neither this file nor its format'
            );
            await expect(banner).not.toContainText(
                'This file could not be opened'
            );
            await expect(banner).not.toContainText(/MPV|VLC|IINA/);
            const details = banner.locator(
                '[data-test-id="playback-diagnostic-details"]'
            );
            await details.locator('summary').click();
            await expect(details).toContainText('network-error');
            await page.screenshot({
                path: test.info().outputPath('lecture-coupee.png'),
            });
        } finally {
            await closeElectronApp(app);
            await watched.close();
            await other.close();
        }
    });
});

// ---------------------------------------------------------------------------
// 3R-SAUT-BLOQUE-SANS-MESSAGE-F4 (seen measuring Hugo's jump of 10 Dec 2026
// at 02:01: « j'ai voulu passer 10 secondes en avant »): a jump beyond what
// the player held, its provider refusing every connection, left the film on
// the wheel without an error, ever (90 s measured in this Chromium:
// lecteur-mkv/mesure-chromium, resultat-4.json). The player now says the cut
// after 10 s without a byte; a provider answering 403 at the jump gets the
// same words at once (Chromium's own error 2), no longer « The stream could
// not be loaded … Check the stream URL ».
// ---------------------------------------------------------------------------

test.describe('Aurora: a jump in a film its provider no longer sends (3R-SAUT-BLOQUE-SANS-MESSAGE-F4)', () => {
    async function playTwoSeconds(dataDir: string, name: string, url: string) {
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const playlist = join(dataDir, 'saut-bloque.m3u');
        writeFileSync(playlist, buildM3uContent([{ name, url }]));
        await importM3uPlaylistFromNativeDialog(app, playlist);
        await channelItemByTitle(page, name).first().click();
        const video = page.locator('video').first();
        await expect
            .poll(
                () =>
                    video.evaluate(
                        (element) => (element as HTMLVideoElement).currentTime
                    ),
                { timeout: 60_000 }
            )
            .toBeGreaterThan(2);
        const banner = page.getByTestId('playback-diagnostic-banner');
        await expect(banner).toHaveCount(0);
        /** +30 s, beyond the ~13 s the player holds of the 60 s clip. */
        const jump = () =>
            video.evaluate((element) => {
                const player = element as HTMLVideoElement;
                player.currentTime = Math.min(player.currentTime + 30, 55);
            });
        return { app, page, video, banner, jump };
    }

    test('@electron @m3u @playback stuck in a jump, its provider refusing: the cut said after 10 s', async ({
        dataDir,
    }) => {
        test.setTimeout(180_000);
        const watched = await episodeServer('/series/u/p/921625.mkv');
        const { app, page, video, banner, jump } = await playTwoSeconds(
            dataDir,
            'Prison Break S01E11',
            watched.url
        );
        try {
            await watched.close();
            const jumpedAt = Date.now();
            await jump();
            // Chromium alone: stuck, no error. The message comes after the
            // player's own count — never before it.
            await expect(banner).toContainText('Playback was cut off', {
                timeout: 20_000,
            });
            const saidAfter = Date.now() - jumpedAt;
            expect(saidAfter).toBeGreaterThanOrEqual(9_500);
            expect(saidAfter).toBeLessThan(20_000);
            await expect(banner).toContainText('It is not its format');
            await expect(banner).not.toContainText(/MPV|VLC|IINA/);
            // No error of Chromium's: the player's own count said it.
            expect(
                await video.evaluate(
                    (element) =>
                        (element as HTMLVideoElement).error?.code ?? null
                )
            ).toBeNull();
            const details = banner.locator(
                '[data-test-id="playback-diagnostic-details"]'
            );
            await details.locator('summary').click();
            await expect(details).toContainText('network-error');
            await page.screenshot({
                path: test.info().outputPath('saut-bloque.png'),
            });
        } finally {
            await closeElectronApp(app);
            await watched.close();
        }
    });

    test('@electron @m3u @playback a jump its provider answers 403: the cut said at once', async ({
        dataDir,
    }) => {
        test.setTimeout(180_000);
        const watched = await episodeServer('/series/u/p/921625.mkv');
        const { app, banner, jump } = await playTwoSeconds(
            dataDir,
            'Prison Break S01E11',
            watched.url
        );
        try {
            watched.answer(403);
            await jump();
            // Before the player's own count (10 s): Chromium's error 2.
            await expect(banner).toContainText('Playback was cut off', {
                timeout: 8_000,
            });
            await expect(banner).not.toContainText(
                'The stream could not be loaded'
            );
            await expect(banner).not.toContainText(/Check the stream URL/);
        } finally {
            await closeElectronApp(app);
            await watched.close();
        }
    });
});
