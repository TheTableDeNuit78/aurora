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
 * one of the film's second — after a jump too. A third track, German, is
 * pictures as on a Blu-ray (idea 17): the menu says so, and it shows them.
 */
import type { CDPSession, Locator, Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    resetMockServers,
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    createFilmPortal,
    FILM_SECONDS,
    makeTestFilm,
    pictureSecond,
    type TestFilm,
    withPictureSubtitles,
} from './xtream-film-subtitles.fixture';
import { choosePlayer } from './xtream-live-format.fixture';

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

/** The picture on the film (idea 17); null while there is none. */
function shownPicture(element: HTMLVideoElement) {
    const image = element.parentElement?.querySelector<HTMLImageElement>(
        'app-subtitle-picture img'
    );
    if (!image || image.hidden || !image.complete) return null;
    const start = Number(
        /[?&]start=([\d.]+)/.exec(element.currentSrc)?.[1] ?? NaN
    );
    const box = image.getBoundingClientRect();
    const film = element.getBoundingClientRect();
    return {
        filmSeconds: start + element.currentTime,
        width: image.naturalWidth,
        /** Its middle and its foot, as shares of the video's box. */
        middle: (box.left + box.width / 2 - film.left) / film.width,
        foot: (box.bottom - film.top) / film.height,
    };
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
 * The subtitle lines the element draws that match `text`, in the order of
 * their boxes: they live in the <video>'s own (user-agent) shadow tree, out
 * of reach of the page's scripts, so they are read through the DevTools
 * protocol. `parentId`: the node that holds the text.
 */
async function drawnLines(
    cdp: CDPSession,
    text: RegExp
): Promise<{ parentId: number; text: string }[]> {
    const { root } = (await cdp.send('DOM.getDocument', {
        depth: -1,
        pierce: true,
    })) as unknown as { root: DomNode };
    const lines: { parentId: number; text: string }[] = [];
    const walk = (node: DomNode, parentId: number, drawn: boolean): void => {
        const value = (node.nodeValue ?? '').trim();
        if (drawn && node.nodeType === 3 && text.test(value)) {
            lines.push({ parentId, text: value });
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
    return lines;
}

/**
 * Where, on screen, the element draws a subtitle line matching `text`: the
 * protocol's box model counts the transforms (3R-ST-SOUS-LA-BARRE). Null
 * when no such line shows right now.
 */
async function shownLineBox(
    cdp: CDPSession,
    text: RegExp
): Promise<{ top: number; bottom: number } | null> {
    const line = (await drawnLines(cdp, text)).at(0);
    if (!line) return null;
    try {
        const { model } = (await cdp.send('DOM.getBoxModel', {
            nodeId: line.parentId,
        })) as unknown as { model: { border: number[] } };
        const ys = [1, 3, 5, 7].map((i) => model.border[i]);
        return { top: Math.min(...ys), bottom: Math.max(...ys) };
    } catch {
        // The line ended between the two calls.
        return null;
    }
}

/**
 * The French line on, and every line drawn at that same moment; null when
 * the line changed meanwhile, or between two lines.
 */
async function lineOnAndDrawn(
    video: Locator,
    cdp: CDPSession
): Promise<{ on: string[]; drawn: string[] } | null> {
    const before = await video.evaluate(readFrench);
    const drawn = await drawnLines(cdp, /^Bonjour \d+$/);
    const after = await video.evaluate(readFrench);
    if (before?.texts.length !== 1 || before.texts[0] !== after?.texts[0])
        return null;
    return { on: before.texts, drawn: drawn.map(({ text }) => text) };
}

const RELAY_SRC = /^http:\/\/127\.0\.0\.1:\d+\/audio-relay\/[\w-]+\?start=/;

let film: TestFilm;

test.beforeAll(() => {
    film = withPictureSubtitles(makeTestFilm('matroska-ac3', true));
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
        await choosePlayer(page);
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

        // The three tracks of the file are on the element, named in the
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
            .toEqual(['French|fr', 'English · SDH|en', 'German|de']);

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
        // 3R-ST-VOILE: the dock's backdrop, which covered 55% of the player
        // (the lifted line under it kept half its light).
        const scrim = page.locator('.player-controls__bottom-scrim').first();
        const look = async () => ({
            line: await shownLineBox(cdp, LINE),
            dockShows: /player-controls__bar--visible/.test(
                (await dock.getAttribute('class')) ?? ''
            ),
            dockTop: Math.round((await dock.boundingBox())?.y ?? Number.NaN),
            scrimTop: Math.round((await scrim.boundingBox())?.y ?? Number.NaN),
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
        // where it was, under the dock. The backdrop backs the dock only: its
        // top sits 40px (its fade) above the dock, not over the lifted line.
        const lifted = await waitFor(
            'lifted',
            (s) =>
                s.line !== null &&
                s.dockShows &&
                s.line.bottom <= s.dockTop + 1 &&
                above(s) > restAbove + 5,
            true
        );
        expect(
            Math.abs(lifted.dockTop - lifted.scrimTop - 40)
        ).toBeLessThanOrEqual(1);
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
        // Pressed early in a second of the element, « Bonjour 2T + 5 » of the
        // new clock passes under the time T it still holds: that line, drawn
        // at once, stayed on the picture beside the right one
        // (3R-SOUS-TITRES-DEUX-A-LA-FOIS-APRES-SAUT-F5).
        await video.hover();
        await video.evaluate(
            (v: HTMLVideoElement) =>
                new Promise<void>((resolve) => {
                    const look = () => {
                        if (v.currentTime % 1 < 0.3) resolve();
                        else setTimeout(look, 10);
                    };
                    look();
                })
        );
        const before = await video.evaluate(readFrench);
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
        // One look, not a poll for the right answer: the line left behind
        // goes away by itself once its own second has passed.
        let shown = null as Awaited<ReturnType<typeof lineOnAndDrawn>>;
        await expect
            .poll(
                async () => (shown = await lineOnAndDrawn(video, cdp)) !== null,
                { timeout: 10_000, intervals: [100] }
            )
            .toBe(true);
        console.log(`jump at ${before?.filmSeconds}: ${JSON.stringify(shown)}`);
        expect(shown).toEqual({
            on: [expect.stringMatching(LINE)],
            drawn: shown?.on,
        });

        // Idea 17: the Blu-ray's track. The menu says it is pictures, and has
        // no size nor colour for it; the picture on the film is its second's,
        // in the middle, near the foot, and no text line stays with it.
        const again = await subtitleChoices(page, video);
        const style = page.getByTestId('player-controls-subtitle-style');
        await expect(style).toBeVisible();
        await again.filter({ hasText: 'German · as pictures' }).click();
        await expect(style).toBeHidden();
        await page.getByTestId('player-settings-close').click();
        await expect
            .poll(
                async () => {
                    const picture = await video.evaluate(shownPicture);
                    if (!picture) return 'none';
                    const n = pictureSecond(picture.width);
                    return n - 0.35 <= picture.filmSeconds &&
                        picture.filmSeconds <= n + 1.85 &&
                        Math.abs(picture.middle - 0.5) < 0.01 &&
                        picture.foot > 0.6 &&
                        picture.foot <= 1
                        ? 'in its place'
                        : JSON.stringify(picture);
                },
                { timeout: 20_000, intervals: [100] }
            )
            .toBe('in its place');
        await page.screenshot({
            path: test.info().outputPath('picture-subtitle.png'),
        });
        // read once: a retry would wait a line left behind out
        expect(await drawnLines(cdp, LINE)).toEqual([]);
    } finally {
        try {
            if (app) await closeElectronApp(app);
        } finally {
            await portal.close();
        }
    }
});

/**
 * The portal's film in the HTML5 player, until the relay plays it.
 * `beforeFilm` runs in the settings, the player chosen.
 */
async function playRelayedFilm(
    page: Page,
    origin: string,
    beforeFilm: (page: Page) => Promise<void> = async () => undefined
): Promise<Locator> {
    await choosePlayer(page);
    await beforeFilm(page);
    await goToDashboard(page);
    await addXtreamPortal(page, {
        name: 'Subtitled portal',
        serverUrl: origin,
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
    return video;
}

/** The first line placed on « French » that starts at `from` s or later. */
function frenchLineFrom(
    element: HTMLVideoElement,
    from: number
): { text: string; start: number } | null {
    const french = Array.from(element.textTracks).find(
        (track) => track.language === 'fr' && track.kind === 'subtitles'
    );
    const cue = Array.from(french?.cues ?? []).find(
        (placed) => placed.startTime >= from
    );
    return cue ? { text: (cue as VTTCue).text, start: cue.startTime } : null;
}

/** Where the line `text` of « French » starts on the element now. */
function frenchStartOf(element: HTMLVideoElement, text: string): number | null {
    const french = Array.from(element.textTracks).find(
        (track) => track.language === 'fr' && track.kind === 'subtitles'
    );
    const cue = Array.from(french?.cues ?? []).find(
        (placed) => (placed as VTTCue).text === text
    );
    return cue ? cue.startTime : null;
}

/** The film with its sound said to be in `language` (ISO 639-2). */
function withSoundLanguage(base: TestFilm, language: string): TestFilm {
    const ffmpeg = require('ffmpeg-static') as string;
    const dir = mkdtempSync(join(tmpdir(), 'aurora-subs-sound-'));
    try {
        const input = join(dir, `in.${base.extension}`);
        const output = join(dir, `out.${base.extension}`);
        writeFileSync(input, base.bytes);
        execFileSync(ffmpeg, [
            '-hide_banner',
            '-loglevel',
            'error',
            '-i',
            input,
            '-map',
            '0',
            '-c',
            'copy',
            '-metadata:s:a:0',
            `language=${language}`,
            output,
        ]);
        return { ...base, bytes: readFileSync(output) };
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

test("@electron @xtream « show subtitles » on shows the film's track of the interface language by itself (3R-ST-FILM-PREFERENCE)", async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream']);
    // The test film, its sound in French; the e2e app speaks English: the
    // rule shows the first English track not forced, « English · SDH ».
    const portal = await createFilmPortal(withSoundLanguage(film, 'fre'));
    let app: Awaited<ReturnType<typeof launchElectronApp>> | undefined;
    try {
        app = await launchElectronApp(dataDir, {
            args: ['--autoplay-policy=no-user-gesture-required'],
        });
        const page = app.mainWindow;
        const video = await playRelayedFilm(page, portal.origin, async () => {
            const showCaptions = page.locator(
                'mat-slide-toggle[formcontrolname="showCaptions"] [role="switch"]'
            );
            await showCaptions.scrollIntoViewIfNeeded();
            await setSwitch(showCaptions, true);
            await saveSettings(page);
        });

        // The relay's sound, as the element lists it: French, playing.
        await expect
            .poll(
                () =>
                    video.evaluate((v: HTMLVideoElement) =>
                        Array.from(
                            (
                                v as unknown as {
                                    audioTracks?: ArrayLike<{
                                        enabled: boolean;
                                        language: string;
                                    }>;
                                }
                            ).audioTracks ?? []
                        )
                            .filter((sound) => sound.enabled)
                            .map((sound) => sound.language)
                    ),
                { timeout: 20_000 }
            )
            .toEqual([expect.stringMatching(/^(?:fr|fre|fra)$/)]);

        // No click: « English · SDH » shows by itself, « French » not.
        const modes = () =>
            video.evaluate((v: HTMLVideoElement) =>
                Array.from(v.textTracks)
                    .filter((track) => track.kind === 'subtitles')
                    .map((track) => `${track.label}|${track.mode}`)
            );
        await expect
            .poll(modes, { timeout: 20_000 })
            .toEqual([
                'French|hidden',
                'English · SDH|showing',
                'German|hidden',
            ]);
        // Its line on screen: the film's « Hello N ».
        await expect
            .poll(
                () =>
                    video.evaluate((v: HTMLVideoElement) => {
                        const english = Array.from(v.textTracks).find(
                            (track) => track.language === 'en'
                        );
                        return Array.from(english?.activeCues ?? []).map(
                            (cue) => (cue as VTTCue).text
                        );
                    }),
                { timeout: 20_000 }
            )
            .toEqual([expect.stringMatching(/^Hello \d+$/)]);

        // The menu shows it chosen.
        const choices = await subtitleChoices(page, video);
        await expect(
            choices.filter({ hasText: 'English · SDH' })
        ).toHaveAttribute('aria-checked', 'true');
        await expect(
            choices.filter({ hasText: 'French' }).first()
        ).toHaveAttribute('aria-checked', 'false');
    } finally {
        try {
            if (app) await closeElectronApp(app);
        } finally {
            await portal.close();
        }
    }
});

/** A subtitle file of one's own: « Fichier N » from second N to N + 1.5. */
function subtitleFile(): string {
    const time = (seconds: number) => {
        const whole = Math.floor(seconds);
        const ms = Math.round((seconds - whole) * 1000);
        return `00:00:${String(whole).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
    };
    const lines = ['WEBVTT', ''];
    for (let n = 1; n < FILM_SECONDS - 1; n += 2) {
        lines.push(`${time(n)} --> ${time(n + 1.5)}`, `Fichier ${n}`, '');
    }
    return lines.join('\n');
}

/** What the loaded file « mine.vtt » shows, at which second of the film. */
function readFile(element: HTMLVideoElement): ShownLine | null {
    const start = Number(
        /[?&]start=([\d.]+)/.exec(element.currentSrc)?.[1] ?? NaN
    );
    const file = Array.from(element.textTracks).find(
        (track) => track.label === 'mine.vtt'
    );
    if (!file) return null;
    const texts = Array.from(file.activeCues ?? []).map(
        (cue) => (cue as VTTCue).text
    );
    return {
        filmSeconds: start + element.currentTime,
        texts,
        mode: file.mode,
    };
}

/** « Fichier N » is on screen from second N to N + 1.5 of the film. */
function fileFitsTheFilm(line: ShownLine | null): boolean {
    if (!line || line.texts.length !== 1) return false;
    const n = Number(/^Fichier (\d+)$/.exec(line.texts[0])?.[1] ?? NaN);
    return n - 0.35 <= line.filmSeconds && line.filmSeconds <= n + 1.85;
}

test('@electron @xtream a subtitle file loaded on a relayed film follows its jumps (3R-SOUS-TITRES-FICHIER-FILM-RELAYE-DECALES-F5); the subtitle delay moves the film’s own lines, exactly (C291 b)', async ({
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
        const video = await playRelayedFilm(page, portal.origin);
        await page.setViewportSize({ width: 1264, height: 681 });
        const relayStart = () =>
            video.evaluate((v: HTMLVideoElement) =>
                Number(/[?&]start=([\d.]+)/.exec(v.currentSrc)?.[1])
            );
        const fileFits = () => video.evaluate(readFile).then(fileFitsTheFilm);

        // ⚙ « Load subtitle file… », the real file picker answered.
        await subtitleChoices(page, video);
        const chooser = page.waitForEvent('filechooser');
        await page.getByTestId('player-controls-load-subtitle').click();
        await (
            await chooser
        ).setFiles({
            name: 'mine.vtt',
            mimeType: 'text/vtt',
            buffer: Buffer.from(subtitleFile()),
        });
        await expect
            .poll(() => video.evaluate(readFile).then((line) => line?.mode), {
                timeout: 10_000,
            })
            .toBe('showing');
        await page.getByTestId('player-settings-close').dispatchEvent('click');
        await expect(
            page.getByTestId('player-controls-settings-panel')
        ).toBeHidden();

        // Each jump restarts the relay on another second of the film; the
        // element counts from there. The file's line on screen must be the
        // one of the film's second — before the fix it was the one of the
        // element's, as far off as the relay's start.
        await video.hover();
        for (const key of ['ArrowRight', 'ArrowRight', 'ArrowLeft']) {
            const from = (await video.evaluate(readFile))?.filmSeconds ?? 0;
            await page.keyboard.press(key);
            await expect
                .poll(
                    async () =>
                        key === 'ArrowRight'
                            ? (await relayStart()) > from + 3
                            : (await relayStart()) < from - 3,
                    { timeout: 10_000 }
                )
                .toBe(true);
            const start = await relayStart();
            await expect.poll(fileFits, { timeout: 20_000 }).toBe(true);
            console.log(
                `${key} from ${from}: start ${start}, ${JSON.stringify(
                    await video.evaluate(readFile)
                )}`
            );
        }

        // The film's own French line, and its delay (C291 b; it was its own
        // test, from the same start).
        const choices = await subtitleChoices(page, video);
        await choices.filter({ hasText: 'French' }).first().click();
        await expect
            .poll(() => video.evaluate(readFrench).then(lineFitsTheFilm), {
                timeout: 20_000,
            })
            .toBe(true);

        // A film track shows: the panel offers its delay.
        const delay = page.getByTestId('player-controls-subtitle-delay');
        await expect(delay).toBeVisible();
        // A line already placed, 2 s or more into the relay (never at 0).
        await expect
            .poll(() => video.evaluate(frenchLineFrom, 2), { timeout: 20_000 })
            .not.toBeNull();
        // Placed lines stay placed: the same line read once more.
        const line = await video.evaluate(frenchLineFrom, 2);
        if (!line) throw new Error('No line placed on « French »');
        const { text, start } = line;
        const startOf = () => video.evaluate(frenchStartOf, text);

        // « + » once: the same line a tenth of a second later.
        await delay
            .getByRole('button', { name: 'Show subtitles later' })
            .click();
        await expect
            .poll(startOf, { timeout: 10_000 })
            .toBeCloseTo(start + 0.1, 6);

        // Back to 0: exactly where it was.
        await delay
            .getByRole('button', { name: 'Reset subtitle delay' })
            .click();
        await expect.poll(startOf, { timeout: 10_000 }).toBe(start);

        // No subtitle shown: no delay offered.
        await choices.filter({ hasText: 'Off' }).first().click();
        await expect(delay).toHaveCount(0);
    } finally {
        try {
            if (app) await closeElectronApp(app);
        } finally {
            await portal.close();
        }
    }
});
