import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { pictureForCase } from './case-picture.helpers';
import { expect, test } from './fixtures';
import { createPwaMockIdentity, resetPwaMockServers } from './pwa-mock-state';
import {
    interceptXtreamRequests,
    MOCK_SERVER,
    playFirstSeriesEpisode,
    rewriteSeriesEpisodesToMp4,
    selectWebPlayer,
} from './xtream-series-playback.fixture';

// ---------------------------------------------------------------------------
// H26-5-4 — Hugo, 26 Nov 2026 at 23:48, on a capture of the sheet's player:
// « j'ai pris un screen quand je regarde une serie ou film on peut mieux
// faire ? ». A 2.39:1 film sat letterboxed in a 16:9 box docked left, with
// ≈ 500 px of blurred stage between it and « À suivre ». The box now takes
// the image's shape, the largest that fits, centred in the room the rail
// leaves; the rail keeps the width it had.
// ---------------------------------------------------------------------------

/** 86 × 36 VP8, 2 fps, 30 s: a 2.39:1 image (the stock clip is 16:9). */
const WIDE_CLIP = readFileSync(
    join(__dirname, 'fixtures/playback/episode-wide.webm')
);
const WIDE = 86 / 36;
/** 320 × 180, a red 2.39:1 film between black bars drawn in the file. */
const LETTERBOXED_CLIP = readFileSync(
    join(__dirname, 'fixtures/playback/episode-letterboxed.webm')
);
/** A 16:9 screen, for the player in fullscreen. */
const SCREEN = { width: 1280, height: 720 };

test.use({ testIdAttribute: 'data-test-id' });
/** Keep in sync with `.player-shell__viewport--with-rail`. */
const RAIL_PADDING = 12;
const RAIL_GAP = 18;
const RAIL_MAX = 440;

/** Every episode stream answers with the clip of the moment. */
async function routeEpisodeImage(
    page: Page,
    clipNow: () => Buffer
): Promise<void> {
    await page.route(
        (url) =>
            url.origin === MOCK_SERVER && url.pathname.startsWith('/series/'),
        async (route) => {
            const clip = clipNow();
            const range = /^bytes=(\d+)-(\d*)$/u.exec(
                route.request().headers()['range'] ?? ''
            );
            const last = clip.length - 1;
            const start = range ? Number(range[1]) : 0;
            const end = range?.[2] ? Math.min(Number(range[2]), last) : last;
            await route.fulfill({
                status: range ? 206 : 200,
                headers: {
                    'accept-ranges': 'bytes',
                    'content-length': String(end - start + 1),
                    'content-type': 'video/webm',
                    ...(range
                        ? {
                              'content-range': `bytes ${start}-${end}/${clip.length}`,
                          }
                        : {}),
                },
                body: clip.subarray(start, end + 1),
            });
        }
    );
}

interface Box {
    left: number;
    right: number;
    top: number;
    bottom: number;
    width: number;
    height: number;
}

interface StageLayout {
    stage: Box;
    view: Box;
    rail: Box | null;
    /** The picture inside the `<video>` box (object-fit: contain). */
    image: Box;
    natural: { width: number; height: number };
}

function stageLayout(stage: Locator): Promise<StageLayout> {
    return stage.evaluate((element) => {
        const box = (node: Element): Box => {
            const r = node.getBoundingClientRect();
            return {
                left: r.left,
                right: r.right,
                top: r.top,
                bottom: r.bottom,
                width: r.width,
                height: r.height,
            };
        };
        const view = element.querySelector(':scope > app-web-player-view');
        const video = view?.querySelector('video');
        const rail = element.querySelector(':scope > .player-shell__rail');
        if (!view || !video) throw new Error('no player in the stage');
        const frame = box(video);
        const ratio = video.videoWidth / video.videoHeight;
        const width = Math.min(frame.width, frame.height * ratio);
        const height = width / ratio;
        const left = frame.left + (frame.width - width) / 2;
        const top = frame.top + (frame.height - height) / 2;
        return {
            stage: box(element),
            view: box(view),
            rail: rail ? box(rail) : null,
            image: {
                left,
                right: left + width,
                top,
                bottom: top + height,
                width,
                height,
            },
            natural: { width: video.videoWidth, height: video.videoHeight },
        };
    });
}

/**
 * Notes whether « À suivre » is beside the player on the stage's very first
 * image: a ResizeObserver speaks after that image is laid out, before it is
 * painted. Asked before the page loads; the answer, once the player is there.
 */
async function railOnTheFirstImage(
    page: Page
): Promise<() => Promise<boolean | undefined>> {
    await page.addInitScript(() => {
        const image = new ResizeObserver(([{ target }]) => {
            image.disconnect();
            Object.assign(window, {
                railFirst: !!target.querySelector('.player-shell__rail'),
            });
        });
        new MutationObserver((_, births) => {
            const stage = document.querySelector('.player-shell__viewport');
            if (stage) {
                births.disconnect();
                image.observe(stage);
            }
        }).observe(document, { childList: true, subtree: true });
    });
    return () =>
        page.evaluate(
            () => (window as unknown as { railFirst?: boolean }).railFirst
        );
}

async function fullscreen(page: Page, player: Locator): Promise<void> {
    await player.hover();
    await player.getByRole('button', { name: 'Enter fullscreen' }).click();
    await expect
        .poll(() => page.evaluate(() => !!document.fullscreenElement))
        .toBe(true);
}

/**
 * The brightest channel (0 to 255) drawn near the top of the screen, in the
 * middle, the controls left out: a black bar, or the film.
 */
function lightAtTheTop(page: Page): Promise<number> {
    return lightAt(
        page,
        { x: SCREEN.width / 2, y: SCREEN.height * 0.05 },
        'app-player-controls, .cdk-overlay-container { opacity: 0 !important; }'
    );
}

/** Where it is on the screen, which has to show it. */
async function placeOf(shown: Locator) {
    const place = await shown.boundingBox();
    if (!place) throw new Error('not on the screen');
    return place;
}

/** The pointer over the bar, at that share of the film. */
async function pointAt(bar: Locator, share: number): Promise<void> {
    const { width, height } = await placeOf(bar);
    await bar.hover({ position: { x: width * share, y: height / 2 } });
}

async function lightAt(
    page: Page,
    point: { x: number; y: number },
    style?: string
): Promise<number> {
    const shot = await page.screenshot({
        clip: { ...point, width: 1, height: 1 },
        style,
    });
    return page.evaluate(
        async (bytes) => {
            const bitmap = await createImageBitmap(
                new Blob([Uint8Array.from(bytes)], { type: 'image/png' })
            );
            const ink = new OffscreenCanvas(1, 1).getContext('2d');
            ink?.drawImage(bitmap, 0, 0);
            return Math.max(
                ...(ink?.getImageData(0, 0, 1, 1).data.slice(0, 3) ?? [-1])
            );
        },
        [...shot]
    );
}

/**
 * What keeps Chromium from handing the picture to the graphics card as it
 * is: an effect on the video or around it, or a blur of what lies behind laid
 * over it. The film then costs more to draw, and nothing says so (Chromium's
 * `dc_layer_overlay.cc`; Electron's issue 40054).
 */
function effectsOnThePicture(video: Locator): Promise<string[]> {
    return video.evaluate((element) => {
        const found: string[] = [];
        const name = (node: Element) =>
            `${node.localName}.${node.getAttribute('class') ?? ''}`;
        for (
            let node: Element | null = element;
            node;
            node = node.parentElement
        ) {
            const style = getComputedStyle(node);
            if (
                style.filter !== 'none' ||
                style.opacity !== '1' ||
                style.mixBlendMode !== 'normal' ||
                style.maskImage !== 'none'
            ) {
                found.push(`on ${name(node)}`);
            }
        }
        const picture = element.getBoundingClientRect();
        const screen = document.fullscreenElement ?? document.body;
        for (const node of screen.querySelectorAll('*')) {
            if (getComputedStyle(node).backdropFilter === 'none') continue;
            const box = node.getBoundingClientRect();
            if (
                node.checkVisibility({ visibilityProperty: true }) &&
                Math.min(box.right, picture.right) >
                    Math.max(box.left, picture.left) &&
                Math.min(box.bottom, picture.bottom) >
                    Math.max(box.top, picture.top)
            ) {
                found.push(`over it, ${name(node)}`);
            }
        }
        return found;
    });
}

test.describe('Aurora: the sheet player takes the shape of its image (H26-5-4)', () => {
    test('@xtream a 2.39:1 episode fills its stage, centred, beside « À suivre » or alone; in fullscreen, the picture button takes the black bars away and the bar shows what was seen', async ({
        page,
        request,
    }, testInfo) => {
        test.setTimeout(90_000);
        const identity = createPwaMockIdentity(testInfo.parallelIndex);
        await resetPwaMockServers(request, identity);
        await page.goto('/');
        await interceptXtreamRequests(page);
        await rewriteSeriesEpisodesToMp4(page);
        let clip = WIDE_CLIP;
        await routeEpisodeImage(page, () => clip);
        await selectWebPlayer(page, 'HTML5 video player');
        await page.setViewportSize({ width: 1920, height: 760 });
        const railFirst = await railOnTheFirstImage(page);
        const { playerView, video } = await playFirstSeriesEpisode(
            page,
            request,
            identity
        );
        await expect(video).toBeVisible();
        await expect
            .poll(() =>
                video.evaluate(
                    (element: HTMLVideoElement) => element.videoWidth
                )
            )
            .toBe(86);
        await video.evaluate((element: HTMLVideoElement) => element.pause());
        const stage = page.locator(
            'app-portal-inline-player .player-shell__viewport'
        );

        // 1. Wide and short, « À suivre » docked: the rail keeps its width
        // (what a 16:9 player leaves, up to 440 px) at the right edge, and
        // the picture fills the room on its left, centred in it. From the
        // first image: the player never shows large and alone before it
        // (5-EPISODE-COLONNE-SUIVANTS-1RE-IMAGE-F7).
        await expect(stage.locator('.player-shell__rail')).toBeVisible();
        expect(await railFirst()).toBe(true);
        await expect(async () => {
            const layout = await stageLayout(stage);
            expect(layout.natural).toEqual({ width: 86, height: 36 });
            const rail = layout.rail;
            expect(rail).not.toBeNull();
            if (!rail) return;
            const innerLeft = layout.stage.left + RAIL_PADDING;
            const innerHeight = layout.stage.height - RAIL_PADDING * 2;
            const available =
                layout.stage.width -
                RAIL_PADDING * 2 -
                (innerHeight * 16) / 9 -
                RAIL_GAP;
            expect(rail.width).toBeCloseTo(Math.min(RAIL_MAX, available), 0);
            expect(rail.right).toBeCloseTo(
                layout.stage.right - RAIL_PADDING,
                0
            );
            const room = rail.left - RAIL_GAP - innerLeft;
            // The picture fills the room's height or its width.
            expect(
                Math.max(
                    layout.image.height / innerHeight,
                    layout.image.width / room
                )
            ).toBeGreaterThan(0.99);
            // Never smaller than in the 16:9 box it had.
            expect(layout.image.width).toBeGreaterThanOrEqual(
                (innerHeight * 16) / 9 - 1
            );
            const leftGap = layout.view.left - innerLeft;
            const rightGap = rail.left - RAIL_GAP - layout.view.right;
            expect(Math.abs(leftGap - rightGap)).toBeLessThanOrEqual(2);
            expect(leftGap).toBeGreaterThanOrEqual(-1);
        }).toPass({ timeout: 10_000 });
        await stage.screenshot({
            path: testInfo.outputPath('wide-with-rail.png'),
        });
        // read once: an effect there for a moment is already one too many.
        expect(await effectsOnThePicture(video)).toEqual([]);

        // 2. Wide, but too narrow for the rail: the picture fills the
        // stage's height or width, centred.
        const chrome = 1920 - (await stageLayout(stage)).stage.width;
        await page.setViewportSize({
            width: Math.round(chrome + 1030),
            height: 700,
        });
        await expect(stage.locator('.player-shell__rail')).toHaveCount(0);
        await expect(async () => {
            const layout = await stageLayout(stage);
            expect(layout.stage.width / layout.stage.height).toBeGreaterThan(
                16 / 9 + 0.1
            );
            expect(
                Math.max(
                    layout.image.height / layout.stage.height,
                    layout.image.width / layout.stage.width
                )
            ).toBeGreaterThan(0.99);
            const leftGap = layout.view.left - layout.stage.left;
            const rightGap = layout.stage.right - layout.view.right;
            expect(Math.abs(leftGap - rightGap)).toBeLessThanOrEqual(2);
        }).toPass({ timeout: 10_000 });
        await stage.screenshot({
            path: testInfo.outputPath('wide-alone.png'),
        });

        // 3. A 16:9 stage: the box spans it, nothing spills out.
        await page.setViewportSize({ width: 1100, height: 900 });
        await expect(async () => {
            const layout = await stageLayout(stage);
            expect(layout.view.left).toBeGreaterThanOrEqual(
                layout.stage.left - 1
            );
            expect(layout.view.right).toBeLessThanOrEqual(
                layout.stage.right + 1
            );
            expect(layout.image.width / layout.stage.width).toBeGreaterThan(
                0.99
            );
            expect(layout.image.width / layout.image.height).toBeCloseTo(
                WIDE,
                1
            );
        }).toPass({ timeout: 10_000 });

        // 4. 3R-FORMAT-IMAGE-LECTEUR-F1 (Hugo, 22 Dec 2026 at 09:22: « Des
        // fois, il a des barres noires en haut et en bas de l'écran ») — a
        // 16:9 screen, full: bars above and below this film. One press fills
        // the screen; the next is the whole film again (enlarged would look
        // the same: skipped).
        const format = page.getByTestId('player-controls-picture-format');
        await page.setViewportSize(SCREEN);
        await fullscreen(page, playerView);
        await expect(format).toHaveAccessibleName('Picture format: Whole');
        await expect.poll(() => lightAtTheTop(page)).toBeLessThan(40);
        await page.screenshot({ path: testInfo.outputPath('whole.png') });
        await format.click();
        await expect(format).toHaveAccessibleName('Picture format: Filled');
        await expect.poll(() => lightAtTheTop(page)).toBeGreaterThan(100);
        await page.screenshot({ path: testInfo.outputPath('filled.png') });
        await format.click();
        await expect(format).toHaveAccessibleName('Picture format: Whole');
        await expect.poll(() => lightAtTheTop(page)).toBeLessThan(40);

        // ⚙ has the ones that distort: 4:3 is that shape, whatever the room.
        await page.getByTestId('player-controls-settings-button').click();
        await page
            .getByTestId('player-settings-aspect')
            .getByRole('radio', { name: '4:3' })
            .click();
        await expect
            .poll(async () => {
                const box = await video.boundingBox();
                return box ? box.width / box.height : 0;
            })
            .toBeCloseTo(4 / 3, 2);
        // The wheel open changes nothing to that; read once, as above.
        expect(await effectsOnThePicture(video)).toEqual([]);
        await page.getByTestId('player-settings-close').click();
        await format.click();
        await expect(format).toHaveAccessibleName('Picture format: Whole');

        // The next episode is a 16:9 file with the bars drawn in it: filling
        // the screen would change nothing, one press enlarges past them.
        await page.evaluate(() => document.exitFullscreen());
        clip = LETTERBOXED_CLIP;
        await playerView.hover();
        await page.getByTestId('player-controls-next-episode').click();
        await expect
            .poll(() =>
                video.evaluate(
                    (element: HTMLVideoElement) => element.videoWidth
                )
            )
            .toBe(320);
        await video.evaluate((element: HTMLVideoElement) => element.pause());
        await fullscreen(page, playerView);
        await expect.poll(() => lightAtTheTop(page)).toBeLessThan(40);
        await page.screenshot({ path: testInfo.outputPath('bars.png') });
        await format.click();
        await expect(format).toHaveAccessibleName('Picture format: Enlarged');
        await expect.poll(() => lightAtTheTop(page)).toBeGreaterThan(100);
        await page.screenshot({ path: testInfo.outputPath('enlarged.png') });
        await format.click();
        await expect(format).toHaveAccessibleName('Picture format: Whole');
        await expect.poll(() => lightAtTheTop(page)).toBeLessThan(40);

        // 5. Idea 36: over the bar, the film at the moment under the pointer
        // where it was already seen — its first seconds; elsewhere, the time.
        const bar = page.locator('.player-controls__timeline-bar');
        const label = page.getByTestId('player-controls-timeline-label');
        await pointAt(bar, 0.09);
        await expect(label).toHaveText('0:03');
        await pictureForCase(page, 'IDEE-36-image-au-dessus-de-la-barre');
        const picture = page.getByTestId('player-controls-timeline-picture');
        await expect(picture).toBeVisible();
        const seen = await placeOf(picture);
        expect(seen).toMatchObject({ width: 192, height: 108 });
        const middle = seen.x + seen.width / 2;
        // Red between the bars drawn in the file: the film, whole.
        await expect
            .poll(() =>
                lightAt(page, { x: middle, y: seen.y + seen.height / 2 })
            )
            .toBeGreaterThan(100);
        await expect
            .poll(() => lightAt(page, { x: middle, y: seen.y + 4 }))
            .toBeLessThan(40);
        await pointAt(bar, 0.915);
        await expect(label).toHaveText('0:27');
        await expect(picture).toHaveCount(0);

        // A click leaves for the second the label says, near both ends too:
        // 2.55 s and 27.45 s, which the slider's thumb made 2 and 28.
        const position = page.locator('.player-controls__time--current');
        for (const [share, second] of [
            [0.085, '0:03'],
            [0.915, '0:27'],
        ] as const) {
            await pointAt(bar, share);
            await expect(label).toHaveText(second);
            const before = (await position.textContent()) ?? '';
            await page.mouse.down();
            await page.mouse.up();
            await expect(position).not.toHaveText(before);
            await page.screenshot({
                path: testInfo.outputPath(`clicked-${second.slice(2)}.png`),
            });
            await expect(position).toHaveText(second);
            await expect
                .poll(() =>
                    video.evaluate((element: HTMLVideoElement) =>
                        Math.floor(element.currentTime)
                    )
                )
                .toBe(Number(second.slice(2)));
        }

        // 6. DEFAUT-BARRE-BOUGE-SOUS-LE-CLIC: a film of two hours, dragged to
        // its end. Its times gain and lose digits, « ends at » has nothing
        // left to say; the bar stays where it was pressed.
        await video.evaluate((element: HTMLVideoElement) => {
            Object.defineProperty(element, 'duration', { value: 7200 });
            element.dispatchEvent(new Event('durationchange'));
        });
        const left = page.getByTestId('player-controls-remaining-time');
        await pointAt(bar, 0.05);
        const pressed = await placeOf(bar);
        const moves: number[] = [];
        await page.mouse.down();
        for (const [step, share, now, rest] of [
            [1, 0.05, /^\d:\d\d$/, /^−1:\d\d:\d\d$/],
            [2, 0.6, /^1:\d\d:\d\d$/, /^−\d\d:\d\d$/],
            [3, 1.01, /^2:00:00$/, /^−0:00$/],
        ] as const) {
            await page.mouse.move(
                pressed.x + pressed.width * share,
                pressed.y + pressed.height / 2
            );
            await expect(position).toHaveText(now);
            await expect(left).toHaveText(rest);
            await pictureForCase(
                page.locator('.player-controls__bar'),
                `DEFAUT-BARRE-BOUGE-SOUS-LE-CLIC-${step}`
            );
            const place = await placeOf(bar);
            moves.push(
                Math.abs(place.x - pressed.x),
                Math.abs(place.width - pressed.width)
            );
        }
        expect(Math.max(...moves)).toBeLessThan(1);
    });
});
