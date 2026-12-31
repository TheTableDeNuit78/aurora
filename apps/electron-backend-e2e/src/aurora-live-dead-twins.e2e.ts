import type { APIRequestContext, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import { streamsAsked } from './support/streams-asked';
import {
    configureLiveFormat,
    expectLiveFormatPlaying,
} from './xtream-live-format.fixture';

// ---------------------------------------------------------------------------
// 3R-JUMELLES-MORTES-WARN (the 5th window, 5 Dec 2026): « FR: SOCCER PPV
// 132 » is sent twice under one name on Hugo's account, and both answer 200
// without a byte. The app tried one, then the other, and each click lost 22 s
// again. The `mortes` portal sends « FR - BEIN SPORTS 1 HD » twice, both
// without a byte (10000 and 10001, live-versions-fixture.spec.ts): one click
// tries each once, the next one the channel alone — the twin that just failed
// is not asked again. Nothing marks the tile (3R-ENLEVER-NE-REPONDENT-PAS-F4,
// Hugo, 18 Dec 2026 at 23:19), and no other channel is ever asked.
// ---------------------------------------------------------------------------

const tile = (page: Page, word: string) =>
    page.locator(
        `app-grid-list.live-all-items-grid mat-card.grid-card--tile[aria-label*="${word}"]`
    );

/** One request of a silent channel (`silent-live.ts` of the Xtream mock). */
interface SilentAsk {
    readonly at: number;
    readonly id: number;
    readonly what: 'playlist' | 'segment' | 'stream';
    readonly heldMs: number | null;
}

/**
 * The silent channel kept the player waiting for `never`, and holds none of
 * the account's places any more. Within 3 s: left alone, hls.js lets go of a
 * silent piece every ten, and asks for the next one.
 */
const expectLetGo = (
    request: APIRequestContext,
    id: number,
    never: SilentAsk['what']
) =>
    expect
        .poll(
            async () => {
                const response = await request.get(
                    `${xtreamMockServer}/silent-live/asked`
                );
                const { asked } = (await response.json()) as {
                    asked: SilentAsk[];
                };
                const own = asked.filter((ask) => ask.id === id);
                return {
                    waited: own.some(
                        (ask) => ask.what === never && ask.heldMs !== 0
                    ),
                    open: own.filter((ask) => ask.heldMs === null),
                };
            },
            { message: `${id} let go of`, timeout: 3_000 }
        )
        .toEqual({ waited: true, open: [] });

test.describe('Aurora: a channel whose versions all send nothing (3R-JUMELLES-MORTES-WARN)', () => {
    test('tries each version once, then says it; a second click never asks the dead twin again', async ({
        dataDir,
        request,
    }, testInfo) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const failure = page.getByTestId('playback-diagnostic-banner');
        const askedOf = async (id: number) =>
            (await streamsAsked(request, 'mortes')).filter(
                (asked) => asked === id
            ).length;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            // The built-in player, its format left on « auto », as Hugo's:
            // the `.m3u8` first, whose empty 200 the player reads as a
            // failure « HTTP 200 » — its server answered (3R-WARN-DES-ECHEC).
            await configureLiveFormat(page, 'html5');
            await addXtreamPortal(page, {
                username: 'mortes',
                password: 'mortes',
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-live').click();
            await expect(tile(page, 'BEIN SPORTS 1').first()).toBeVisible({
                timeout: 60_000,
            });
            expect(await streamsAsked(request, 'mortes')).toEqual([]);

            // One click: the first version, then the other one, then the
            // player says so.
            await tile(page, 'BEIN SPORTS 1').first().click();
            await expect
                .poll(() => askedOf(10001), { timeout: 90_000 })
                .toBeGreaterThan(0);
            await expect(failure).toBeVisible({ timeout: 60_000 });
            expect(await askedOf(10000)).toBeGreaterThan(0);
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: testInfo.outputPath('direct-jumelles-mortes.png'),
            });

            // « Précédent » gives the grid back, its tile as before.
            await page.keyboard.press('Alt+ArrowLeft');
            await expect(failure).toHaveCount(0);
            await expect(tile(page, 'BEIN SPORTS 1').first()).toBeVisible({
                timeout: 30_000,
            });

            // A second click: the channel alone, its twin known dead.
            const first = await askedOf(10000);
            const second = await askedOf(10001);
            await tile(page, 'BEIN SPORTS 1').first().click();
            await expect
                .poll(() => askedOf(10000), { timeout: 60_000 })
                .toBeGreaterThan(first);
            await expect(failure).toBeVisible({ timeout: 60_000 });
            expect(await askedOf(10001)).toBe(second);
            // Only these two, ever: the channels that play were not asked.
            expect(
                [...new Set(await streamsAsked(request, 'mortes'))].sort()
            ).toEqual([10000, 10001]);
        } finally {
            await closeElectronApp(app);
        }
    });
});

// ---------------------------------------------------------------------------
// DEFAUT-CHAINE-MUETTE-SANS-RELEVE (Hugo's CANAL+, 25 Dec 2026 at 17:52): a
// channel that opens and then sends nothing left the player black for 71 s,
// and no other version was tried — only a failure starts one, and a stream
// kept open never fails. The `muettes` portal: the FHD version of TF1, France
// 2, M6 and Arte goes silent, each at another step (`silent-channels.ts`), its
// HD version plays; CANAL+ HD, silent too, has no other version.
// ---------------------------------------------------------------------------
test.describe('Aurora: a channel that keeps the player waiting (DEFAUT-CHAINE-MUETTE-SANS-RELEVE)', () => {
    test('gives way to its other version, whatever it does not send, and says so when it has none', async ({
        dataDir,
        request,
    }, testInfo) => {
        test.setTimeout(900_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const failure = page.getByTestId('playback-diagnostic-banner');
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            // « auto », as Hugo's: the `.m3u8` first, the `.ts` once refused.
            await configureLiveFormat(page, 'html5');
            await addXtreamPortal(page, {
                username: 'muettes',
                password: 'muettes',
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-live').click();

            for (const [word, silent, never, other] of [
                ['TF1', 10000, 'segment', 10001],
                ['FRANCE 2', 10002, 'segment', 10003],
                ['M6', 10004, 'playlist', 10005],
                ['ARTE', 10006, 'stream', 10007],
            ] as const) {
                await expect(tile(page, word).first()).toBeVisible({
                    timeout: 60_000,
                });
                const given = page
                    .waitForRequest(
                        (asked) =>
                            new RegExp(
                                `(/|%2F)${other}\\.(ts|m3u8)\\b`,
                                'i'
                            ).test(asked.url()),
                        { timeout: 40_000 }
                    )
                    .then(() => Date.now());
                const clicked = Date.now();
                await tile(page, word).first().click();
                // Not before 12 s without a byte (a slow channel starts within
                // 7.7 s on his account), and never the minute it took.
                const seconds = ((await given) - clicked) / 1000;
                expect(seconds, `${word} gave way`).toBeGreaterThan(11.5);
                expect(seconds, `${word} gave way`).toBeLessThan(20);
                await expectLiveFormatPlaying(page, 'html5');
                await expect(failure, `${word} said to fail`).toHaveCount(0);
                await expectLetGo(request, silent, never);
                await page.keyboard.press('Alt+ArrowLeft');
            }

            // A second click: straight to the version that played, the silent
            // one is not asked again.
            const before = await streamsAsked(request, 'muettes');
            await expect(tile(page, 'ARTE').first()).toBeVisible({
                timeout: 30_000,
            });
            await tile(page, 'ARTE').first().click();
            await expectLiveFormatPlaying(page, 'html5');
            const again = (await streamsAsked(request, 'muettes')).slice(
                before.length
            );
            expect(again).toContain(10007);
            expect(again).not.toContain(10006);
            await page.keyboard.press('Alt+ArrowLeft');

            // Nothing to try instead: the player says so, later.
            await expect(tile(page, 'CANAL+').first()).toBeVisible({
                timeout: 60_000,
            });
            const clicked = Date.now();
            await tile(page, 'CANAL+').first().click();
            await expect(failure).toBeVisible({ timeout: 45_000 });
            const seconds = (Date.now() - clicked) / 1000;
            expect(seconds, 'CANAL+ said to fail').toBeGreaterThan(24.5);
            expect(seconds, 'CANAL+ said to fail').toBeLessThan(33);
            // No other engine comes here to close its connection.
            await expectLetGo(request, 10008, 'segment');
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: testInfo.outputPath('direct-chaine-muette.png'),
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
