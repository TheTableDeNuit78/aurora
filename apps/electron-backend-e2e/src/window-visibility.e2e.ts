import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from './electron-test-fixtures';
import {
    launchUnautomatedElectronApp,
    type UnautomatedElectronApp,
} from './electron-unautomated-launch';

/**
 * A 4 s film with a silent sound track (gray picture, VP8 and Opus). Chromium
 * pauses a hidden video by itself when it has no sound track, which would
 * release the display lock without the app's own visibility gate.
 */
const FILM_WITH_SILENT_SOUND = `
GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZwEAAAAAAAhyEU2bdLpN
u4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHGTbuMU6uEElTDZ1OsggGUTbuMU6uEHFO7a1Os
gghc7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmoCrX
sYMPQkBNgIRMYXZmV0GETGF2ZkSJiECvUAAAAAAAFlSua0DIrgEAAAAAAABO14EBc8WIAAAA
AAAAAAGcgQAitZyDdW5kiIEAhoVWX1ZQOIOBASPjg4QdzWUA4JCwgUC6gSSagQJVsIRVuYEB
Ve6BAOwBAAAAAAAAAgAArgEAAAAAAABo14ECc8WIAAAAAAAAAAKcgQAitZyDdW5kiIEAhoZB
X09QVVNWqoNjLqBWu4QExLQAg4ECI+ODhAOThwDhkZ+BAbWIQOdwAAAAAABiZIEQVe6BAGOi
k09wdXNIZWFkAQE4AYC7AAAAAAASVMNnQKFzc81jwItjxYgAAAAAAAAAAWfImEWjh0VOQ09E
RVJEh4tMYXZjIGxpYnZweGfIoUWjiERVUkFUSU9ORIeTMDA6MDA6MDQuMDAwMDAwMDAwAHNz
zmPAi2PFiAAAAAAAAAACZ8iZRaOHRU5DT0RFUkSHjExhdmMgbGlib3B1c2fIoUWjiERVUkFU
SU9ORIeTMDA6MDA6MDQuMDA4MDAwMDAwAB9DtnVGG+eBAKOTggAAgBgC+Y7I4c+Uvpce+oJu
sKOmgQAAgLACAJ0BKkAAJAAARwiFhYiFhIgCAgAGjmITZ5mPLwD+aACjkoIAPYAYAissw4zY
C9cFtr0Q0qOSggB5gBgCKyzDjNgL1wW2vRDSo5KCALWAGAIrLMOM2AvXBba9ENKjkoIA8YAY
Aissw4zYC9cFtr0Q0qOSggEtgBgCKyzDjNgL1wW2vRDSo5KCAWmAGAIrLMOM2AvXBba9ENKj
koIBpYAYAissw4zYC9cFtr0Q0qOSggHhgBgCKyzDjNgL1wW2vRDSo5aBAfQA0QEAARAQABgA
GFgv9AAIjAAAo5KCAh2AGAIrLMOM2AvXBba9ENKjkoICWYAYAissw4zYC9cFtr0Q0qOSggKV
gBgCKyzDjNgL1wW2vRDSo5KCAtGAGAIrLMOM2AvXBba9ENKjkoIDDYAYAissw4zYC9cFtr0Q
0qOSggNJgBgCKyzDjNgL1wW2vRDSo5KCA4WAGAIrLMOM2AvXBba9ENKjkoIDwYAYAissw4zY
C9cFtr0Q0qOWgQPoANEBAAEQEAAYABhYL/QACIwAAKOSggP9gBgCKyzDjNgL1wW2vRDSo5KC
BDmAGAIrLMOM2AvXBba9ENKjkoIEdYAYAissw4zYC9cFtr0Q0qOSggSxgBgCKyzDjNgL1wW2
vRDSo5KCBO2AGAIrLMOM2AvXBba9ENKjkoIFKYAYAissw4zYC9cFtr0Q0qOSggVlgBgCKyzD
jNgL1wW2vRDSo5KCBaGAGAIrLMOM2AvXBba9ENKjkoIF3YAYAissw4zYC9cFtr0Q0qOWgQXc
ANEBAAEQEAAYABhYL/QACIwAAKOSggYZgBgCKyzDjNgL1wW2vRDSo5KCBlWAGAIrLMOM2AvX
Bba9ENKjkoIGkYAYAissw4zYC9cFtr0Q0qOSggbNgBgCKyzDjNgL1wW2vRDSo5KCBwmAGAIr
LMOM2AvXBba9ENKjkoIHRYAYAissw4zYC9cFtr0Q0qOSggeBgBgCKyzDjNgL1wW2vRDSo5KC
B72AGAIrLMOM2AvXBba9ENKjloEH0ADRAQABEBAAGAAYWC/0AAiMAACjkoIH+YAYAissw4zY
C9cFtr0Q0qOSggg1gBgCKyzDjNgL1wW2vRDSo5KCCHGAGAIrLMOM2AvXBba9ENKjkoIIrYAY
Aissw4zYC9cFtr0Q0qOSggjpgBgCKyzDjNgL1wW2vRDSo5KCCSWAGAIrLMOM2AvXBba9ENKj
koIJYYAYAissw4zYC9cFtr0Q0qOSggmdgBgCKyzDjNgL1wW2vRDSo5aBCcQA0QEAARAQABgA
GFgv9AAIjAAAo5KCCdmAGAIrLMOM2AvXBba9ENKjkoIKFYAYAissw4zYC9cFtr0Q0qOSggpR
gBgCKyzDjNgL1wW2vRDSo5KCCo2AGAIrLMOM2AvXBba9ENKjkoIKyYAYAissw4zYC9cFtr0Q
0qOSggsFgBgCKyzDjNgL1wW2vRDSo5KCC0GAGAIrLMOM2AvXBba9ENKjkoILfYAYAissw4zY
C9cFtr0Q0qOSggu5gBgCKyzDjNgL1wW2vRDSo5aBC7gA0QEAARAQABgAGFgv9AAIjAAAo5KC
C/WAGAIrLMOM2AvXBba9ENKjkoIMMYAYAissw4zYC9cFtr0Q0qOSggxtgBgCKyzDjNgL1wW2
vRDSo5KCDKmAGAIrLMOM2AvXBba9ENKjkoIM5YAYAissw4zYC9cFtr0Q0qOSgg0hgBgCKyzD
jNgL1wW2vRDSo5KCDV2AGAIrLMOM2AvXBba9ENKjkoINmYAYAissw4zYC9cFtr0Q0qOVgQ2s
ALEBAAEQEBRgAGFgv9AAIjAAo5KCDdWAGAIrLMOM2AvXBba9ENKjkoIOEYAYAissw4zYC9cF
tr0Q0qOSgg5NgBgCKyzDjNgL1wW2vRDSo5KCDomAGAIrLMOM2AvXBba9ENKjkoIOxYAYAiss
w4zYC9cFtr0Q0qOSgg8BgBgCKyzDjNgL1wW2vRDSo5KCDz2AGAIrLMOM2AvXBba9ENKgnqGS
gg95ABgCKyzDjNgL1wW2vRDSm4EvdaKEAM3+YBxTu2uRu4+zgQC3iveBAfGCAjvwgRg=
`;

const visibility = (app: UnautomatedElectronApp) =>
    app.evaluateInPage<string>('document.visibilityState');

const setWindowState = (
    app: UnautomatedElectronApp,
    action: 'hide' | 'show' | 'minimize' | 'restore'
) =>
    app.evaluateInMain(
        `electron.BrowserWindow.getAllWindows()[0].${action}();`
    );

/**
 * The window's own state with its page's: tells a window that was not
 * minimized from a page that did not hear of it.
 */
const minimizedState = async (app: UnautomatedElectronApp) => ({
    minimized: await app.evaluateInMain<boolean>(
        'return electron.BrowserWindow.getAllWindows()[0].isMinimized();'
    ),
    page: await visibility(app),
});

/**
 * The app creates its window with `show: false` and shows it at once on
 * Windows, elsewhere at `ready-to-show` or `did-finish-load`, whichever
 * comes first; a `hide()` sent earlier would be undone by that `show()`.
 */
async function waitUntilShown(app: UnautomatedElectronApp): Promise<void> {
    await expect
        .poll(
            () =>
                app.evaluateInMain<boolean>(
                    'return electron.BrowserWindow.getAllWindows()[0]?.isVisible() ?? false;'
                ),
            { timeout: 30_000 }
        )
        .toBe(true);
    await expect.poll(() => app.isWindowNativelyVisible()).toBe(true);
    await expect.poll(() => visibility(app)).toBe('visible');
}

/**
 * Minimizes the window until its page hears of it. A page starts « visible »
 * on trust, and Chromium tells it no « hidden » before its window has been
 * seen for real once (`WebContentsImpl::UpdateWebContentsVisibility`,
 * `did_first_set_visible_`): a minimize() sent before that first look is lost
 * for good, however long one waits (19 Dec 2026, two runs). Nothing tells the
 * first look from outside, so a lost minimize() is sent again once restored.
 */
async function minimizeUntilThePageHears(
    app: UnautomatedElectronApp
): Promise<void> {
    await expect(async () => {
        await setWindowState(app, 'minimize');
        try {
            await expect
                .poll(() => minimizedState(app), { timeout: 2_000 })
                .toEqual({ minimized: true, page: 'hidden' });
        } catch (error) {
            await setWindowState(app, 'restore');
            throw error;
        }
    }).toPass({ intervals: [1_000], timeout: 10_000 });
}

/**
 * The renderer must see a hidden or minimized window as hidden: idle timers
 * pause on `visibilitychange`, and the playback keep-awake gate releases the
 * display for a minimized window. A main window created with
 * `backgroundThrottling: false` keeps reporting `visible` in both cases.
 *
 * Launched without Playwright: its focus emulation pins every page it
 * attaches to as visible (see `electron-unautomated-launch.ts`).
 */
test.describe('Main window visibility', () => {
    test('@electron reports a hidden window as hidden and a shown one as visible, releases the playback display lock while it is hidden, and reports a minimized window as hidden until it is restored', async ({
        dataDir,
    }) => {
        test.setTimeout(120_000);
        const app = await launchUnautomatedElectronApp(dataDir);
        try {
            await waitUntilShown(app);
            // Record the display-sleep blockers the keep-awake service holds.
            await app.evaluateInMain(`
                const blocker = electron.powerSaveBlocker;
                const active = (globalThis.__e2eDisplayBlockers = new Set());
                const start = blocker.start.bind(blocker);
                const stop = blocker.stop.bind(blocker);
                blocker.start = (type) => {
                    const id = start(type);
                    if (type === 'prevent-display-sleep') active.add(id);
                    return id;
                };
                blocker.stop = (id) => {
                    active.delete(id);
                    return stop(id);
                };
            `);
            const heldBlockers = () =>
                app.evaluateInMain<number>(
                    'return globalThis.__e2eDisplayBlockers.size;'
                );
            // Whether the film still plays tells a lock released by the app
            // from one released because Chromium paused the film.
            const playback = async () => ({
                held: await heldBlockers(),
                playing: await app.evaluateInPage<boolean>(
                    "!document.getElementById('e2e-film').paused"
                ),
            });
            const film = join(dataDir, 'film.webm');
            writeFileSync(film, Buffer.from(FILM_WITH_SILENT_SOUND, 'base64'));
            await app.evaluateInPage(`(() => {
                const video = document.createElement('video');
                video.id = 'e2e-film';
                video.loop = true;
                video.src = ${JSON.stringify(pathToFileURL(film).href)};
                document.body.append(video);
                return video.play().then(() => true);
            })()`);
            await expect
                .poll(playback, { timeout: 10_000 })
                .toEqual({ held: 1, playing: true });

            await setWindowState(app, 'hide');
            await expect
                .poll(() => visibility(app), { timeout: 10_000 })
                .toBe('hidden');
            await expect.poll(() => app.isWindowNativelyVisible()).toBe(false);
            await expect
                .poll(playback, { timeout: 10_000 })
                .toEqual({ held: 0, playing: true });

            await setWindowState(app, 'show');
            await expect
                .poll(() => visibility(app), { timeout: 10_000 })
                .toBe('visible');
            await expect.poll(() => app.isWindowNativelyVisible()).toBe(true);
            await expect
                .poll(playback, { timeout: 10_000 })
                .toEqual({ held: 1, playing: true });

            await minimizeUntilThePageHears(app);

            await setWindowState(app, 'restore');
            await expect
                .poll(() => minimizedState(app), { timeout: 10_000 })
                .toEqual({ minimized: false, page: 'visible' });
        } finally {
            await app.close();
        }
    });
});
