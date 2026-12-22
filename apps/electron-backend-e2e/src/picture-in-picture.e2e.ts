import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    channelItemByTitle,
    closeElectronApp,
    expect,
    goToDashboard,
    importM3uPlaylistFromNativeDialog,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    saveSettings,
    setSwitch,
    test,
} from './electron-test-fixtures';
import {
    createLocalMediaServer,
    type LocalMediaServer,
} from './local-media-server';

const media = readFileSync(
    join(__dirname, '../../web-e2e/src/fixtures/playback/episode.webm')
);
// Served by real local servers, not by `page.route` alone: the clip has no
// sound track, so the PC's player hands it to the sound relay, whose PC side
// asks the film's server whether it answers when its stream stops — the PC
// never sees a host only the page's routes answer, and the player would
// rightly say the provider is not answering (3R-E2E-HOTE-FICTIF-RELAIS-F4).
const playlist = (one: string, two: string) =>
    [
        '#EXTM3U',
        '#EXTINF:-1 tvg-id="pip-one" group-title="News",Channel 1',
        one,
        '#EXTINF:-1 tvg-id="pip-two" group-title="News",Positive News TV',
        two,
    ].join('\n');

const serve = (resourcePath: string) =>
    createLocalMediaServer({
        body: media,
        resourcePath,
        contentType: 'video/webm',
    });

for (const player of ['html5']) {
    for (const sharedControls of [false, true]) {
        test(`@playback @electron closes ${player} PiP on channel change (shared controls: ${sharedControls})`, async ({
            dataDir,
        }) => {
            const servers: LocalMediaServer[] = [
                await serve('/one.webm'),
                await serve('/two.webm'),
            ];
            const [one, two] = servers;
            const app = await launchElectronApp(dataDir);
            const page = app.mainWindow;
            try {
                await openSettings(page);
                await openSettingsSection(page, 'playback');
                const sharedControlsSwitch = page
                    .getByTestId('web-player-shared-controls-setting')
                    .getByRole('switch');
                await setSwitch(sharedControlsSwitch, sharedControls);
                // A fresh profile defaults to HTML5 (C316 b) with shared
                // controls. For changed settings, await the save control through
                // the helper; an immediate isVisible() can miss Angular rendering it.
                if (player !== 'html5' || !sharedControls) {
                    await saveSettings(page);
                }
                const playlistPath = join(dataDir, 'pip.m3u');
                writeFileSync(playlistPath, playlist(one.url, two.url));
                await goToDashboard(page);
                await importM3uPlaylistFromNativeDialog(app, playlistPath);
                await page.waitForURL(/\/workspace\/playlists\/.+/);
                // Import can auto-select the first channel. Select a distinct
                // source and wait for its actual media to load before owning PiP;
                // merely finding a video can capture the retiring initial host.
                await channelItemByTitle(page, 'Positive News TV')
                    .first()
                    .click();
                const video = page.locator('app-web-player-view video');
                await expect(video).toHaveCount(1);
                await expect
                    .poll(() =>
                        video.evaluate((element: HTMLVideoElement) => ({
                            source: element.currentSrc,
                            loaded:
                                element.readyState >=
                                HTMLMediaElement.HAVE_CURRENT_DATA,
                        }))
                    )
                    .toEqual({
                        source: two.url,
                        loaded: true,
                    });
                // Emulate only the OS PiP API, unavailable on headless CI.
                const oldVideo = await video.elementHandle();
                if (!oldVideo)
                    throw new Error(
                        'The selected channel has no video element'
                    );
                await oldVideo.evaluate((element: HTMLVideoElement) => {
                    let owner: Element | null = element;
                    Object.defineProperty(document, 'pictureInPictureElement', {
                        configurable: true,
                        get: () => owner,
                        set: (value: Element | null) => {
                            owner = value;
                        },
                    });
                    Object.defineProperty(document, 'exitPictureInPicture', {
                        configurable: true,
                        value: async () => {
                            const previous = owner;
                            owner = null;
                            previous?.dispatchEvent(
                                new Event('leavepictureinpicture')
                            );
                        },
                    });
                    element.dispatchEvent(new Event('enterpictureinpicture'));
                });
                await expect
                    .poll(() =>
                        page.evaluate(() => !!document.pictureInPictureElement)
                    )
                    .toBe(true);

                await channelItemByTitle(page, 'Channel 1').first().click();

                await expect
                    .poll(() =>
                        oldVideo.evaluate((element) => element.isConnected)
                    )
                    .toBe(false);
                await expect(video).toHaveCount(1);
                await expect
                    .poll(() =>
                        page.evaluate(
                            () => document.pictureInPictureElement === null
                        )
                    )
                    .toBe(true);
                // Native/vendor controls can finish a pending entry after the
                // host is gone. The retired element must close that entry too.
                if (!sharedControls) {
                    await oldVideo.evaluate((element) => {
                        Reflect.set(
                            document,
                            'pictureInPictureElement',
                            element
                        );
                        element.dispatchEvent(
                            new Event('enterpictureinpicture')
                        );
                    });
                    await expect
                        .poll(() =>
                            page.evaluate(
                                () => document.pictureInPictureElement === null
                            )
                        )
                        .toBe(true);
                }
                await oldVideo.dispose();
            } finally {
                await closeElectronApp(app);
                await Promise.all(servers.map((server) => server.close()));
            }
        });
    }
}
