import {
    addXtreamPortal,
    channelItemByTitle,
    clickCategoryByNameExact,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { fetchXtreamEpgFixture } from './portal-mock-fixtures';
import {
    configureLiveFormat,
    expectLiveFormatPlaying,
} from './xtream-live-format.fixture';

// ---------------------------------------------------------------------------
// #27 (seen by the fenêtre 4, 22 Nov 2026 at 20:33; Hugo, 14:36 : « ave les
// defuats rencontre corriger »): in the guide, a click on the programme on
// air tunes its channel, and the sheet beside the image shows what plays —
// it offered « Fermer le guide » and « Réduire le lecteur », never « Revoir
// depuis le début », which only the I key's sheet had (idea 17). With the
// mouse alone, what plays now offers it too, and replays it out of the
// archive. The `debut` portal is the EPG fixture played without the network
// (the fenêtre 4's, `aurora-live-start-over.e2e.ts`).
// ---------------------------------------------------------------------------

const CHANNEL = 'Timezone News';
const ON_AIR = 'Global Headlines';

test.describe('Aurora: the guide replays what plays (#27)', () => {
    test('a click on the programme on air, then « Revoir depuis le début » beside « Fermer le guide »', async ({
        dataDir,
        request,
    }, testInfo) => {
        test.setTimeout(240_000);
        const credentials = { username: 'debut', password: 'debut' };
        await resetMockServers(request, ['xtream']);
        const fixture = await fetchXtreamEpgFixture(request, credentials);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await configureLiveFormat(page, 'html5', 'ts');
            await addXtreamPortal(page, credentials);
            await waitForXtreamWorkspaceReady(page);

            // Hugo reads Aurora in French (C33 A): the button by its words.
            await openSettings(page);
            await openSettingsSection(page, 'general');
            await page.getByTestId('select-language').click();
            await page.getByTestId('fr').click();
            await saveSettings(page);
            await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
            await page.getByTestId('bar-tab-live').click();
            await clickCategoryByNameExact(page, fixture.categoryName);
            const row = channelItemByTitle(page, CHANNEL).first();
            await expect(row).toBeVisible({ timeout: 20_000 });
            await row.click();
            await expectLiveFormatPlaying(page, 'html5');

            const guide = page.locator('app-epg-guide');
            const sheet = page.locator('app-epg-guide-now-playing');
            const closeGuide = sheet.getByRole('button', {
                name: /Fermer le guide/,
            });
            const startOver = sheet.getByRole('button', {
                name: 'Revoir depuis le début',
                exact: true,
            });
            await page.getByTestId('xtream-epg-guide').click();
            const onAirCard = guide
                .locator('app-epg-guide-row')
                .filter({
                    has: page
                        .locator('.epg-guide-row__channel')
                        .and(page.getByLabel(CHANNEL, { exact: true })),
                })
                .locator('.epg-guide-row__block.is-now')
                .first();
            await expect(onAirCard).toBeInViewport({ timeout: 30_000 });

            // What plays already offers it, beside « Fermer le guide ».
            await expect(startOver).toBeVisible({ timeout: 20_000 });
            await expect(closeGuide).toBeVisible();

            // The click on the card on air: no I key, the sheet still says
            // what plays, with the button in its row.
            await onAirCard.click();
            await expect(sheet.locator('.now-playing__title')).toHaveText(
                ON_AIR
            );
            await expect(startOver).toBeVisible();
            await expect(startOver).toHaveAttribute(
                'data-testid',
                'start-over'
            );
            const sheetBox = await sheet.boundingBox();
            const buttonBox = await startOver.boundingBox();
            const closeBox = await closeGuide.boundingBox();
            expect(sheetBox && buttonBox && closeBox).toBeTruthy();
            if (sheetBox && buttonBox && closeBox) {
                // Inside the sheet, on Close's line, after it.
                expect(buttonBox.y).toBeGreaterThanOrEqual(sheetBox.y);
                expect(buttonBox.y + buttonBox.height).toBeLessThanOrEqual(
                    sheetBox.y + sheetBox.height + 0.5
                );
                expect(buttonBox.x + buttonBox.width).toBeLessThanOrEqual(
                    sheetBox.x + sheetBox.width + 0.5
                );
                expect(
                    Math.abs(
                        buttonBox.y +
                            buttonBox.height / 2 -
                            (closeBox.y + closeBox.height / 2)
                    )
                ).toBeLessThan(2);
                expect(buttonBox.x).toBeGreaterThan(closeBox.x);
            }
            await page.mouse.move(8, 890);
            await page.screenshot({
                path: testInfo.outputPath('guide-ce-qui-joue-revoir.png'),
            });

            // It replays out of the archive; the button goes, the focus
            // stays in the sheet, on « Fermer le guide ».
            const archive = page.waitForRequest((sent) =>
                sent.url().includes('/timeshift/debut/debut/')
            );
            await startOver.click();
            await archive;
            await expect(startOver).toHaveCount(0, { timeout: 20_000 });
            await expect(closeGuide).toBeFocused();
            await expectLiveFormatPlaying(page, 'html5');
            await page.screenshot({
                path: testInfo.outputPath('guide-ce-qui-joue-revu.png'),
            });

            // Out of the guide, the bar draws the programme replayed.
            await page.keyboard.press('Escape');
            await expect(guide).toBeHidden({ timeout: 20_000 });
            await expect(
                page
                    .locator('app-web-player-view')
                    .locator(
                        `.player-controls__timeline-segment[data-segment-title="${ON_AIR}"]`
                    )
            ).toHaveCount(1, { timeout: 30_000 });
        } finally {
            await closeElectronApp(app);
        }
    });
});
