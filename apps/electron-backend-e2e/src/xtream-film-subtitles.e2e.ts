/**
 * The subtitles inside a relayed film show in the player's menu
 * (3R-SOUS-TITRES-FILM, C291 b, the first step).
 *
 * Hugo, 3 Dec 2026 at 01:10, after « si je l'ecoute dans l'app on peut
 * changer la langue de l'audio? »: « pareil pour les sous titres ». The video
 * element sees none of a Matroska file's subtitles; the main process's relay
 * sends them out of the same ffmpeg run, on the film's clock. The portal here
 * serves a real Matroska film with AC-3 sound (Chromium drops it, so the relay
 * takes the film) and two text subtitle tracks: French, and English titled
 * « SDH ». The menu must offer both; French picked, the line shown must be the
 * one of the film's second — after a jump too.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CDPSession, Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';

const FILM_SECONDS = 40;

/** One line every 2 s: « <word> N » from second N to N + 1.5. */
function srt(word: string): string {
    const time = (seconds: number) => {
        const whole = Math.floor(seconds);
        const ms = Math.round((seconds - whole) * 1000);
        return `00:00:${String(whole).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
    };
    const lines: string[] = [];
    for (let n = 1, i = 1; n < FILM_SECONDS - 1; n += 2, i++) {
        lines.push(
            String(i),
            `${time(n)} --> ${time(n + 1.5)}`,
            `${word} ${n}`,
            ''
        );
    }
    return lines.join('\n');
}

/** 40 s of H.264 with AC-3 sound, a French and an English (SDH) subtitle. */
function makeSubtitledFilm(): Buffer {
    const ffmpeg = require('ffmpeg-static') as string;
    const dir = mkdtempSync(join(tmpdir(), 'aurora-subs-'));
    const file = join(dir, 'film.mkv');
    try {
        writeFileSync(join(dir, 'fr.srt'), srt('Bonjour'));
        writeFileSync(join(dir, 'en.srt'), srt('Hello'));
        execFileSync(
            ffmpeg,
            [
                '-hide_banner',
                '-loglevel',
                'error',
                '-f',
                'lavfi',
                '-i',
                `testsrc=size=320x240:rate=25:duration=${FILM_SECONDS}`,
                '-f',
                'lavfi',
                '-i',
                `sine=frequency=440:sample_rate=48000:duration=${FILM_SECONDS}`,
                '-i',
                join(dir, 'fr.srt'),
                '-i',
                join(dir, 'en.srt'),
                '-map',
                '0:v',
                '-map',
                '1:a',
                '-map',
                '2:s',
                '-map',
                '3:s',
                '-c:v',
                'libx264',
                '-preset',
                'ultrafast',
                '-pix_fmt',
                'yuv420p',
                '-g',
                '25',
                '-c:a',
                'ac3',
                '-b:a',
                '128k',
                '-c:s',
                'srt',
                '-metadata:s:s:0',
                'language=fre',
                '-metadata:s:s:1',
                'language=eng',
                '-metadata:s:s:1',
                'title=SDH',
                file,
            ],
            { windowsHide: true, stdio: 'ignore' }
        );
        return readFileSync(file);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

/** The mock portal, whose films are all this one (byte ranges served). */
async function createFilmPortal(film: Buffer) {
    const server = createServer(async (request, response) => {
        const incoming = new URL(request.url ?? '/', xtreamMockServer);
        if (/^\/(movie|series)\//.test(incoming.pathname)) {
            const range = /^bytes=(\d+)-(\d*)$/.exec(
                request.headers.range ?? ''
            );
            const start = range ? Number(range[1]) : 0;
            const end = range?.[2]
                ? Math.min(Number(range[2]), film.length - 1)
                : film.length - 1;
            response
                .writeHead(range ? 206 : 200, {
                    'content-type': 'video/x-matroska',
                    'cache-control': 'no-store',
                    'accept-ranges': 'bytes',
                    'content-length': end - start + 1,
                    ...(range
                        ? {
                              'content-range': `bytes ${start}-${end}/${film.length}`,
                          }
                        : {}),
                })
                .end(film.subarray(start, end + 1));
            return;
        }
        try {
            const upstream = new URL(xtreamMockServer);
            upstream.pathname = incoming.pathname;
            upstream.search = incoming.search;
            const result = await fetch(upstream, {
                signal: AbortSignal.timeout(10_000),
            });
            response
                .writeHead(result.status, {
                    'content-type': 'application/json',
                })
                .end(await result.text());
        } catch {
            response.writeHead(502).end();
        }
    });
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') {
        throw new Error('Missing port');
    }
    return {
        origin: `http://127.0.0.1:${address.port}`,
        close: () =>
            new Promise<void>((resolve, reject) => {
                server.close((error) => (error ? reject(error) : resolve()));
                server.closeAllConnections();
            }),
    };
}

interface ShownLine {
    /** The film's second: the relay's start plus the element's time. */
    filmSeconds: number;
    /** The French lines on screen. */
    texts: string[];
    mode: string;
}

/** What the French track shows, and at which second of the film. */
function readFrench(element: HTMLVideoElement): ShownLine | null {
    const start = Number(
        /[?&]start=([\d.]+)/.exec(element.currentSrc)?.[1] ?? NaN
    );
    const french = Array.from(element.textTracks).find(
        (track) => track.language === 'fr' && track.kind === 'subtitles'
    );
    if (!french) return null;
    const texts = Array.from(french.activeCues ?? []).map(
        (cue) => (cue as VTTCue).text
    );
    return {
        filmSeconds: start + element.currentTime,
        texts,
        mode: french.mode,
    };
}

/** « Bonjour N » is on screen from second N to N + 1.5 of the film. */
function lineFitsTheFilm(line: ShownLine | null): boolean {
    if (!line || line.texts.length !== 1) return false;
    const n = Number(/^Bonjour (\d+)$/.exec(line.texts[0])?.[1] ?? NaN);
    return n - 0.35 <= line.filmSeconds && line.filmSeconds <= n + 1.85;
}

/** The subtitle choices of the controls' settings, the panel opened. */
async function subtitleChoices(page: Page, video: Locator) {
    await video.hover();
    const settings = page.getByTestId('player-controls-settings-panel');
    if (!(await settings.isVisible())) {
        await page.getByTestId('player-controls-settings-button').click();
    }
    const subtitles = page.getByTestId('player-settings-subtitles');
    await expect(subtitles).toBeVisible({ timeout: 10_000 });
    return subtitles.getByRole('radio');
}

/** A node of `DOM.getDocument`, as far as {@link shownLineBox} reads it. */
interface DomNode {
    nodeId: number;
    nodeType: number;
    nodeValue?: string;
    children?: DomNode[];
    shadowRoots?: DomNode[];
    shadowRootType?: string;
    contentDocument?: DomNode;
}

/**
 * Where, on screen, the element draws a subtitle line matching `text`: the
 * line lives in the <video>'s own (user-agent) shadow tree, out of reach of
 * the page's scripts, so it is read through the DevTools protocol, whose
 * box model counts the transforms (3R-ST-SOUS-LA-BARRE). Null when no such
 * line shows right now.
 */
async function shownLineBox(
    cdp: CDPSession,
    text: RegExp
): Promise<{ top: number; bottom: number } | null> {
    const { root } = (await cdp.send('DOM.getDocument', {
        depth: -1,
        pierce: true,
    })) as unknown as { root: DomNode };
    let lineId: number | null = null;
    const walk = (node: DomNode, parentId: number, drawn: boolean): void => {
        if (lineId !== null) return;
        if (
            drawn &&
            node.nodeType === 3 &&
            text.test((node.nodeValue ?? '').trim())
        ) {
            lineId = parentId;
            return;
        }
        for (const shadow of node.shadowRoots ?? []) {
            walk(
                shadow,
                node.nodeId,
                drawn || shadow.shadowRootType === 'user-agent'
            );
        }
        for (const child of node.children ?? []) {
            walk(child, node.nodeId, drawn);
        }
        if (node.contentDocument)
            walk(node.contentDocument, node.nodeId, false);
    };
    walk(root, root.nodeId, false);
    if (lineId === null) return null;
    try {
        const { model } = (await cdp.send('DOM.getBoxModel', {
            nodeId: lineId,
        })) as unknown as { model: { border: number[] } };
        const ys = [1, 3, 5, 7].map((i) => model.border[i]);
        return { top: Math.min(...ys), bottom: Math.max(...ys) };
    } catch {
        // The line ended between the two calls.
        return null;
    }
}

const RELAY_SRC = /^http:\/\/127\.0\.0\.1:\d+\/audio-relay\/[\w-]+\?start=/;

let film: Buffer;

test.beforeAll(() => {
    film = makeSubtitledFilm();
});

test('@electron @xtream a relayed film offers its own subtitles, on the film clock', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream']);
    const portal = await createFilmPortal(film);
    let app: Awaited<ReturnType<typeof launchElectronApp>> | undefined;
    try {
        app = await launchElectronApp(dataDir, {
            args: ['--autoplay-policy=no-user-gesture-required'],
        });
        const page = app.mainWindow;
        await openSettings(page);
        await openSettingsSection(page, 'playback');
        await page.getByTestId('select-video-player').click();
        await page.getByTestId('html5').click();
        await saveSettings(page);
        await goToDashboard(page);
        await addXtreamPortal(page, {
            name: 'Subtitled portal',
            serverUrl: portal.origin,
            username: 'minimal',
            password: 'minimal',
        });
        await waitForXtreamWorkspaceReady(page);
        await page.getByRole('link', { name: 'Movies', exact: true }).click();
        await page.locator('app-grid-list mat-card').first().click();
        await page.waitForURL(/\/vod\/[^/]+\/[^/]+$/);
        const play = page.locator('[data-testid="vod-primary-action"]');
        await expect(play).toBeEnabled();
        await play.click();

        const video = page.locator('app-portal-inline-player video').first();
        await expect
            .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentSrc), {
                timeout: 20_000,
            })
            .toMatch(RELAY_SRC);

        // Both text tracks of the file are on the element, named in the
        // interface's language (English in the e2e app).
        await expect
            .poll(
                () =>
                    video.evaluate((v: HTMLVideoElement) =>
                        Array.from(v.textTracks)
                            .filter((track) => track.kind === 'subtitles')
                            .map((track) => `${track.label}|${track.language}`)
                    ),
                { timeout: 20_000 }
            )
            .toEqual(['French|fr', 'English · SDH|en']);

        // The window of the case in the app (1264 × 681). This clip is 4:3 and
        // its player stops at 720 px high, so never reaches the 960 px of the
        // side panel: the compact sheet opens, over the dock.
        await page.setViewportSize({ width: 1264, height: 681 });

        // The menu offers them; French picked shows the film's own line.
        const choices = await subtitleChoices(page, video);
        await expect(choices.filter({ hasText: 'English · SDH' })).toHaveCount(
            1
        );
        await choices.filter({ hasText: 'French' }).first().click();
        await expect
            .poll(() => video.evaluate(readFrench).then(lineFitsTheFilm), {
                timeout: 20_000,
            })
            .toBe(true);
        expect((await video.evaluate(readFrench))?.mode).toBe('showing');

        // The settings sheet covers the middle of the video: closed first. In
        // the app, its ✕ brought a control back right under the resting
        // pointer (the top corner, beside the side panel:
        // 3R-BARRE-COINCEE-SOUS-LA-SOURIS). Here the same: the pointer rests
        // on the sheet, right over the dock it hides, and the ✕ is pressed
        // without moving it — the dock comes back under the resting pointer.
        const dock = page.locator('.player-controls__bar').first();
        const dockBox = await dock.boundingBox();
        expect(dockBox).not.toBeNull();
        const pointer = {
            x: Math.round((dockBox?.x ?? 0) + (dockBox?.width ?? 0) / 2),
            y: Math.round((dockBox?.y ?? 0) + (dockBox?.height ?? 0) / 2),
        };
        const under = (selector: string) =>
            page.evaluate(
                ({ x, y, selector }) =>
                    document.elementFromPoint(x, y)?.closest(selector) !== null,
                { ...pointer, selector }
            );
        await page.mouse.move(pointer.x, pointer.y);
        expect(
            await under('[data-test-id="player-controls-settings-panel"]')
        ).toBe(true);
        await page.getByTestId('player-settings-close').dispatchEvent('click');
        await expect(
            page.getByTestId('player-controls-settings-panel')
        ).toBeHidden();
        await expect
            .poll(() => under('.player-controls__bar'), { timeout: 5_000 })
            .toBe(true);
        // The sheet closed under the pointer used to pin the dock on screen
        // for good (3R-BARRE-COINCEE), and so did a control the page brought
        // under the resting pointer (-SOUS-LA-SOURIS): left alone, the dock
        // hides — before the window changes, which would move it away from
        // the pointer.
        await expect(dock).not.toHaveClass(/player-controls__bar--visible/, {
            timeout: 15_000,
        });

        // 3R-ST-SOUS-LA-BARRE: the line the element draws, measured with the
        // dock hidden, then shown, then hidden again — on a small player,
        // where the dock is taller than the 3em the line usually sits at.
        // The player is let shrink to the smaller window before the line is
        // measured.
        const videoHeight = () =>
            video.evaluate((v: HTMLVideoElement) =>
                Math.round(v.getBoundingClientRect().height)
            );
        const biggerHeight = await videoHeight();
        await page.setViewportSize({ width: 1264, height: 520 });
        await expect
            .poll(videoHeight, { timeout: 5_000 })
            .toBeLessThan(biggerHeight);
        const cdp = await app.electronApp.context().newCDPSession(page);
        const LINE = /^Bonjour \d+$/;
        const look = async () => ({
            line: await shownLineBox(cdp, LINE),
            dockShows: /player-controls__bar--visible/.test(
                (await dock.getAttribute('class')) ?? ''
            ),
            dockTop: Math.round((await dock.boundingBox())?.y ?? Number.NaN),
            ...(await video.evaluate((v: HTMLVideoElement) => {
                const shell = v.closest('.html-video-player-shell');
                return {
                    videoBottom: Math.round(v.getBoundingClientRect().bottom),
                    videoHeight: Math.round(v.getBoundingClientRect().height),
                    time: Math.round(v.currentTime * 10) / 10,
                    lift:
                        shell instanceof HTMLElement
                            ? shell.style.getPropertyValue(
                                  '--player-captions-lift'
                              )
                            : null,
                };
            })),
        });
        type Look = Awaited<ReturnType<typeof look>>;
        // Polls until `ok` holds on a line that stands still: the line glides
        // 220 ms to each new place (when the dock comes or goes, and when the
        // player's size changes its 3em), so a look taken on the way reads a
        // place it never keeps (seen at 09:49: the rest read 7 px too high,
        // just after the window shrank). Two looks in a row, 300 ms apart,
        // must agree. On a timeout the last look is printed. `keepUp` moves
        // the pointer a little each time, which keeps the dock up.
        const still = (a: Look, b: Look) =>
            a.line !== null &&
            b.line !== null &&
            Math.abs(a.line.bottom - b.line.bottom) < 0.5 &&
            a.videoBottom === b.videoBottom;
        const waitFor = async (
            what: string,
            ok: (seen: Look) => boolean,
            keepUp = false
        ): Promise<Look> => {
            let seen: Look | undefined;
            let wiggle = 0;
            await expect
                .poll(
                    async () => {
                        if (keepUp) {
                            await video.hover({
                                position: { x: 40 + (wiggle++ % 2), y: 40 },
                            });
                        }
                        const before = seen;
                        seen = await look();
                        return before !== undefined &&
                            still(before, seen) &&
                            ok(seen)
                            ? what
                            : JSON.stringify(seen);
                    },
                    { timeout: 15_000, intervals: [300] }
                )
                .toBe(what);
            await page.screenshot({
                path: test
                    .info()
                    .outputPath(`${what.replace(/\W+/g, '-')}.png`),
            });
            console.log(`${what}: ${JSON.stringify(seen)}`);
            return seen as Look;
        };

        // At rest the line keeps its usual place, a little above the bottom
        // of the picture (video.js's 3em) — never flat on the bottom edge.
        const resting = await waitFor(
            'resting',
            (s) =>
                s.line !== null &&
                !s.dockShows &&
                s.videoBottom - s.line.bottom >= 20
        );
        // Read from the bottom of the picture: hovering the video scrolls it
        // into view, so the page may move between two looks (seen at 09:37,
        // the picture's bottom from 246 to 575 px), the line with it.
        const above = (s: Look) =>
            s.line === null ? Number.NaN : s.videoBottom - s.line.bottom;
        const restAbove = above(resting);
        // While the dock shows, the line goes up above it — it used to stay
        // where it was, under the dock.
        await waitFor(
            'lifted',
            (s) =>
                s.line !== null &&
                s.dockShows &&
                s.line.bottom <= s.dockTop + 1 &&
                above(s) > restAbove + 5,
            true
        );
        // Left alone again, the dock hides and the line comes back down.
        await expect(dock).not.toHaveClass(/player-controls__bar--visible/, {
            timeout: 15_000,
        });
        await waitFor(
            'back',
            (s) =>
                s.line !== null &&
                !s.dockShows &&
                s.videoHeight === resting.videoHeight &&
                Math.abs(above(s) - restAbove) <= 2
        );

        // A jump restarts the relay further on; the lines follow the film.
        const before = await video.evaluate(readFrench);
        await video.hover();
        await page.keyboard.press('ArrowRight');
        await expect
            .poll(
                () =>
                    video.evaluate((v: HTMLVideoElement) =>
                        Number(/[?&]start=([\d.]+)/.exec(v.currentSrc)?.[1])
                    ),
                { timeout: 10_000 }
            )
            .toBeGreaterThan((before?.filmSeconds ?? 0) + 3);
        await expect
            .poll(() => video.evaluate(readFrench).then(lineFitsTheFilm), {
                timeout: 20_000,
            })
            .toBe(true);
    } finally {
        try {
            if (app) await closeElectronApp(app);
        } finally {
            await portal.close();
        }
    }
});
