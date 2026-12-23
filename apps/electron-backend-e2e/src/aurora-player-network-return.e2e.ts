import type { Page } from '@playwright/test';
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
    xtreamMockServer,
} from './electron-test-fixtures';
import { fetchXtreamEpgFixture } from './portal-mock-fixtures';
import {
    configureLiveFormat,
    expectLiveFormatPlaying,
} from './xtream-live-format.fixture';

// ---------------------------------------------------------------------------
// Idea 37 (CHOISIES.md:173-176; Hugo, 22 Nov 2026 at 14:56, C105, then 15:09
// « commencer a code »): when the network comes back, the player restarts at
// once what the cut broke, without waiting for « Réessayer ». The old app
// meant to (FEATURES.md:306) and Hugo saw it not restart on 23 Oct 2026
// (D692); here it stands on IPTVnator's own retry. The `debut` portal plays
// without the internet: its live .ts loops a local clip, so the cut is
// Chromium's own offline mode, seen by the page as `navigator.onLine`.
// ---------------------------------------------------------------------------

const CHANNEL = 'Timezone News';

test.describe('Aurora: the network that comes back restarts playback (idea 37)', () => {
    test('a channel the cut broke plays again on its own once the network is back', async ({
        dataDir,
        request,
    }, testInfo) => {
        test.setTimeout(240_000);
        const credentials = { username: 'debut', password: 'debut' };
        await resetMockServers(request, ['xtream']);
        const fixture = await fetchXtreamEpgFixture(request, credentials);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const streamRequests: string[] = [];
        const seen: { at: number; what: string }[] = [];
        const isLive = (url: string) =>
            new URL(url).pathname.startsWith('/live/debut/');
        page.on('request', (sent) => {
            if (!isLive(sent.url())) return;
            streamRequests.push(sent.url());
            seen.push({ at: Date.now(), what: 'demande' });
        });
        page.on('response', (got) => {
            if (isLive(got.url()))
                seen.push({ at: Date.now(), what: `repond ${got.status()}` });
        });
        page.on('requestfailed', (lost) => {
            if (isLive(lost.url()))
                seen.push({
                    at: Date.now(),
                    what: `perdue ${lost.failure()?.errorText}`,
                });
        });
        let backAt = Date.now();
        /** What came since the network is back, in order: P the page, S the server. */
        const story = (journal: { at: number; what: string; port: number }[]) =>
            [
                ...seen.map((x) => ({ at: x.at, what: `P ${x.what}` })),
                ...journal.map((x) => ({
                    at: x.at,
                    what: `S ${x.what} ${x.port}`,
                })),
            ]
                .filter((x) => x.at >= backAt)
                .sort((a, b) => a.at - b.at)
                .map((x) => `+${x.at - backAt} ${x.what}`)
                .join(' ; ');
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            // Hugo's player, on the provider's own MPEG-TS.
            await configureLiveFormat(page, 'html5', 'ts');
            await addXtreamPortal(page, credentials);
            await waitForXtreamWorkspaceReady(page);

            // The suite runs in English (e2e-english-ui.preload.cjs); Hugo
            // sees Aurora in French (C33 A): switch the way he would.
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
            const banner = page.getByTestId('playback-diagnostic-banner');

            await test.step('cut before the channel: it fails, then plays once the network is back', async () => {
                await setNetwork(page, false);
                await row.click();
                await expect(banner).toBeVisible({ timeout: 60_000 });
                // 4-27: the cause goes first. No request of the app's own
                // answers for the channel behind it since 18 Dec 2026
                // (3R-ENLEVER-NE-REPONDENT-PAS-F4): nothing denies the cut.
                await expect(banner).toContainText('Pas de connexion Internet');
                // No server answered: no HTTP code, so not « Serveur occupé ».
                await expect(banner).not.toContainText('HTTP');
                await page.mouse.move(8, 890);
                await page.screenshot({
                    path: testInfo.outputPath('reseau-coupe.png'),
                });

                const sentBefore = streamRequests.length;
                backAt = Date.now();
                await setNetwork(page, true);
                // Nobody presses « Réessayer »: the network back is enough.
                await expect(banner).toBeHidden({ timeout: 30_000 });
                // The panel goes with the retry; its request follows.
                await expect
                    .poll(() => streamRequests.length, { timeout: 20_000 })
                    .toBeGreaterThan(sentBefore);
                await expectLiveFormatPlaying(page, 'html5');
                await page.mouse.move(8, 890);
                await page.screenshot({
                    path: testInfo.outputPath('reseau-revenu.png'),
                });
                const look = await (
                    await request.post(`${xtreamMockServer}/cut-live?look=1`)
                ).json();
                const opened = look.journal.filter(
                    (x: { at: number; what: string }) =>
                        x.at >= backAt && x.what === 'ouvre'
                ).length;
                expect(
                    [opened, streamRequests.length - sentBefore, look.open],
                    `RETOUR ${story(look.journal)}`
                ).toEqual([1, 1, 1]);
            });

            await test.step('cut while it plays: no error, it restarts on its own and plays again once the network is back (H26-5-1b)', async () => {
                // Chromium's offline mode leaves an open stream alone; a real
                // cut breaks it: the provider drops it (POST /cut-live).
                await expect
                    .poll(() => advances(page), { timeout: 30_000 })
                    .toBe(true);
                await setNetwork(page, false);
                const cut = await request.post(`${xtreamMockServer}/cut-live`);
                const said = await cut.json();
                expect(said.cut, `COUPE ${story(said.journal)}`).toBe(1);
                // Since H26-5-1b (ef43e7134, 27 Nov 2026), a channel that has
                // played and is cut restarts on its own, up to
                // LIVE_MAX_NETWORK_ATTEMPTS tries
                // (`mpegts-live-recovery.ts:66-110`), instead of « Impossible
                // de charger le flux » (before 9b: « n'a pas pu décoder »).
                // The picture stops while the network is gone…
                await expect
                    .poll(() => advances(page), { timeout: 30_000 })
                    .toBe(false);
                // …and no error comes while it tries again.
                for (let second = 0; second < 10; second += 1) {
                    await expect(banner).toBeHidden();
                    await page.waitForTimeout(1_000);
                }
                await page.mouse.move(8, 890);
                await page.screenshot({
                    path: testInfo.outputPath('reseau-coupe-en-lecture.png'),
                });

                await setNetwork(page, true);
                // Nobody presses anything: the network back is enough.
                await expect
                    .poll(() => advances(page), { timeout: 30_000 })
                    .toBe(true);
                await expect(banner).toBeHidden();
                await page.mouse.move(8, 890);
                await page.screenshot({
                    path: testInfo.outputPath('reseau-revenu-en-lecture.png'),
                });
            });
        } finally {
            await setNetwork(page, true).catch(() => undefined);
            await closeElectronApp(app);
        }
    });
});

/** Whether the picture moves: its time grows over one second. */
async function advances(page: Page): Promise<boolean> {
    const video = page.locator('app-web-player-view video').first();
    if ((await video.count()) === 0) return false;
    const grown = await video.evaluate(async (element: HTMLVideoElement) => {
        const start = element.currentTime;
        await new Promise((resolve) => setTimeout(resolve, 1_000));
        return element.currentTime - start;
    });
    return grown > 0.5;
}

/** Chromium's offline mode: the page sees it, `online` fires when it ends. */
async function setNetwork(page: Page, online: boolean): Promise<void> {
    await page.context().setOffline(!online);
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(online);
}
