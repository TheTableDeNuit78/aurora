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
import { noonTimezone } from './epg-guide.helpers';
import { fetchXtreamEpgFixture } from './portal-mock-fixtures';

const CHANNEL = 'Timezone News';
const PAST_PROGRAM = 'Earlier Bulletin';

/**
 * Catch-up playback draws the EPG programmes of its archive window on the
 * shared controls' seek bar (`timelineSegments`); live playback draws none.
 * The `epg` mock user serves a playable MPEG-TS clip for timeshift URLs.
 */
test('@epg @xtream @electron draws the catch-up programme on the seek bar', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180000);
    const credentials = { username: 'epg', password: 'epg' };
    await resetMockServers(request, ['xtream']);
    const fixture = await fetchXtreamEpgFixture(request, credentials);
    // The guide shows one day: from 00:15 to 00:45 the middle of the past
    // programme, where a click lands, lies under the channel column.
    const app = await launchElectronApp(dataDir, {
        env: { TZ: noonTimezone() },
    });
    const page = app.mainWindow;

    try {
        await addXtreamPortal(page, {
            name: 'Catch-up timeline',
            ...credentials,
        });
        await waitForXtreamWorkspaceReady(page);
        await openWorkspaceSection(page, 'Live TV');
        await clickCategoryByNameExact(page, fixture.categoryName);
        const row = channelItemByTitle(page, CHANNEL).first();
        await expect(row).toBeVisible({ timeout: 20000 });
        await row.click();

        const player = page.locator('app-web-player-view');
        const titledSegments = player.locator(
            '.player-controls__timeline-segment--titled'
        );
        await expect(player).toBeVisible({ timeout: 20000 });
        await expect(titledSegments).toHaveCount(0);

        const block = page
            .locator('app-epg-timeline .epg-timeline__block')
            .filter({ hasText: PAST_PROGRAM })
            .first();
        await expect(block).toBeVisible({ timeout: 20000 });
        await block.click();

        const segment = player.locator(
            `.player-controls__timeline-segment[data-segment-title="${PAST_PROGRAM}"]`
        );
        await expect(segment).toHaveCount(1, { timeout: 30000 });

        const bar = player.locator('.player-controls__timeline-bar');
        await bar.hover();
        await expect(
            player.locator(
                '[data-test-id="player-controls-timeline-label-title"]'
            )
        ).toHaveText(PAST_PROGRAM);

        await row.click();
        await expect(titledSegments).toHaveCount(0, { timeout: 20000 });

        await channelItemByTitle(page, 'Night Sports').first().click();
        await page.getByTestId('xtream-epg-guide').click();
        const guide = page.locator('app-epg-guide');
        const earlier = guide.getByRole('button', {
            name: PAST_PROGRAM,
            exact: true,
        });
        await earlier.click();
        // C65 A (4): the picked programme opens beside the image, not in a
        // dialog, while the strip is drawn tall.
        await page
            .locator('app-epg-guide-now-playing')
            .getByRole('button', { name: 'Watch from start' })
            .click();
        await expect(segment).toHaveCount(1, { timeout: 30000 });
        await expect(
            player.locator('.player-controls__slider--timeline')
        ).toBeEnabled({ timeout: 30000 });
        await expect(page.locator('app-epg-guide-now-playing')).toContainText(
            PAST_PROGRAM
        );
        await expect(
            guide.getByRole('button', { name: CHANNEL, exact: true })
        ).toHaveAttribute('aria-pressed', 'true');
        await guide.getByRole('button', { name: CHANNEL, exact: true }).click();
        await expect(titledSegments).toHaveCount(0);
    } finally {
        await closeElectronApp(app);
    }
});
