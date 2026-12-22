import { expect, test } from './fixtures';
import { interceptProviderTargetRegistration } from './provider-target-route';
import {
    addLiveFormatPortal,
    configureLiveFormat,
    expectLiveFormatPlaying,
    liveChannels,
    liveFormatMock,
    observeLiveFormatMedia,
} from './xtream-live-format.fixture';

test.use({
    launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] },
    serviceWorkers: 'block',
});
test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'Chromium media engines'
);
/** A refused segment is given up after about 3 s; hls.js alone asked for it
 * again for 31 s, on a black picture. */
const REFUSAL_SHOWN = { timeout: 20_000 };
test.beforeEach(async ({ page }) => {
    test.setTimeout(100_000);
    await interceptProviderTargetRegistration(page);
    await page.route('**/localhost:3000/xtream**', async (route) => {
        const url = new URL(route.request().url());
        url.host = new URL(liveFormatMock).host;
        await route.continue({ url: url.toString() });
    });
    await page.goto('/');
});

test('@web @xtream Auto live format: a refused segment or manifest plays its TS once, a refused TS is terminal, a channel switch and leaving Live TV cancel the wait', async ({
    page,
}) => {
    const media = observeLiveFormatMedia(page);
    await configureLiveFormat(page, 'html5');
    await addLiveFormatPortal(page);
    const liveUrl = page.url();

    await test.step('segment 403 then playable TS', async () => {
        await liveChannels(page).nth(0).click();
        await expectLiveFormatPlaying(page, 'html5');
        expect(media).toContainEqual({ file: '10000.m3u8', status: 200 });
        expect(media).toContainEqual({
            file: 'denied-segment.ts',
            status: 403,
        });
        expect(media.filter((r) => r.file === '10000.ts')).toEqual([
            { file: '10000.ts', status: 200 },
        ]);
        await expect(
            page.locator('[data-test-id="playback-diagnostic-banner"]')
        ).toBeHidden();
    });

    await test.step('TS failure is terminal without a cycle', async () => {
        // The answers of this part only.
        media.length = 0;
        await liveChannels(page).nth(2).click();
        const banner = page.locator(
            '[data-test-id="playback-diagnostic-banner"]'
        );
        await expect(banner).toBeVisible(REFUSAL_SHOWN);
        expect(media.filter((r) => r.file === '10002.ts')).toEqual([
            { file: '10002.ts', status: 403 },
        ]);
        await expect(banner).toContainText(/MPEG-TS|mpegts/i);
    });

    // After a channel that never played: the picture awaited is this one's.
    await test.step('manifest 403 then playable TS', async () => {
        // The answers of this part only.
        media.length = 0;
        await liveChannels(page).nth(1).click();
        await expectLiveFormatPlaying(page, 'html5');
        expect(media).toContainEqual({ file: '10001.m3u8', status: 403 });
        expect(media.filter((r) => r.file === '10001.ts')).toEqual([
            { file: '10001.ts', status: 200 },
        ]);
        await expect(
            page.locator('[data-test-id="playback-diagnostic-banner"]')
        ).toBeHidden();
    });

    await test.step('channel switch cancels delayed HLS failure', async () => {
        // The answers of this part only.
        media.length = 0;
        const pending = page.waitForRequest('**/delayed-segment.ts');
        await liveChannels(page).nth(3).click();
        await pending;
        await liveChannels(page).nth(1).click();
        await expectLiveFormatPlaying(page, 'html5');
        expect(media.some((r) => r.file === '10003.ts')).toBe(false);
        expect(media.filter((r) => r.file === '10001.ts')).toHaveLength(1);
    });

    await test.step('leaving the host aborts pending media without TS', async () => {
        // Afresh on the category: a channel left while it plays would stay, small.
        await page.goto(liveUrl);
        // The answers of this part only.
        media.length = 0;
        const pending = page.waitForRequest('**/delayed-segment.ts');
        await liveChannels(page).nth(3).click();
        const request = await pending;
        const aborted = page.waitForEvent(
            'requestfailed',
            (r) => r === request
        );
        await page.getByRole('link', { name: 'Open settings' }).click();
        await aborted;
        expect(media.some((r) => r.file === '10003.ts')).toBe(false);
        await expect(page.locator('app-web-player-view')).toHaveCount(0);
    });
});

test('@web @xtream Auto live format: manual ts then m3u8 wins', async ({
    page,
}) => {
    const media = observeLiveFormatMedia(page);
    await configureLiveFormat(page, 'html5', 'ts');
    await addLiveFormatPortal(page);
    const liveUrl = page.url();

    await test.step('manual ts wins', async () => {
        await liveChannels(page).first().click();
        await expectLiveFormatPlaying(page, 'html5');
        expect(media.some((r) => r.file.endsWith('.m3u8'))).toBe(false);
    });

    await test.step('manual m3u8 wins', async () => {
        await configureLiveFormat(page, 'html5', 'm3u8');
        // Afresh on the category: a channel left while it plays would stay, small.
        await page.goto(liveUrl);
        // The answers of this part only.
        media.length = 0;
        await liveChannels(page).first().click();
        await expect(
            page.locator('[data-test-id="playback-diagnostic-banner"]')
        ).toBeVisible(REFUSAL_SHOWN);
        expect(media.some((r) => r.file === '10000.ts')).toBe(false);
    });
});

test('@web @xtream Auto live format: no TS advertisement means no downgrade', async ({
    page,
}) => {
    await page.route('**/localhost:3000/xtream**', async (route) => {
        const url = new URL(route.request().url());
        url.host = new URL(liveFormatMock).host;
        const response = await route.fetch({ url: url.toString() });
        const json = await response.json();
        if (json.payload?.user_info)
            json.payload.user_info.allowed_output_formats = ['m3u8'];
        await route.fulfill({ response, json });
    });
    const media = observeLiveFormatMedia(page);
    await configureLiveFormat(page, 'html5');
    await addLiveFormatPortal(page);
    await liveChannels(page).first().click();
    await expect(
        page.locator('[data-test-id="playback-diagnostic-banner"]')
    ).toBeVisible(REFUSAL_SHOWN);
    expect(media.some((r) => r.file === '10000.ts')).toBe(false);
});
