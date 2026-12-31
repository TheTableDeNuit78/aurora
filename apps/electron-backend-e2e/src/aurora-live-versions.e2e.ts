import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { streamsAsked } from './support/streams-asked';
import {
    configureLiveFormat,
    expectLiveFormatPlaying,
} from './xtream-live-format.fixture';

// ---------------------------------------------------------------------------
// C235 b and C236 a (Hugo, 30 Nov 2026 at 17:59, 18:07 and 18:12): one
// channel's versions are its rows under one name once the country and the
// quality are left out. A channel that sends nothing and whose version in
// its own country plays starts that version in its place; another country's
// is only offered, in a bar under the player. The `versions` portal: « FR -
// FRANCE 2 FHD ◉ » (10000) and « CH - BOOMERANG HD » answer 200 without a
// byte; « FR - FRANCE 2 HD » (10003) and « BE - BOOMERANG HD » loop a real
// clip. Nothing is asked before the first click
// (3R-ENLEVER-NE-REPONDENT-PAS-F4). Switzerland, not the Netherlands: the
// French-only list hides a Dutch channel. Idea 44: France 2 is one line, its
// FHD version first, « FHD » on its own button after the name.
// ---------------------------------------------------------------------------

const tile = (page: Page, ...words: string[]) =>
    page.locator(
        'app-grid-list.live-all-items-grid mat-card.grid-card--tile' +
            words.map((word) => `[aria-label*="${word}"]`).join('')
    );

test.describe('Aurora: the versions of a channel that sends nothing (C235 b, C236 a)', () => {
    test('plays its own country’s version that plays, and offers another country’s', async ({
        dataDir,
        request,
    }, testInfo) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            // The built-in player reads the provider's MPEG-TS itself.
            await configureLiveFormat(page, 'html5', 'ts');
            await addXtreamPortal(page, {
                username: 'versions',
                password: 'versions',
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-live').click();
            await expect(tile(page, 'FRANCE 2 FHD')).toBeVisible({
                timeout: 60_000,
            });

            expect(await streamsAsked(request, 'versions')).toEqual([]);

            // 3R-CASE-ROND-SONDE (Hugo, 5 Dec 2026 at 02:48: « oui »): the
            // first start on the account asks « Compte plein »; past its
            // « go », the row of the clicked channel in the list beside the
            // player keeps a spinner until the player answers. Watched frame
            // by frame, from before the click.
            // 3R-ROND-JUMELLE: `last`, the time of the last frame showing it.
            // 3R-ROND-LECTEUR: `player`, the frames where it is in the middle
            // of the player too (in the page; its look is the case's
            // capture), the player saying it is busy; `playerLast`, the time
            // of the last one — the row's own frame, one clock per frame.
            await page.evaluate(() => {
                const seen = { row: 0, last: 0, player: 0, playerLast: 0 };
                (window as unknown as { __rond: typeof seen }).__rond = seen;
                const tick = () => {
                    const now = Date.now();
                    const rows = Array.from(
                        document.querySelectorAll('app-channel-list-item')
                    );
                    if (
                        rows.some(
                            (row) =>
                                (row.textContent ?? '').includes('FRANCE 2') &&
                                !!row.querySelector(
                                    '[data-test-id="channel-list-starting"]'
                                ) &&
                                !!row.querySelector('[aria-busy="true"]')
                        )
                    ) {
                        seen.row++;
                        seen.last = now;
                    }
                    if (
                        document.querySelector(
                            '.video-player[aria-busy="true"] > [data-test-id="live-player-starting"]'
                        )
                    ) {
                        seen.player++;
                        seen.playerLast = now;
                    }
                    requestAnimationFrame(tick);
                };
                requestAnimationFrame(tick);
            });

            // 3R-ROND-JUMELLE: the first ask of its HD version's stream
            // (« FR - FRANCE 2 HD », 10003 in the `versions` scenario,
            // live-versions-fixture.spec.ts:119-121) — its address, or a
            // relay's carrying it encoded; the row's spinner is still there
            // after it, until that version's picture. Never asked: the wait
            // fails, and the test with it.
            const versionAsked = page
                .waitForRequest((request) =>
                    /(\/|%2F)10003\.(ts|m3u8)\b/i.test(request.url())
                )
                .then(() => Date.now());

            // France 2 FHD sends nothing; its HD version, same country,
            // plays under its tile, without a click more and without a bar.
            await tile(page, 'FRANCE 2 FHD').click();
            await expectLiveFormatPlaying(page, 'html5');
            const versionAskedAt = await versionAsked;
            const seen = await page.evaluate(
                () =>
                    (
                        window as unknown as {
                            __rond: {
                                row: number;
                                last: number;
                                player: number;
                                playerLast: number;
                            };
                        }
                    ).__rond
            );
            expect(seen.row).toBeGreaterThan(0);
            expect(seen.player).toBeGreaterThan(0);
            expect(versionAskedAt).toBeGreaterThan(0);
            expect(seen.last).toBeGreaterThan(versionAskedAt);
            expect(seen.playerLast).toBeGreaterThan(versionAskedAt);
            await expect(
                page.locator(
                    'app-channel-list-item [data-test-id="channel-list-starting"]'
                )
            ).toHaveCount(0);
            await expect(
                page.locator(
                    '.video-player [data-test-id="live-player-starting"]'
                )
            ).toHaveCount(0);
            await expect(
                page.locator('.video-player[aria-busy="true"]')
            ).toHaveCount(0);
            // 3R-ROND-LECTEUR: the player's spinner leaves in the row's frame.
            const end = await page.evaluate(
                () =>
                    (
                        window as unknown as {
                            __rond: { last: number; playerLast: number };
                        }
                    ).__rond
            );
            expect(end.playerLast).toBe(end.last);
            await expect(page.getByTestId('live-versions')).toHaveCount(0);
            await expect(
                page.locator('app-playback-diagnostic-panel')
            ).toHaveCount(0);
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: testInfo.outputPath('direct-version-meme-pays.png'),
            });

            // Boomerang CH sends nothing and has no version in its country:
            // Belgium's is offered under the player, never played for it.
            // A channel playing, the grid has become the list beside it.
            await page
                .locator('app-channel-list-item')
                .filter({ hasText: 'CH - BOOMERANG HD' })
                .click();
            const choices = page.getByTestId('live-version-choice');
            await expect(page.getByTestId('live-versions')).toContainText(
                'This channel is not responding. Try another version:',
                { timeout: 30_000 }
            );
            await expect(choices).toHaveText(['BE - BOOMERANG HD']);
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: testInfo.outputPath('direct-version-barre.png'),
            });

            await choices.first().click();
            await expectLiveFormatPlaying(page, 'html5');
            await expect(page.getByTestId('live-versions')).toHaveCount(0);
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: testInfo.outputPath('direct-version-autre-pays.png'),
            });

            // France 2 FHD again: its HD version plays at once, the stream
            // that sent nothing is not asked a second time.
            const askedOf = async (id: number) =>
                (await streamsAsked(request, 'versions')).filter(
                    (asked) => asked === id
                ).length;
            const silent = await askedOf(10000);
            const played = await askedOf(10003);
            expect(silent).toBeGreaterThan(0);
            await page
                .locator('app-channel-list-item')
                .filter({ hasText: 'FR - FRANCE 2' })
                .click();
            await expect
                .poll(() => askedOf(10003), { timeout: 30_000 })
                .toBeGreaterThan(played);
            await expectLiveFormatPlaying(page, 'html5');
            expect(await askedOf(10000)).toBe(silent);
        } finally {
            await closeElectronApp(app);
        }
    });
});
