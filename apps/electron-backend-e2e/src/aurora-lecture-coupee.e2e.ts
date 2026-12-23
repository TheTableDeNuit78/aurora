import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
// in a film already playing (the two jumps at the end of the test).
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
 *
 * `account.taken`: the places taken of its one place, as `player_api.php`
 * says them; `null`, its account does not answer. `heard`: what it was
 * asked, in order.
 */
async function episodeServer(path: string) {
    const sockets = new Set<Socket>();
    const account: { taken: number | null } = { taken: null };
    const heard: ('film' | 'account')[] = [];
    /** Set: every film request gets this status, with no body. */
    let refused: number | null = null;
    let served = 0;
    const server = createServer((req, res) => {
        const asked = new URL(req.url ?? '/', 'http://127.0.0.1');
        if (asked.pathname === '/player_api.php' && account.taken !== null) {
            heard.push('account');
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
                JSON.stringify({
                    user_info: {
                        auth: 1,
                        status: 'Active',
                        active_cons: String(account.taken),
                        max_connections: '1',
                    },
                    server_info: {},
                })
            );
            return;
        }
        if (refused !== null) {
            res.writeHead(refused, { 'Content-Length': '0' });
            res.end();
            return;
        }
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
        // Asked by either address: the film's own, or the one-time one.
        heard.push('film');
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
        account,
        heard,
        /** The film's connection let go, the server still there. */
        cut: () => {
            for (const socket of sockets) socket.destroy();
        },
        /** The film refused from now on; its account still answers. */
        answer: (status: number) => {
            refused = status;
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

test.describe('Aurora: a film its provider no longer sends (3R-DIAG-CONTENEUR-PAR-EXTENSION-F5, 3R-SAUT-BLOQUE-SANS-MESSAGE-F4, 3R-LECTEUR-REPREND-LA-PLACE-SEUL-F1)', () => {
    // One app, a server per film: the app keeps for two minutes that a server
    // let no connection in, by its port (`StreamProbeService`).
    test('@electron @m3u @playback opened again, its provider refusing: not answering, never the container; stuck in a jump: the cut after 10 s, or after its tries on a 403; cut while it plays: the account asked before Chromium takes the place back; cut in a pause: nothing said before « Lecture »', async ({
        dataDir,
    }) => {
        test.setTimeout(300_000);
        const watched = await episodeServer('/series/u/p/921625.mkv');
        const other = await episodeServer('/series/u/p/921626.mkv');
        const refusing = await episodeServer('/series/u/p/921627.mkv');
        const forbidding = await episodeServer('/series/u/p/921628.mkv');
        const shared = await episodeServer('/series/u/p/921629.mkv');
        // A site of pictures that moved (idea 55): Electron keeps one listener
        // for them and for the cut films, which must still be held below.
        mkdirSync(join(dataDir, 'config'), { recursive: true });
        writeFileSync(
            join(dataDir, 'config', 'config.json'),
            JSON.stringify({
                MOVED_PICTURE_SITES: {
                    'http://ancien.invalid': 'http://neuf.invalid',
                },
            })
        );
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const banner = page.getByTestId('playback-diagnostic-banner');
        const video = page.locator('video').first();
        /** The channel opened, its own file played `seconds`, nothing said. */
        const playedFor = async (
            name: string,
            url: string,
            seconds: number
        ) => {
            await channelItemByTitle(page, name).first().click();
            // The file by its address: the element is the same from one
            // channel to the next, and the last one's time is past 2 s.
            await expect
                .poll(
                    () =>
                        video.evaluate((element, mine) => {
                            const player = element as HTMLVideoElement;
                            return player.currentSrc === mine
                                ? player.currentTime
                                : 0;
                        }, url),
                    { timeout: 60_000 }
                )
                .toBeGreaterThan(seconds);
            await expect(banner).toHaveCount(0);
        };
        /** +30 s, beyond the ~13 s the player holds of the 60 s clip. */
        const jump = () =>
            video.evaluate((element) => {
                const player = element as HTMLVideoElement;
                player.currentTime = Math.min(player.currentTime + 30, 55);
            });
        const details = banner.locator(
            '[data-test-id="playback-diagnostic-details"]'
        );
        try {
            const playlist = join(dataDir, 'lecture-coupee.m3u');
            writeFileSync(
                playlist,
                buildM3uContent([
                    { name: 'Prison Break S01E11', url: watched.url },
                    { name: 'Prison Break S01E12', url: other.url },
                    { name: 'Prison Break S01E13', url: refusing.url },
                    { name: 'Prison Break S01E14', url: forbidding.url },
                    { name: 'Prison Break S01E15', url: shared.url },
                ])
            );
            await importM3uPlaylistFromNativeDialog(app, playlist);

            // Read by the player itself: two seconds played.
            await playedFor('Prison Break S01E11', watched.url, 2);

            // The provider goes: its port refuses every connection.
            await watched.close();
            await playedFor('Prison Break S01E12', other.url, 1);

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
            await details.locator('summary').click();
            await expect(details).toContainText('network-error');
            await page.screenshot({
                path: test.info().outputPath('lecture-coupee.png'),
            });

            // A jump stuck in a film playing, its provider refusing: the cut
            // said after 10 s.
            await playedFor('Prison Break S01E13', refusing.url, 2);
            await refusing.close();
            const jumpedAt = Date.now();
            await jump();
            // The message comes after the player's own count (10 s), never
            // before it; then its three tries, the account not answering. By
            // then the app knows that nothing listens there, and says that.
            await expect(banner).toContainText(
                'Your provider is not answering',
                { timeout: 30_000 }
            );
            const saidAfter = Date.now() - jumpedAt;
            expect(saidAfter).toBeGreaterThanOrEqual(9_500);
            expect(saidAfter).toBeLessThan(30_000);
            await expect(banner).toContainText(
                'neither this file nor its format'
            );
            await expect(banner).not.toContainText(/MPV|VLC|IINA/);
            await details.locator('summary').click();
            await expect(details).toContainText('network-error');
            await page.screenshot({
                path: test.info().outputPath('saut-bloque.png'),
            });

            // A jump its provider answers 403, a place left on the account:
            // tried again three times, then the cut said.
            await playedFor('Prison Break S01E14', forbidding.url, 2);
            forbidding.account.taken = 0;
            forbidding.answer(403);
            await jump();
            await expect(banner).toContainText('Playback was cut off', {
                timeout: 30_000,
            });
            await expect(banner).not.toContainText(
                'The stream could not be loaded'
            );
            await expect(banner).not.toContainText(/Check the stream URL/);

            // 3R-LECTEUR-REPREND-LA-PLACE-SEUL-F1 (Hugo, 22 Dec 2026 at 21:35:
            // « il y avait une deuxième personne sur le compte, donc un de mes
            // parents »): the film cut while it plays, Chromium asks for the
            // rest by itself — the account is asked before.
            const second = () =>
                video.evaluate(
                    (element) => (element as HTMLVideoElement).currentTime
                );
            const reconnecting = page.getByTestId('player-reconnecting');
            shared.account.taken = 0;
            await playedFor('Prison Break S01E15', shared.url, 2);

            // The place is free: the film goes on, the cut is not seen.
            shared.heard.length = 0;
            const cutAt = await second();
            shared.cut();
            await expect
                .poll(() => shared.heard.slice(0, 2), { timeout: 10_000 })
                .toEqual(['account', 'film']);
            // Well past what the player held when it was cut.
            await expect
                .poll(second, { timeout: 60_000 })
                .toBeGreaterThan(cutAt + 12);
            await expect(banner).toHaveCount(0);
            await expect(reconnecting).toHaveCount(0);

            // 3R-FILM-PETITE-FENETRE-REPART-PAS-SEUL-F1: from here he watches
            // it in the small window of Windows, Aurora reduced. Playwright
            // keeps every page « visible »: the page is told it is hidden.
            const inSmallWindow = () =>
                video.evaluate(
                    (element) => document.pictureInPictureElement === element
                );
            await video.evaluate(async (element) => {
                await (element as HTMLVideoElement).requestPictureInPicture();
                Object.defineProperty(document, 'visibilityState', {
                    configurable: true,
                    get: () => 'hidden',
                });
            });
            await expect.poll(inSmallWindow).toBe(true);
            const watchedThere = await video.elementHandle();

            // Somebody took it: said, and nothing asked of the film.
            // Its second is read before: the film let go of is emptied.
            const stoppedAt = await second();
            shared.account.taken = 1;
            shared.heard.length = 0;
            shared.cut();
            await expect
                .poll(() => shared.heard[0], { timeout: 10_000 })
                .toBe('account');
            await expect(banner).toContainText('Account full', {
                timeout: 20_000,
            });
            await page.screenshot({
                path: test.info().outputPath('film-coupe-compte-plein.png'),
            });
            // eslint-disable-next-line playwright/no-wait-for-timeout -- proves that nothing happens: there is nothing to wait for
            await page.waitForTimeout(3_000);
            expect(shared.heard).not.toContain('film');

            // The place given back: the film again, by itself.
            shared.account.taken = 0;
            await expect(banner).toHaveCount(0, { timeout: 45_000 });
            await expect.poll(second, { timeout: 30_000 }).toBeGreaterThan(0);
            // read once: waiting would let a film started over get there
            expect(await second()).toBeGreaterThan(stoppedAt - 2);
            await expect
                .poll(second, { timeout: 30_000 })
                .toBeGreaterThan(stoppedAt + 1);
            // A new `<video>` plays it, in the same small window.
            await expect
                .poll(() =>
                    watchedThere?.evaluate((element) => element.isConnected)
                )
                .toBe(false);
            await expect.poll(inSmallWindow).toBe(true);
            await page.evaluate(async () => {
                Reflect.deleteProperty(document, 'visibilityState');
                await document.exitPictureInPicture();
            });

            // 3R-FILM-COUPE-EN-PAUSE-SANS-PANNEAU-F1: cut while he had it
            // paused, somebody on the place: nothing said, nothing started.
            // The element keeps no error: it reads two seconds ahead, and it
            // holds more.
            const play = page.getByTestId('player-controls-play');
            await video.evaluate((element) =>
                (element as HTMLVideoElement).pause()
            );
            shared.account.taken = 1;
            shared.heard.length = 0;
            shared.cut();
            await expect
                .poll(() => shared.heard[0], { timeout: 10_000 })
                .toBe('account');
            // eslint-disable-next-line playwright/no-wait-for-timeout -- proves that nothing happens: there is nothing to wait for
            await page.waitForTimeout(3_000);
            const pausedAt = await second();
            // The mouse on the picture: its buttons show.
            const picture = await video.boundingBox();
            if (!picture) throw new Error('The film has no picture.');
            const [x, y] = [picture.x + 40, picture.y + 40];
            await page.mouse.move(x, y);
            await page.mouse.move(x + 20, y + 20);
            await expect(play).toBeEnabled();
            await expect(banner).toHaveCount(0);
            await expect(reconnecting).toHaveCount(0);
            expect(shared.heard).not.toContain('film');
            await page.screenshot({
                path: test.info().outputPath('film-coupe-en-pause.png'),
            });

            // His « Lecture », the place free: the same second, no error.
            shared.account.taken = 0;
            shared.heard.length = 0;
            await play.click();
            await expect
                .poll(() => shared.heard.includes('film'), { timeout: 10_000 })
                .toBe(true);
            expect(shared.heard[0]).toBe('account');
            await expect.poll(second, { timeout: 30_000 }).toBeGreaterThan(0);
            // read once: a film started over would get there too
            expect(await second()).toBeGreaterThan(pausedAt - 2);
            await expect
                .poll(second, { timeout: 30_000 })
                .toBeGreaterThan(pausedAt + 1);
            await expect(banner).toHaveCount(0);
            await expect(reconnecting).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
            await watched.close();
            await other.close();
            await refusing.close();
            await forbidding.close();
            await shared.close();
        }
    });
});
