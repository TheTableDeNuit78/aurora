/**
 * A live channel whose clock restarts: the mock portal `debut` sends a clip of
 * 6 s over and over, its times back at the start each time, as a relaunched
 * encoder or a looped file does. mpegts.js 1.8.2 kept the picture but dropped
 * every sound of the second round: the video stopped at 5.97 s, its spinner
 * on, for good (`patches/mpegts.js@<version>.patch`, its clock half;
 * `tools/dependencies/mpegts-clock-restart.test.mjs` for each case of it).
 */
import {
    addXtreamPortal,
    channelItemByTitle,
    clickCategoryByNameExact,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { fetchXtreamEpgFixture } from './portal-mock-fixtures';
import {
    configureLiveFormat,
    expectLiveFormatPlaying,
} from './xtream-live-format.fixture';

const LOOPED = { username: 'debut', password: 'debut' };
const CHANNEL = 'Timezone News';
/** Past the second restart of the 6 s clip (12 s), with a second to spare. */
const PAST_TWO_RESTARTS = 13;

test('a live channel whose clock restarts plays on, picture and sound', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream']);
    const fixture = await fetchXtreamEpgFixture(request, LOOPED);
    const app = await launchElectronApp(dataDir);

    try {
        const page = app.mainWindow;
        await configureLiveFormat(page, 'html5', 'ts');
        await addXtreamPortal(page, LOOPED);
        await waitForXtreamWorkspaceReady(page);
        await page.getByTestId('bar-tab-live').click();
        await clickCategoryByNameExact(page, fixture.categoryName);
        const row = channelItemByTitle(page, CHANNEL).first();
        await expect(row).toBeVisible({ timeout: 20_000 });
        await row.click();
        await expectLiveFormatPlaying(page, 'html5');

        const read = () =>
            page.evaluate(() => {
                const video = document.querySelector('video');
                return {
                    time: video?.currentTime ?? 0,
                    sound: Number(
                        Reflect.get(video ?? {}, 'webkitAudioDecodedByteCount')
                    ),
                };
            });
        const before = await read();

        await expect
            .poll(async () => (await read()).time, { timeout: 40_000 })
            .toBeGreaterThan(PAST_TWO_RESTARTS);
        // The sound was decoded all along, not the first round's only.
        const after = await read();
        expect(after.sound).toBeGreaterThan(before.sound * 2);
    } finally {
        await closeElectronApp(app);
    }
});
