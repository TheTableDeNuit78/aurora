import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { closeDesktopMini } from './playable-stream-fixture';
import { readVisibleSidebarCategories } from './sidebar-categories.e2e-support';
import { streamsAsked } from './support/streams-asked';
import {
    configureLiveFormat,
    expectLiveFormatPlaying,
    liveChannels,
} from './xtream-live-format.fixture';

// ---------------------------------------------------------------------------
// Idea 38 (CHOISIES.md:177-180; Hugo, 22 Nov 2026 at 14:56, C105, then 15:09
// « commencer a code »): « Touches multimédia du clavier — lecture/pause,
// suivant (épisode suivant ou chaîne), précédent (chaîne précédente), prises
// au système seulement pendant une lecture ». The old player's media keys
// (`media-keys.ts`), adapted to IPTVnator through the page's media session,
// which Windows feeds while the player plays. A real key press would reach
// whatever else plays on the machine, so the keys are pressed the way
// Chromium does it: by calling the handlers the page gave the session.
// ---------------------------------------------------------------------------

type MediaKey = 'play' | 'pause' | 'nexttrack' | 'previoustrack';
type KeyWindow = Window & {
    __auroraMediaKeys?: Record<string, MediaSessionActionHandler | null>;
};

/** Records the handlers the page gives the session, still passing them on. */
async function watchMediaSession(page: Page): Promise<void> {
    await page.evaluate(() => {
        const session = navigator.mediaSession;
        const original = session.setActionHandler.bind(session);
        const handlers: Record<string, MediaSessionActionHandler | null> = {};
        (window as KeyWindow).__auroraMediaKeys = handlers;
        session.setActionHandler = (action, handler) => {
            original(action, handler);
            handlers[action] = handler;
        };
    });
}

const heldKeys = (page: Page) =>
    page.evaluate(() =>
        Object.entries((window as KeyWindow).__auroraMediaKeys ?? {})
            .filter(([, handler]) => typeof handler === 'function')
            .map(([action]) => action)
            .sort()
    );

const pressKey = (page: Page, action: MediaKey) =>
    page.evaluate((key) => {
        const handler = (window as KeyWindow).__auroraMediaKeys?.[key];
        if (typeof handler !== 'function') {
            throw new Error(`no handler for ${key}`);
        }
        handler({ action: key } as MediaSessionActionDetails);
    }, action);

/** A burst, 120 ms apart as a finger goes: the presses a handler took. */
const pressQuickly = (page: Page, action: MediaKey, presses: number) =>
    page.evaluate(
        async ([key, count]) => {
            let taken = 0;
            for (let press = 0; press < count; press++) {
                const handler = (window as KeyWindow).__auroraMediaKeys?.[key];
                if (typeof handler === 'function') {
                    handler({ action: key } as MediaSessionActionDetails);
                    taken++;
                }
                await new Promise((resolve) => setTimeout(resolve, 120));
            }
            return taken;
        },
        [action, presses] as const
    );

const overlayTitle = (page: Page) =>
    page.evaluate(() => navigator.mediaSession.metadata?.title ?? null);

const isPaused = (video: Locator) =>
    video.evaluate((element: HTMLVideoElement) => element.paused);

/** The stream the player reads: another one for each channel. */
const streamOf = (video: Locator) =>
    video.evaluate((element: HTMLVideoElement) => element.currentSrc);

/** The title the inline player is given, as the guide's heading writes it. */
const playingTitle = (page: Page) =>
    page.locator('.epg-timeline__heading b').first();

async function openFirstCategory(page: Page): Promise<void> {
    const categories = async () =>
        (await readVisibleSidebarCategories(page)).filter((category) =>
            /^\d+$/u.test(category.id)
        );
    await expect
        .poll(async () => (await categories()).length, { timeout: 60_000 })
        .toBe(2);
    const [first] = await categories();
    await page
        .locator(
            `app-workspace-context-panel .category-item[data-category-id="${first.id}"]`
        )
        .click();
    await expect(liveChannels(page)).toHaveCount(3, { timeout: 30_000 });
}

test.describe('Aurora: the keyboard media keys drive the player (idea 38)', () => {
    test('lecture/pause, « précédent » and « suivant » while a channel plays, never taken by the desktop, nothing once it closes', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            // Hugo's player, on the provider's own MPEG-TS.
            await configureLiveFormat(page, 'html5', 'ts');
            await addXtreamPortal(page, {
                username: 'cadres',
                password: 'cadres',
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-live').click();
            await openFirstCategory(page);

            // Nothing is taken from the system before a channel plays.
            await watchMediaSession(page);
            expect(await heldKeys(page)).toEqual([]);

            await liveChannels(page)
                .filter({ hasText: 'TF1 FHD' })
                .first()
                .click();
            await expect(playingTitle(page)).toHaveText('FR - TF1 FHD', {
                timeout: 30_000,
            });
            const video = await expectLiveFormatPlaying(page, 'html5');
            await expect
                .poll(() => heldKeys(page), { timeout: 15_000 })
                .toEqual(['nexttrack', 'pause', 'play', 'previoustrack']);
            // Windows' media overlay names what plays.
            await expect.poll(() => overlayTitle(page)).toBe('FR - TF1 FHD');

            // Lecture/pause.
            await pressKey(page, 'pause');
            await expect.poll(() => isPaused(video)).toBe(true);
            await pressKey(page, 'play');
            await expect.poll(() => isPaused(video)).toBe(false);

            // C151 (Hugo, 27 Nov 2026 at 02:12: « passer à la prochaine
            // chaîne »; 02:21: « il doit aller à la chaîne d'avant »): from the
            // second channel, « suivant » plays the next one of the list —
            // not TF1, the channel last watched — and goes round at its end;
            // « précédent » walks it back, round at its start.
            await liveChannels(page)
                .filter({ hasText: 'FRANCE 2' })
                .first()
                .click();
            await expect(playingTitle(page)).toHaveText('FR - FRANCE 2', {
                timeout: 30_000,
            });
            await expect.poll(() => overlayTitle(page)).toBe('FR - FRANCE 2');
            const zapTo = async (key: MediaKey, title: string | RegExp) => {
                await expect
                    .poll(() => heldKeys(page), { timeout: 15_000 })
                    .toHaveLength(4);
                await pressKey(page, key);
                await expect(playingTitle(page)).toHaveText(title, {
                    timeout: 30_000,
                });
                // Windows' media overlay follows.
                await expect
                    .poll(() => overlayTitle(page))
                    .toEqual(
                        typeof title === 'string'
                            ? title
                            : expect.stringMatching(title)
                    );
            };
            await zapTo('nexttrack', /DISNEY\+ 5/u);
            await zapTo('nexttrack', 'FR - TF1 FHD');
            await zapTo('previoustrack', /DISNEY\+ 5/u);
            const before = await streamOf(video);
            await zapTo('previoustrack', 'FR - FRANCE 2');

            // Its page left while it plays, the channel goes on in the PC's
            // mini (4b-1), and the keys with it. Its own picture first: a
            // channel left before it has one goes with its page instead
            // (`MiniPlayerService.leavePage`).
            await expect.poll(() => streamOf(video)).not.toBe(before);
            await expectLiveFormatPlaying(page, 'html5');

            await test.step('five quick « suivant » ask the provider for the last channel once, for none he walks past', async () => {
                const asked = () => streamsAsked(request, 'cadres');
                const already = await asked();
                // The first one played above, and the one playing now.
                const tf1 = already[0];
                const france2 = already[already.length - 1];
                expect(france2).not.toBe(tf1);
                const burst = async () => (await asked()).slice(already.length);
                // read once: the presses themselves, a retry would press again
                expect(await pressQuickly(page, 'nexttrack', 5)).toBe(5);
                await expect(playingTitle(page)).toHaveText('FR - TF1 FHD');
                await expect.poll(burst).toContain(tf1);
                await expectLiveFormatPlaying(page, 'html5');
                // Before it, at most the channel of the first press: tuned at
                // once, it may be let go before its request leaves.
                const streams = await burst();
                expect(streams.filter((id) => id === tf1)).toHaveLength(1);
                expect(streams).not.toContain(france2);
                expect(streams.length).toBeLessThanOrEqual(2);
            });
            await openSettings(page);
            await expect(
                page.locator('[data-testid="mini-desktop"]')
            ).toBeVisible();
            const small = page.locator('.mini-parking video');
            await expect
                .poll(() => heldKeys(page))
                .toEqual(['nexttrack', 'pause', 'play', 'previoustrack']);
            await expect.poll(() => overlayTitle(page)).toBe('FR - TF1 FHD');

            // Part B left with the embedded mpv (C318 c): it drew outside the
            // page, so the desktop took the keys from the system while it
            // played. Only the page's media session answers them now: the
            // desktop never holds them, even while a channel plays and once
            // the deferred startup events are in (settings answered, above),
            // and the page has no way left to ask for them.
            await test.step('the desktop never takes ⏯ ⏭ ⏮ from the system: only the page’s media session answers them', async () => {
                const asks = await page.evaluate(() =>
                    Object.keys(
                        (window as unknown as { electron: object }).electron
                    ).filter((name) => /MediaKey|EmbeddedMpv/i.test(name))
                );
                expect(asks).toEqual([]);
                const registered = await app.electronApp.evaluate(
                    ({ globalShortcut }) =>
                        [
                            'MediaPlayPause',
                            'MediaNextTrack',
                            'MediaPreviousTrack',
                        ].map((accelerator) =>
                            globalShortcut.isRegistered(accelerator)
                        )
                );
                expect(registered).toEqual([false, false, false]);
            });

            // The keys drive the mini.
            await pressKey(page, 'pause');
            await expect.poll(() => isPaused(small)).toBe(true);
            await pressKey(page, 'play');
            await expect.poll(() => isPaused(small)).toBe(false);

            // The player closed, the keys go back to the system.
            await closeDesktopMini(page);
            await expect
                .poll(() => heldKeys(page), { timeout: 15_000 })
                .toEqual([]);
            await expect.poll(() => overlayTitle(page)).toBeNull();
        } finally {
            await closeElectronApp(app);
        }
    });
});
