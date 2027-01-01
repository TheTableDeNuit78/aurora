import { m3uChannels } from './m3u-channels.helpers';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { pictureForCase } from './case-picture.helpers';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { selectWebPlayer } from './xtream-series-playback.fixture';
import { openAddPlaylist } from './workspace-bar.helpers';

/**
 * H26-5-1 — Hugo, 26 Nov 2026 at 23:48: « quand je regarde un direct j'ai
 * souvent : Impossible de charger le flux alors que ma co va tres bien ».
 * A live channel that plays, then whose playlist is refused for a few
 * seconds (a token that expired, a busy provider), comes back by itself,
 * without the failure panel. hls.js forgives one refusal, not three in a
 * row: that is the fatal error the player used to turn into its panel. One
 * refused from the start still shows it.
 *
 * DEFAUT-CHAINE-REFUSEE-RECHARGEE-TROP-TOT-F3 (TF1, 28 Dec 2026): it plays on
 * with the picture it holds meanwhile. jest holds its rules
 * (`hls-fatal-recovery.spec.ts`); here, a real picture that never stops.
 *
 * IDEE-46 (Hugo, 22 Dec 2026 at 17:40): down for longer than a few seconds,
 * the channel says so instead of a black picture, and comes back by itself.
 * jest holds its rules (`web-player-view.component.cut-restart.spec.ts`);
 * here, the real engine, and what is on screen.
 *
 * IDEE-198 (the same message): a channel that waits says whether it is his
 * internet or his provider. jest holds its rules
 * (`html-video-element-session.stall.spec.ts`); here, the bytes the browser
 * really counts, the picture really read, and the word on screen.
 */

const origin = 'https://hls-live-recovery.fixture.invalid';
/** Six seconds of H.264 + AAC (fixtures/README.md), replayed as each segment. */
const segment = readFileSync(
    join(__dirname, '../../xtream-mock-server/src/fixtures/live.mpegts')
);
const SEGMENT_SECONDS = 6;
const banner = '[data-test-id="playback-diagnostic-banner"]';

interface MediaCounters {
    __failurePanelSeen?: boolean;
    __emptied?: number;
    __playingAfterEmptied?: number;
    /** How long its picture had been still when it was opened again. */
    __stillForMs?: number;
}

test.use({
    launchOptions: {
        args: [
            '--autoplay-policy=no-user-gesture-required',
            // 150 by default, a minute of 20 Mb/s: here, twenty `segment`.
            '--mse-video-buffer-size-limit-mb=6',
        ],
    },
    serviceWorkers: 'block',
});

test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'media assertions target Chromium'
);

/** As long as `segment`, five times heavier: the fourth no longer fits. */
function heavySegment() {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const ffmpeg = require('ffmpeg-static') as string;
    return execFileSync(
        ffmpeg,
        [
            ...['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i'],
            `testsrc2=size=640x360:rate=25:duration=${SEGMENT_SECONDS},noise=alls=100:allf=t`,
            ...['-f', 'lavfi', '-i'],
            `sine=frequency=440:sample_rate=48000:duration=${SEGMENT_SECONDS}`,
            ...['-c:v', 'libx264', '-preset', 'ultrafast', '-g', '50'],
            ...['-pix_fmt', 'yuv420p', '-sc_threshold', '0'],
            ...['-b:v', '2.2M', '-minrate', '2.2M', '-maxrate', '2.2M'],
            ...['-bufsize', '2.2M', '-c:a', 'aac', '-f', 'mpegts', 'pipe:1'],
        ],
        { maxBuffer: 50e6 }
    );
}

/**
 * A live channel: a window of three segments that slides every six seconds,
 * each after a discontinuity (the same file replayed restarts its
 * timestamps). While `state.refuse` is above 0, playlist requests answer 403;
 * while `state.down`, the provider does not answer at all. With
 * `state.bySession`, as CANAL+ on Hugo's account (25 Dec 2026), its address
 * opens a session, whose own playlist is read from then on; the pieces of the
 * sessions up to `state.frozen` never answer, their playlist going on. Its
 * playlist names its pieces in `state.folder`.
 */
async function routeLiveChannel(page: Page) {
    const state = {
        refuse: 0,
        refused: 0,
        down: false,
        asked: 0,
        bySession: false,
        sessions: 0,
        frozen: 0,
        folder: '',
        piece: segment as Buffer,
    };
    const startedAt = Date.now();
    await page.route(`${origin}/**`, async (route) => {
        state.asked++;
        if (state.down) return route.abort('connectionrefused');
        const { pathname } = new URL(route.request().url());
        const session = Number(/^\/session-(\d+)\//u.exec(pathname)?.[1] ?? 0);
        if (!pathname.endsWith('.m3u8')) {
            // Left open without a byte: neither a refusal nor a cut.
            if (session > 0 && session <= state.frozen) return undefined;
            return route.fulfill({
                contentType: 'video/mp2t',
                body: state.piece,
            });
        }
        if (state.refuse > 0) {
            state.refuse--;
            state.refused++;
            return route.fulfill({ status: 403, body: 'Token expired' });
        }
        if (state.bySession && session === 0) {
            state.sessions++;
            return route.fulfill({
                contentType: 'application/vnd.apple.mpegurl',
                headers: { 'Cache-Control': 'no-store' },
                body: `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000\nsession-${state.sessions}/live.m3u8\n`,
            });
        }
        const first = Math.floor(
            (Date.now() - startedAt) / 1000 / SEGMENT_SECONDS
        );
        const lines = [
            '#EXTM3U',
            '#EXT-X-VERSION:3',
            `#EXT-X-TARGETDURATION:${SEGMENT_SECONDS}`,
            `#EXT-X-MEDIA-SEQUENCE:${first}`,
            `#EXT-X-DISCONTINUITY-SEQUENCE:${first}`,
        ];
        for (let index = first; index < first + 3; index++) {
            lines.push(
                '#EXT-X-DISCONTINUITY',
                `#EXTINF:${SEGMENT_SECONDS}.0,`,
                `${state.folder}segment-${index}.ts`
            );
        }
        return route.fulfill({
            contentType: 'application/vnd.apple.mpegurl',
            headers: { 'Cache-Control': 'no-store' },
            body: `${lines.join('\n')}\n`,
        });
    });
    return state;
}

async function startChannel(page: Page, url = `${origin}/live.m3u8`) {
    await configureMockProviderBackend(page);
    await selectWebPlayer(page, 'HTML5 video player');
    // Whether the failure panel ever appeared, even for a moment, and the
    // element's reloads (media events do not bubble: caught while capturing).
    await page.addInitScript((selector) => {
        const counters = window as unknown as MediaCounters;
        let emptiedSincePlaying = false;
        document.addEventListener(
            'emptied',
            () => {
                counters.__emptied = (counters.__emptied ?? 0) + 1;
                emptiedSincePlaying = true;
            },
            true
        );
        document.addEventListener(
            'playing',
            () => {
                if (!emptiedSincePlaying) return;
                emptiedSincePlaying = false;
                counters.__playingAfterEmptied =
                    (counters.__playingAfterEmptied ?? 0) + 1;
            },
            true
        );
        new MutationObserver(() => {
            if (document.querySelector(selector))
                counters.__failurePanelSeen = true;
        }).observe(document, { childList: true, subtree: true });
    }, banner);
    await page.goto('/');
    await openAddPlaylist(page);
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('radio', { name: /Raw m3u text/ }).click();
    await dialog
        .locator('textarea')
        .fill(`#EXTM3U\n#EXTINF:-1,Live recovery\n${url}`);
    await dialog
        .getByRole('button', { name: 'Add playlist', exact: true })
        .click();
    await m3uChannels(page).first().click();
    return page.locator('app-html-video-player video');
}

const counters = (page: Page) =>
    page.evaluate(() => {
        const c = window as unknown as MediaCounters;
        return {
            failurePanelSeen: c.__failurePanelSeen ?? false,
            emptied: c.__emptied ?? 0,
            playingAfterEmptied: c.__playingAfterEmptied ?? 0,
        };
    });

const currentTime = (video: ReturnType<Page['locator']>) =>
    video.evaluate((v: HTMLVideoElement) => v.currentTime);

test('@web a live channel whose playlist is refused: for a few seconds while it plays it comes back without the failure panel, before it ever played it shows it', async ({
    page,
}, testInfo) => {
    // 548 s on GitHub with the app's build (25 Dec 2026), too near the 480 this
    // had: a slow machine was enough. Each wait below keeps its own limit.
    test.setTimeout(720_000);
    const state = await routeLiveChannel(page);
    const video = await startChannel(page);
    const listUrl = page.url();

    // Idea 43. jest holds its rules (`player-controls.component.live-lag.spec.ts`);
    // here, what a real engine and a real browser hold of a channel.
    await test.step('played for half a minute, it goes back in what the player holds, then to the broadcast again', async () => {
        const controls = page.locator('app-player-controls');
        const picture = (name: string) =>
            page.screenshot({
                animations: 'disabled',
                path: testInfo.outputPath(name),
            });
        await expect
            .poll(() => currentTime(video), { timeout: 30_000 })
            .toBeGreaterThan(1);
        const startedAt = await currentTime(video);
        // The oldest 15 s stay the browser's to free, then ten to go back in.
        await expect
            .poll(() => currentTime(video), { timeout: 60_000 })
            .toBeGreaterThan(startedAt + 27);
        await page
            .locator('app-html-video-player')
            .hover({ position: { x: 40, y: 40 } });
        await picture('hls-live-held.png');

        const back = controls.getByRole('button', { name: 'Back 10 seconds' });
        await expect(back).toBeEnabled();
        const { emptied } = await counters(page);
        const before = await currentTime(video);
        await back.click();
        const late = controls.locator(
            '[data-test-id="player-controls-back-to-live"]'
        );
        await expect(late).toContainText(/0:(09|1\d)/);
        const wentTo = await currentTime(video);
        expect(wentTo).toBeLessThan(before - 5);
        await picture('hls-live-went-back.png');
        await expect
            .poll(() => currentTime(video), { timeout: 15_000 })
            .toBeGreaterThan(wentTo + 1.5);

        await late.click();
        await expect(late).toHaveCount(0);
        await expect.poll(() => currentTime(video)).toBeGreaterThan(before);
        // Nothing was opened again at the provider.
        expect((await counters(page)).emptied).toBe(emptied);
    });

    await test.step('refused for a few seconds while it plays, its picture never stops and keeps its speed', async () => {
        await expect
            .poll(() => currentTime(video), { timeout: 30_000 })
            .toBeGreaterThan(1);
        await page.evaluate(() => {
            (window as unknown as MediaCounters).__emptied = 0;
        });
        const speeds = (speed: number) =>
            video.evaluate((v: HTMLVideoElement, wanted) => {
                v.playbackRate = wanted;
            }, speed);
        // Slower: faster, it goes back to 1x by itself, this near the present
        // (`LiveChannelPace`). Loaded again, it would be at 1x too.
        await speeds(0.75);

        // Three requests in a row, past hls.js's two retries
        // (playlistLoadPolicy), which makes the error fatal; its source then
        // answers, as TF1's did, with a new session: another folder.
        state.folder = 'renewed/';
        state.refuse = 3;
        await expect.poll(() => state.refused, { timeout: 30_000 }).toBe(3);
        const held = await video.evaluate((v: HTMLVideoElement) =>
            v.buffered.end(v.buffered.length - 1)
        );
        // Past all it held then: its pieces came again.
        await expect
            .poll(() => currentTime(video), { timeout: 40_000 })
            .toBeGreaterThan(held + 1);
        // read once: both only add up; it has just played past what it held
        expect(await counters(page)).toMatchObject({
            emptied: 0,
            failurePanelSeen: false,
        });
        // read once: loaded again, it would already be at 1x here
        expect(
            await video.evaluate((v: HTMLVideoElement) => v.playbackRate)
        ).toBe(0.75);
        await speeds(1);
    });

    await test.step('refused for longer than its picture lasts, it comes back without the failure panel', async () => {
        await page.evaluate(() => {
            const c = window as unknown as MediaCounters;
            c.__emptied = 0;
            c.__playingAfterEmptied = 0;
        });
        state.refuse = 1_000;
        await expect
            .poll(async () => (await counters(page)).emptied, {
                timeout: 60_000,
            })
            .toBeGreaterThan(0);
        state.refuse = 0;
        // The element was reloaded from the source, and plays again…
        await expect
            .poll(async () => (await counters(page)).playingAfterEmptied, {
                timeout: 30_000,
            })
            .toBeGreaterThan(0);
        // …and keeps playing.
        const resumedAt = await currentTime(video);
        await expect
            .poll(() => currentTime(video), { timeout: 15_000 })
            .toBeGreaterThan(resumedAt + 1.5);

        expect((await counters(page)).failurePanelSeen).toBe(false);
        await expect(page.locator(banner)).toHaveCount(0);
        await page.screenshot({
            animations: 'disabled',
            path: testInfo.outputPath('hls-live-recovered.png'),
        });
    });

    // 3R-DIRECT-EN-PAUSE-REPART-SEUL-F8. jest holds its rules, its pause made
    // up (`html-video-player.component.hls-recovery.spec.ts`); here, a real one.
    await test.step('cut while he has it paused, it stays so in silence, and « Lecture » brings it back', async () => {
        const button = page.locator('[data-test-id="player-controls-play"]');
        await page
            .locator('app-html-video-player')
            .hover({ position: { x: 40, y: 40 } });
        await button.click();
        const paused = () => video.evaluate((v: HTMLVideoElement) => v.paused);
        await expect.poll(paused).toBe(true);
        const { playingAfterEmptied } = await counters(page);

        // Its engine asks for its playlist every six seconds, and tried again
        // every eight at most: ten without a request, nothing tries any more.
        state.down = true;
        let asked = -1;
        await expect
            .poll(
                () => {
                    const before = asked;
                    asked = state.asked;
                    return asked === before;
                },
                { timeout: 90_000, intervals: [10_000] }
            )
            .toBe(true);
        state.down = false;
        // eslint-disable-next-line playwright/no-wait-for-timeout -- proves that nothing happens: there is nothing to wait for
        await page.waitForTimeout(9_000);
        expect(state.asked).toBe(asked);
        // read once: it must still be paused now, a retry would hide a restart
        expect(await paused()).toBe(true);

        await button.click();
        await expect
            .poll(async () => (await counters(page)).playingAfterEmptied, {
                timeout: 30_000,
            })
            .toBeGreaterThan(playingAfterEmptied);
        const resumedAt = await currentTime(video);
        await expect
            .poll(() => currentTime(video), { timeout: 15_000 })
            .toBeGreaterThan(resumedAt + 1.5);
        expect((await counters(page)).failurePanelSeen).toBe(false);
    });

    await test.step('down for longer, it says so, and comes back by itself once the provider answers (IDEE-46)', async () => {
        // By Settings, as Hugo would: they were saved to show M3U (#3309),
        // and the language saved with them wins over the start's hint.
        await page.goto('/workspace/settings/general');
        await page.locator('[data-test-id="select-language"]').click();
        await page.locator('mat-option[data-test-id="fr"]').click();
        const save = page.locator('[data-test-id="save-settings"]');
        await save.click();
        await expect(save).toBeHidden();
        await page.goto(listUrl);
        await m3uChannels(page).first().click();
        await expect
            .poll(() => currentTime(video), { timeout: 30_000 })
            .toBeGreaterThan(1);

        const cut = page.locator('[data-test-id="player-reconnecting"]');
        state.down = true;
        // The picture first: the code before it shows a black one here.
        const said = await cut.waitFor({ timeout: 45_000 }).then(
            () => true,
            () => false
        );
        await pictureForCase(page, 'IDEE-46-chaine-coupee');
        expect(said, 'the channel says it is down').toBe(true);
        await expect(cut).toContainText('La chaîne est coupée, je réessaie');

        // DEFAUT-CHAINE-COUPEE-ARRETER-SUR-PAUSE-F8: in a low player, the
        // round and the words go up and leave « Arrêter » its room (12px
        // under them, 34px tall) over the dock; in a tall one, nothing moves.
        const size = page.viewportSize();
        const places = () =>
            cut.evaluate((panel) => {
                const box = (selector: string) =>
                    (
                        document.querySelector(selector) as Element
                    ).getBoundingClientRect();
                const player = panel.getBoundingClientRect();
                const round = box('.web-player-reconnecting__round');
                const words = box('.web-player-reconnecting__text');
                return {
                    height: player.height,
                    aboveRound: round.top - player.top,
                    offMiddle: Math.round(
                        round.top + round.bottom - player.top - player.bottom
                    ),
                    underRound: Math.round(words.top - round.bottom),
                    underWords: box('.player-controls__bar').top - words.bottom,
                };
            });
        const tall = await places();
        expect(tall).toMatchObject({ offMiddle: 0, underRound: 16 });
        await page.setViewportSize({ width: 1264, height: 400 });
        await expect
            .poll(async () => (await places()).height)
            .toBeLessThan(330);
        const low = await places();
        expect(low.underRound).toBe(16);
        expect(low.aboveRound).toBeGreaterThanOrEqual(4);
        expect(low.underWords).toBeGreaterThanOrEqual(46);
        if (size) await page.setViewportSize(size);

        // Its engine's thirty tries last over 3 min: only for the pictures.
        if (process.env['CAPTURE_DIR']) {
            test.setTimeout(1_080_000);
            const stop = page.locator(
                '[data-test-id="player-reconnecting-stop"]'
            );
            await expect(stop).toBeVisible({ timeout: 360_000 });
            // Behind by minutes: its way back is there, and does not show.
            const back = page.locator('.player-controls__live-badge--behind');
            await expect(back).toHaveCount(1);
            await expect(back).toBeHidden();
            await pictureForCase(page, 'IDEE-46-chaine-attendue');
            await page.setViewportSize({ width: 390, height: 844 });
            await pictureForCase(page, 'IDEE-46-chaine-attendue-telephone');
            await expect(stop).toBeInViewport({ ratio: 1 });
            await page.setViewportSize({ width: 1264, height: 400 });
            await pictureForCase(
                page,
                'DEFAUT-CHAINE-COUPEE-ARRETER-SUR-PAUSE-F8'
            );
            if (size) await page.setViewportSize(size);
        }

        state.down = false;
        // Asked again every 30 s once its engine gave up.
        await expect(cut).toHaveCount(0, { timeout: 60_000 });
        const resumedAt = await currentTime(video);
        await expect
            .poll(() => currentTime(video), { timeout: 15_000 })
            .toBeGreaterThan(resumedAt + 1.5);
        expect((await counters(page)).failurePanelSeen).toBe(false);
    });

    await test.step('waiting while his internet is fast, it says the provider is slow (IDEE-198)', async () => {
        // The other site's picture, here at once: his internet is fine.
        let asked = 0;
        await page.route('https://image.tmdb.org/t/p/original/**', (route) => {
            asked++;
            return route.fulfill({
                status: 200,
                headers: {
                    'access-control-allow-origin': '*',
                    'content-type': 'image/jpeg',
                },
                body: Buffer.alloc(1_700_000),
            });
        });
        // Its own need is known after ten seconds played.
        const playedFrom = await currentTime(video);
        await expect
            .poll(() => currentTime(video), { timeout: 40_000 })
            .toBeGreaterThan(playedFrom + 11);
        await video.evaluate((element) => {
            Object.defineProperty(element, 'readyState', {
                configurable: true,
                get: () => 2,
            });
        });
        const word = page.getByText(
            'Ton internet va bien : c’est ton fournisseur qui envoie trop lentement.'
        );
        // Three stops within a minute are judged at once: a single one takes
        // three seconds, in which this channel really plays, and may say so.
        const stutters = expect(async () => {
            await video.evaluate((element) => {
                for (let stop = 0; stop < 3; stop++)
                    element.dispatchEvent(new Event('waiting'));
            });
            await expect(word).toBeVisible({ timeout: 2_000 });
        }).toPass({ timeout: 20_000 });
        // The picture first: the code before it only turns its round.
        const said = await stutters.then(
            () => true,
            () => false
        );
        await pictureForCase(page, 'IDEE-198-fournisseur-lent');
        expect(said, `the word is said (${asked} picture(s) asked)`).toBe(true);
        const size = page.viewportSize();
        await page.setViewportSize({ width: 390, height: 844 });
        await pictureForCase(page, 'IDEE-198-fournisseur-lent-telephone');
        await expect(word).toBeInViewport({ ratio: 1 });
        if (size) await page.setViewportSize(size);

        // Playing again, it leaves by itself.
        await video.evaluate((element) => {
            delete (element as unknown as { readyState?: number }).readyState;
            element.dispatchEvent(new Event('playing'));
        });
        await expect(word).toHaveCount(0, { timeout: 10_000 });
    });

    // DEFAUT-CHAINE-QUI-JOUAIT-FIGEE-SANS-RELANCE. jest holds its rules; here,
    // what hls.js really does of pieces that never answer: it tries each one
    // again, takes it for a hole, goes on with the next, and never fails.
    await test.step('its pieces no longer answer while it plays, their connection left open: it is opened again without the failure panel', async () => {
        state.bySession = true;
        await page.goto(listUrl);
        await m3uChannels(page).first().click();
        await expect
            .poll(() => currentTime(video), { timeout: 30_000 })
            .toBeGreaterThan(1);
        await page.evaluate(() => {
            const c = window as unknown as MediaCounters;
            c.__playingAfterEmptied = 0;
            let [at, movedAt] = [0, Date.now()];
            document.addEventListener(
                'timeupdate',
                ({ target }) => {
                    const { currentTime } = target as HTMLVideoElement;
                    if (currentTime !== at) movedAt = Date.now();
                    at = currentTime;
                },
                true
            );
            document.addEventListener(
                'emptied',
                () => (c.__stillForMs ??= Date.now() - movedAt),
                true
            );
        });

        // What is held plays on, up to three pieces; then nothing comes.
        state.frozen = state.sessions;
        const reopened = await expect
            .poll(() => state.sessions, { timeout: 75_000 })
            .toBeGreaterThan(state.frozen)
            .then(
                () => true,
                () => false
            );
        await page.screenshot({
            animations: 'disabled',
            path: testInfo.outputPath('hls-live-frozen.png'),
        });
        expect(reopened, 'the channel is opened again').toBe(true);
        await expect
            .poll(async () => (await counters(page)).playingAfterEmptied, {
                timeout: 30_000,
            })
            .toBeGreaterThan(0);
        const resumedAt = await currentTime(video);
        await expect
            .poll(() => currentTime(video), { timeout: 15_000 })
            .toBeGreaterThan(resumedAt + 1.5);
        // Never cut while it still plays what it holds, nor for a piece only
        // late; the exact wait, which counts from the last byte, is jest's.
        const still = await page.evaluate(
            () => (window as unknown as MediaCounters).__stillForMs ?? 0
        );
        expect(still).toBeGreaterThan(3_000);
        expect(still).toBeLessThan(25_000);
        expect((await counters(page)).failurePanelSeen).toBe(false);
        await expect(page.locator(banner)).toHaveCount(0);
        state.bySession = false;
    });

    // DEFAUT-CHAINE-LOURDE-PAUSE-IMAGE-FIGEE. jest holds its rules; here, a
    // memory really full, and Chromium, whose sound goes on three seconds over
    // the last picture before it says that it waits.
    await test.step('heavy, left in pause until the list dropped what follows all it can hold, it goes to the broadcast without its picture ever stopping', async () => {
        state.piece = heavySegment();
        await page.goto(listUrl);
        const openedAt = Date.now();
        await m3uChannels(page).first().click();
        await expect
            .poll(() => currentTime(video), { timeout: 30_000 })
            .toBeGreaterThan(1);
        await video.evaluate((v: HTMLVideoElement) => v.pause());
        // Its first list starts at 0, and slides a piece at a time; the player
        // reads it again every six seconds.
        const dropped = async () =>
            (Date.now() - openedAt) / 1000 -
            SEGMENT_SECONDS -
            (await video.evaluate((v: HTMLVideoElement) => v.buffered.end(0)));
        await expect
            .poll(dropped, {
                message: 'its memory is full, the list goes on without it',
                timeout: 90_000,
            })
            .toBeGreaterThan(SEGMENT_SECONDS + 1);

        const seen = await video.evaluate(
            (v: HTMLVideoElement) =>
                new Promise<{ still: number; jump: number }>((resolve) => {
                    const pictures = () =>
                        v.getVideoPlaybackQuality().totalVideoFrames;
                    const from = performance.now();
                    let [count, place, movedAt] = [
                        pictures(),
                        v.currentTime,
                        from,
                    ];
                    let [still, jump, end] = [0, 0, from + 60_000];
                    const look = setInterval(() => {
                        const now = performance.now();
                        if (v.currentTime - place > 2) {
                            jump = v.currentTime - place;
                            end = now + 4_000;
                        }
                        place = v.currentTime;
                        still = Math.max(still, now - movedAt);
                        if (pictures() !== count) movedAt = now;
                        count = pictures();
                        if (now < end) return;
                        clearInterval(look);
                        resolve({ still, jump });
                    }, 50);
                    void v.play();
                })
        );
        await page.screenshot({
            animations: 'disabled',
            path: testInfo.outputPath('hls-live-heavy-pause.png'),
        });
        const told = JSON.stringify(seen);
        expect(seen.jump, `it goes to the broadcast: ${told}`).toBeGreaterThan(
            2
        );
        // 3150 ms before (GitHub, 25 Dec 2026).
        expect(seen.still, `its picture never stops: ${told}`).toBeLessThan(
            1_500
        );
        expect((await counters(page)).failurePanelSeen).toBe(false);
        state.piece = segment;
    });

    await test.step('refused before it ever played, it still shows the failure panel', async () => {
        state.refuse = 1_000;
        await page.goto(listUrl);
        await m3uChannels(page).first().click();

        await expect(page.locator(banner)).toBeVisible({ timeout: 30_000 });
    });

    // 5-DIRECT-PAUSE-ARRETE-DE-CHARGER-F6. jest holds its rules, on an engine
    // made up; here, what hls.js really stops asking for. Last: its clock stays.
    await test.step('left in pause for three minutes, it asks for nothing more, and « Lecture » opens it again', async () => {
        state.refuse = 0;
        await page.clock.install();
        await page.goto(listUrl);
        await m3uChannels(page).first().click();
        await expect
            .poll(() => currentTime(video), { timeout: 30_000 })
            .toBeGreaterThan(1);
        await video.evaluate((v: HTMLVideoElement) => v.pause());
        const { playingAfterEmptied } = await counters(page);
        const inPause = state.asked;
        await expect
            .poll(() => state.asked, { timeout: 20_000 })
            .toBeGreaterThan(inPause);

        await page.clock.fastForward(180_000);
        // What was on its way ends; then the playlist is due every six seconds.
        // eslint-disable-next-line playwright/no-wait-for-timeout -- nothing says that a request will not come
        await page.waitForTimeout(1_000);
        const asked = state.asked;
        // eslint-disable-next-line playwright/no-wait-for-timeout -- proves that nothing happens: there is nothing to wait for
        await page.waitForTimeout(9_000);
        expect(state.asked).toBe(asked);

        await video.evaluate((v: HTMLVideoElement) => v.play());
        await expect
            .poll(async () => (await counters(page)).playingAfterEmptied, {
                timeout: 30_000,
            })
            .toBeGreaterThan(playingAfterEmptied);
        const resumedAt = await currentTime(video);
        await expect
            .poll(() => currentTime(video), { timeout: 15_000 })
            .toBeGreaterThan(resumedAt + 1.5);
        expect((await counters(page)).failurePanelSeen).toBe(false);
    });
});

/**
 * 5-DIRECT-IMAGE-AVANT-LE-MORCEAU-ENTIER-F5: a channel whose first piece stops
 * halfway until `sendTheRest` is called. Eight pieces of six seconds: hls.js
 * would start where the list says, 20 s before the end, inside piece 4; the
 * nearest start is that of piece 5. At 30 s, it is further than the two pieces
 * hls.js would jump by itself to reach the first picture.
 */
async function serveHalvedChannel() {
    const pieces: string[] = [];
    let sendTheRest = (): void => undefined;
    const rest = new Promise<void>((resolve) => (sendTheRest = resolve));
    const cors = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': '*',
    };
    const list = [
        '#EXTM3U',
        '#EXT-X-VERSION:3',
        `#EXT-X-TARGETDURATION:${SEGMENT_SECONDS}`,
        '#EXT-X-SERVER-CONTROL:HOLD-BACK=20.0',
        '#EXT-X-MEDIA-SEQUENCE:0',
        ...[0, 1, 2, 3, 4, 5, 6, 7].flatMap((index) => [
            '#EXT-X-DISCONTINUITY',
            `#EXTINF:${SEGMENT_SECONDS}.0,`,
            `segment-${index}.ts`,
        ]),
    ];
    const server = createServer((request, response) => {
        const name = (request.url ?? '').split('/').pop() ?? '';
        if (request.method === 'OPTIONS') {
            response.writeHead(204, cors).end();
        } else if (name.endsWith('.m3u8')) {
            response
                .writeHead(200, {
                    ...cors,
                    'Content-Type': 'application/vnd.apple.mpegurl',
                    'Cache-Control': 'no-store',
                })
                .end(`${list.join('\n')}\n`);
        } else {
            pieces.push(name);
            const half = Math.ceil(segment.length / 2);
            response.writeHead(200, {
                ...cors,
                'Content-Type': 'video/mp2t',
                'Content-Length': segment.length,
            });
            response.write(segment.subarray(0, half));
            void rest.then(() => response.end(segment.subarray(half)));
        }
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const { port } = server.address() as AddressInfo;
    return {
        pieces,
        sendTheRest: () => sendTheRest(),
        url: `http://127.0.0.1:${port}/live.m3u8`,
        close: () => {
            server.closeAllConnections();
            server.close();
        },
    };
}

test('@web a channel shows its first picture before its first piece is all there, then plays on (5-DIRECT-IMAGE-AVANT-LE-MORCEAU-ENTIER-F5)', async ({
    page,
}) => {
    test.setTimeout(120_000);
    const channel = await serveHalvedChannel();
    // A video slow to open: the list always comes first. hls.js's player of
    // adverts then starts the channel again, in piece 4.
    await page.addInitScript(() => {
        const listen = MediaSource.prototype.addEventListener;
        MediaSource.prototype.addEventListener = function (
            this: MediaSource,
            type: string,
            listener: EventListener,
            options?: AddEventListenerOptions
        ) {
            const later: EventListener = (event) =>
                void setTimeout(() => listener(event), 500);
            const heard = type === 'sourceopen' ? later : listener;
            listen.call(this, type, heard, options);
        };
    });
    try {
        const video = await startChannel(page, channel.url);
        // Half a piece came, nothing more will: its pictures play already,
        // from where the channel starts.
        await expect
            .poll(() => currentTime(video), { timeout: 30_000 })
            .toBeGreaterThan(5 * SEGMENT_SECONDS + 0.5);
        expect(
            await video.evaluate(
                (v: HTMLVideoElement) =>
                    v.getVideoPlaybackQuality().totalVideoFrames
            )
        ).toBeGreaterThan(0);
        expect(channel.pieces).toEqual(['segment-5.ts']);

        // The rest of it, then the next piece: no jump back, no piece asked
        // again, no failure panel.
        channel.sendTheRest();
        await expect
            .poll(() => currentTime(video), { timeout: 30_000 })
            .toBeGreaterThan(6 * SEGMENT_SECONDS + 1);
        expect(channel.pieces.slice(0, 2)).toEqual([
            'segment-5.ts',
            'segment-6.ts',
        ]);
        expect(await counters(page)).toMatchObject({
            failurePanelSeen: false,
            emptied: 0,
        });
    } finally {
        channel.close();
    }
});
