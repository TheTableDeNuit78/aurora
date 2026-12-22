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
// Idea 17 (CHOISIES.md:80-83; Hugo, 22 Nov 2026 at 14:56, C105, then 15:09
// « commencer a code »): « Revoir depuis le début » — on a channel whose
// provider keeps an archive, the player's corner names the programme on air
// and replays it from its start; while it replays, the same corner brings the
// broadcast back. The old app never built it (IDEES.md:46, « Reste, pas
// détaillé », D628): it stands on IPTVnator's own catch-up — its timeshift
// playback and the shared controls' corner. The `debut` portal is the EPG
// fixture played without the network: its live .ts loops a real clip, and
// its timeshift answers the local one.
//
// #27 (seen by the fenêtre 4, 22 Nov 2026 at 20:33; Hugo, 14:36 : « ave les
// defuats rencontre corriger »): in the guide, a click on the programme on
// air tunes its channel, and the sheet beside the image shows what plays —
// it offered « Fermer le guide » and « Réduire le lecteur », never « Revoir
// depuis le début », which only the I key's sheet had. With the mouse alone,
// what plays now offers it too, and replays it out of the archive.
// ---------------------------------------------------------------------------

const CHANNEL = 'Timezone News';
const ON_AIR = 'Global Headlines';

test.describe('Aurora: Direct replays the programme on air (idea 17)', () => {
    test('the corner replays the programme on air from its start, then brings the broadcast back; the guide replays it too, by its I key and with the mouse alone', async ({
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
            // Hugo's player, on the provider's own MPEG-TS.
            await configureLiveFormat(page, 'html5', 'ts');
            await addXtreamPortal(page, credentials);
            await waitForXtreamWorkspaceReady(page);

            // The suite runs in English (e2e-english-ui.preload.cjs); Hugo
            // sees Aurora in French (C33 A), and the button's words are read
            // here: switch the way he would, in Settings.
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

            const player = page.locator('app-web-player-view');
            const startOver = page.getByTestId('player-controls-start-over');
            const backToLive = page.getByTestId(
                'player-controls-start-over-live'
            );
            const replayed = player.locator(
                `.player-controls__timeline-segment[data-segment-title="${ON_AIR}"]`
            );
            const titledSegments = player.locator(
                '.player-controls__timeline-segment--titled'
            );

            // The programme on air on the player's bar (5-BARRE-PROGRAMME-F5).
            const programme = page.getByTestId('player-controls-programme');
            const clock = (part: 'start' | 'stop') =>
                page.getByTestId(`player-controls-programme-${part}`);
            const minutes = async (part: 'start' | 'stop') => {
                const text = (await clock(part).innerText()).trim();
                expect(text).toMatch(/^\d{2}:\d{2}$/);
                const [hours, rest] = text.split(':').map(Number);
                return hours * 60 + rest;
            };

            const guide = page.locator('app-epg-guide');
            const sheet = page.locator('app-epg-guide-now-playing');
            const onAirCard = guide
                .locator('app-epg-guide-row')
                .filter({
                    has: page
                        .locator('.epg-guide-row__channel')
                        .and(page.getByLabel(CHANNEL, { exact: true })),
                })
                .locator('.epg-guide-row__block.is-now')
                .first();
            // By its name, as Hugo reads it: the suite's test ids are
            // `data-test-id`, the guide's button carries `data-testid`.
            const guideStartOver = sheet.getByRole('button', {
                name: 'Revoir depuis le début',
                exact: true,
            });
            const closeGuide = sheet.getByRole('button', {
                name: /Fermer le guide/,
            });

            await test.step('the corner replays the programme on air from its start, then brings the broadcast back', async () => {
                // Live: the corner names the programme on air.
                await player.hover();
                await expect(startOver).toBeVisible({ timeout: 20_000 });
                await expect(startOver).toHaveAttribute(
                    'aria-label',
                    `Revoir depuis le début\u00a0: ${ON_AIR}`
                );
                await expect(backToLive).toHaveCount(0);
                await expect(titledSegments).toHaveCount(0);

                // Its bar (C351 c): the start, the bar, the end, then LIVE;
                // half an hour in the mock, filled to where the broadcast is
                // by the clock — the start is known to the minute, 3.4 %.
                await expect(programme).toBeVisible();
                const start = await minutes('start');
                const stop = await minutes('stop');
                expect((stop - start + 1440) % 1440).toBe(30);
                const drawn = await programme.evaluate((bar, from) => {
                    const now = new Date();
                    const at = now.getHours() * 60 + now.getMinutes();
                    const fill = bar.querySelector(
                        '.player-controls__timeline-fill'
                    );
                    return {
                        filled:
                            (fill?.getBoundingClientRect().width ?? 0) /
                            bar.getBoundingClientRect().width,
                        byTheClock: ((at - from + 1440) % 1440) / 30,
                    };
                }, start);
                expect(Math.abs(drawn.filled - drawn.byTheClock)).toBeLessThan(
                    0.05
                );
                const row = [];
                for (const part of [
                    clock('start'),
                    programme,
                    clock('stop'),
                    player.locator('.player-controls__live-badge'),
                ]) {
                    const box = await part.boundingBox();
                    row.push(box?.x ?? NaN, (box?.x ?? 0) + (box?.width ?? 0));
                }
                expect(row).toEqual([...row].sort((a, b) => a - b));
                await page.screenshot({
                    path: testInfo.outputPath(
                        'direct-revoir-depuis-le-debut.png'
                    ),
                });

                // The click replays it out of the archive, from its start: the
                // seek bar draws it, and the corner offers the broadcast back.
                await startOver.click();
                await expect(replayed).toHaveCount(1, { timeout: 30_000 });
                await expectLiveFormatPlaying(page, 'html5');
                await player.hover();
                await expect(backToLive).toBeVisible({ timeout: 20_000 });
                await expect(backToLive).toHaveAttribute(
                    'aria-label',
                    'Revenir au direct'
                );
                await expect(startOver).toHaveCount(0);
                await expect(programme).toHaveCount(0);
                await page.screenshot({
                    path: testInfo.outputPath('direct-revoir-en-cours.png'),
                });

                // Back to the broadcast: no programme on the bar any more, and
                // the corner names the programme on air again.
                await backToLive.click();
                await expect(titledSegments).toHaveCount(0, {
                    timeout: 20_000,
                });
                await player.hover();
                await expect(startOver).toBeVisible({ timeout: 20_000 });
                await expect(backToLive).toHaveCount(0);
                await expect(programme).toBeVisible();
                await page.screenshot({
                    path: testInfo.outputPath('direct-revoir-revenu.png'),
                });
            });

            await test.step('the guide replays it too: the card on air, the I key, « Revoir depuis le début » beside « Regarder »', async () => {
                // The guide offers it too (the 5th window's #23, 900302806): the
                // programme on air, opened in its row, has « Revoir depuis le
                // début » beside « Regarder », which replays it out of the
                // archive the same way. A click on a card on air tunes its
                // channel (`onBlockClick`); its sheet opens with the I key.
                await page.getByTestId('xtream-epg-guide').click();
                await expect(onAirCard).toBeInViewport({ timeout: 30_000 });
                await onAirCard.click();
                await expect(onAirCard).toBeFocused();
                await page.keyboard.press('i');
                await expect(guideStartOver).toBeVisible({ timeout: 20_000 });
                await expect(guideStartOver).toHaveAttribute(
                    'data-testid',
                    'start-over'
                );
                await expect(
                    sheet.getByRole('button', { name: `Regarder ${CHANNEL}` })
                ).toBeVisible();
                await page.mouse.move(8, 890);
                await page.screenshot({
                    path: testInfo.outputPath(
                        'guide-revoir-depuis-le-debut.png'
                    ),
                });
                const archive = page.waitForRequest((sent) =>
                    sent.url().includes('/timeshift/debut/debut/')
                );
                await guideStartOver.click();
                await archive;
                await expect(guideStartOver).toHaveCount(0);
                await expectLiveFormatPlaying(page, 'html5');

                // Out of the guide, the bar draws the programme replayed, and the
                // corner offers the broadcast back.
                await page.keyboard.press('Escape');
                await expect(guide).toBeHidden({ timeout: 20_000 });
                await expect(replayed).toHaveCount(1, { timeout: 30_000 });
                await player.hover();
                await expect(backToLive).toBeVisible({ timeout: 20_000 });
                await expect(startOver).toHaveCount(0);
                await page.screenshot({
                    path: testInfo.outputPath('guide-revoir-en-cours.png'),
                });
            });

            await test.step('back on the broadcast, the guide replays what plays, with the mouse alone (#27)', async () => {
                await backToLive.click();
                await expect(titledSegments).toHaveCount(0, {
                    timeout: 20_000,
                });
                await expectLiveFormatPlaying(page, 'html5');
                await page.getByTestId('xtream-epg-guide').click();
                await expect(onAirCard).toBeInViewport({ timeout: 30_000 });

                // What plays already offers it, beside « Fermer le guide ».
                await expect(guideStartOver).toBeVisible({ timeout: 20_000 });
                await expect(closeGuide).toBeVisible();

                // The click on the card on air: no I key, the sheet still says
                // what plays, with the button in its row.
                await onAirCard.click();
                await expect(sheet.locator('.now-playing__title')).toHaveText(
                    ON_AIR
                );
                await expect(guideStartOver).toBeVisible();
                await expect(guideStartOver).toHaveAttribute(
                    'data-testid',
                    'start-over'
                );
                const sheetBox = await sheet.boundingBox();
                const buttonBox = await guideStartOver.boundingBox();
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
                await guideStartOver.click();
                await archive;
                await expect(guideStartOver).toHaveCount(0, {
                    timeout: 20_000,
                });
                await expect(closeGuide).toBeFocused();
                await expectLiveFormatPlaying(page, 'html5');
                await page.screenshot({
                    path: testInfo.outputPath('guide-ce-qui-joue-revu.png'),
                });

                // Out of the guide, the bar draws the programme replayed.
                await page.keyboard.press('Escape');
                await expect(guide).toBeHidden({ timeout: 20_000 });
                await expect(replayed).toHaveCount(1, { timeout: 30_000 });
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
