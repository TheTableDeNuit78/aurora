import {
    addXtreamPortal,
    channelItemByTitle,
    clickCategoryByNameExact,
    closeElectronApp,
    expect,
    launchElectronApp,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { fetchXtreamEpgFixture } from './portal-mock-fixtures';

const CHANNEL = 'Timezone News';
const PAST_PROGRAM = 'Earlier Bulletin';
/** `apps/xtream-mock-server/src/fixtures/live.mpegts`: six seconds. */
const CLIP_SECONDS = 6;

/**
 * Defect (m), seen by the fifth window on 23 Nov 2026 at 04:57: a replay's
 * bar counted what the engine had loaded, not the programme — « 0:09 /
 * −0:19 / fini à 04:58 » ten seconds into a 15-minute programme, the archive
 * arriving as fast as it plays. The bar now spans the programme; once the
 * stream has ended, what really played. The `epg` mock user's timeshift
 * sends a six-second clip at once: paused on its first frame, the bar must
 * already be the programme's length.
 */
test('@epg @xtream @electron a replay bar spans its programme, not the loaded clip', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180000);
    const credentials = { username: 'epg', password: 'epg' };
    await resetMockServers(request, ['xtream']);
    const fixture = await fetchXtreamEpgFixture(request, credentials);
    const past = fixture.fullEpg.find(
        (programme) => programme.title === PAST_PROGRAM
    )!;
    const programmeSeconds =
        Number(past.stopTimestamp) - Number(past.startTimestamp);
    expect(programmeSeconds).toBeGreaterThan(CLIP_SECONDS * 10);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;

    try {
        await addXtreamPortal(page, {
            name: 'Catch-up bar length',
            ...credentials,
        });
        await waitForXtreamWorkspaceReady(page);
        await openWorkspaceSection(page, 'Live TV');
        await clickCategoryByNameExact(page, fixture.categoryName);
        const row = channelItemByTitle(page, CHANNEL).first();
        await expect(row).toBeVisible({ timeout: 20000 });
        await row.click();

        const player = page.locator('app-web-player-view');
        await expect(player).toBeVisible({ timeout: 20000 });
        const block = page
            .locator('app-epg-timeline .epg-timeline__block')
            .filter({ hasText: PAST_PROGRAM })
            .first();
        await expect(block).toBeVisible({ timeout: 20000 });

        // The replay stops on its first frame: the whole clip is loaded,
        // nothing has ended yet.
        await page.evaluate(() =>
            document.addEventListener(
                'playing',
                (event) => (event.target as HTMLVideoElement).pause(),
                { capture: true, once: true }
            )
        );
        await block.click();
        await expect(
            player.locator(
                `.player-controls__timeline-segment[data-segment-title="${PAST_PROGRAM}"]`
            )
        ).toHaveCount(1, { timeout: 30000 });
        await expect
            .poll(() =>
                page.evaluate(() => {
                    const video = document.querySelector(
                        'app-web-player-view video'
                    ) as HTMLVideoElement | null;
                    return video ? video.paused && video.readyState > 0 : false;
                })
            )
            .toBe(true);

        const slider = player.locator('.player-controls__slider--timeline');
        await expect(slider).toHaveAttribute('max', String(programmeSeconds), {
            timeout: 15000,
        });
        await player.hover();
        const remaining = player.getByTestId('player-controls-remaining-time');
        await expect(remaining).toBeVisible({ timeout: 10000 });
        // « −59:54 » or « −1:00:00 »: the programme's time left, not the
        // clip's few seconds.
        const left = (await remaining.textContent()) ?? '';
        const secondsLeft = left
            .replace('−', '')
            .trim()
            .split(':')
            .reduce((total, part) => total * 60 + Number(part), 0);
        expect(secondsLeft).toBeGreaterThanOrEqual(
            programmeSeconds - CLIP_SECONDS - 60
        );

        // Played to its end, the bar is what really played.
        await page.evaluate(() =>
            (
                document.querySelector(
                    'app-web-player-view video'
                ) as HTMLVideoElement
            ).play()
        );
        await expect
            .poll(async () => Number(await slider.getAttribute('max')), {
                timeout: 30000,
            })
            .toBeLessThanOrEqual(CLIP_SECONDS + 1);
    } finally {
        await closeElectronApp(app);
    }
});
