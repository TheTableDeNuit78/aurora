import type { Page, Route } from '@playwright/test';
import {
    channelItemByTitle,
    closeElectronApp,
    expect,
    importM3uPlaylistFromNativeDialog,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    saveSettings,
    test,
    waitForM3uCatalog,
    writeTemporaryM3uFile,
} from './electron-test-fixtures';
import {
    routePlayableStreams,
    startAndConfirmPlayback,
} from './playable-stream-fixture';

// ---------------------------------------------------------------------------
// Idea 36 (CHOISIES.md:169-172; Hugo, 22 Nov 2026 at 14:56, C105, then 15:09
// « commencer a code »): « Langues préférées — la piste audio et les
// sous-titres dans la langue choisie dans les Réglages sont pris d'office ».
// The old app matched the beginning of the track's language; here, behind
// the shared controls of every engine, a title that remembers no choice of
// its own (idea 35) starts with the track in the language of the settings.
// ---------------------------------------------------------------------------

const FIXTURE = 'https://playable-stream-fixture.test';
const CHANNEL = 'Canal Sous-titré';

/** A channel whose HLS stream offers English and French subtitles. */
const MASTER_PLAYLIST = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    `#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",LANGUAGE="en",DEFAULT=NO,AUTOSELECT=YES,URI="${FIXTURE}/subs-en.m3u8"`,
    // A plain label: the track is found by its language tag alone.
    `#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Piste 2",LANGUAGE="fre",DEFAULT=NO,AUTOSELECT=YES,URI="${FIXTURE}/subs-fr.m3u8"`,
    '#EXT-X-STREAM-INF:BANDWIDTH=800000,SUBTITLES="subs"',
    // `routePlayableStreams` answers it with the one-segment H.264 clip.
    `${FIXTURE}/media.m3u8`,
    '',
].join('\n');

const subtitlePlaylist = (language: string) =>
    [
        '#EXTM3U',
        '#EXT-X-VERSION:3',
        '#EXT-X-TARGETDURATION:6',
        '#EXT-X-PLAYLIST-TYPE:VOD',
        '#EXTINF:6,',
        `${FIXTURE}/subs-${language}.vtt`,
        '#EXT-X-ENDLIST',
        '',
    ].join('\n');

const subtitleCues = (text: string) =>
    [
        'WEBVTT',
        'X-TIMESTAMP-MAP=MPEGTS:0,LOCAL:00:00:00.000',
        '',
        '00:00:00.000 --> 00:00:06.000',
        text,
        '',
    ].join('\n');

/** Registered after `routePlayableStreams`, so it answers first. */
async function routeSubtitledChannel(page: Page): Promise<void> {
    await page.route(
        (url) => url.origin === FIXTURE && url.pathname.startsWith('/subs-'),
        async (route: Route) => {
            const { pathname } = new URL(route.request().url());
            const name = /^\/subs-(\w+)\.(m3u8|vtt)$/.exec(pathname);
            if (!name) {
                await route.fulfill({ status: 404 });
                return;
            }
            const [, language, extension] = name;
            if (extension === 'vtt') {
                await route.fulfill({
                    contentType: 'text/vtt',
                    body: subtitleCues(language === 'fr' ? 'Bonjour' : 'Hello'),
                });
                return;
            }
            await route.fulfill({
                contentType: 'application/vnd.apple.mpegurl',
                body:
                    language === 'master'
                        ? MASTER_PLAYLIST
                        : subtitlePlaylist(language),
            });
        }
    );
}

/** The subtitle buttons of the controls' settings, the panel opened. */
async function subtitleButtons(page: Page) {
    await page.locator('app-web-player-view').hover();
    const settings = page.getByTestId('player-controls-settings-panel');
    if (!(await settings.isVisible())) {
        await page.getByTestId('player-controls-settings-button').click();
    }
    const subtitles = page.getByTestId('player-settings-subtitles');
    await expect(subtitles).toBeVisible({ timeout: 10_000 });
    return subtitles.getByRole('radio');
}

/** Settings › Playback › Track languages (the fenêtre 5's 784192e27). */
async function preferFrenchSubtitles(page: Page): Promise<void> {
    await openSettings(page);
    await openSettingsSection(page, 'playback');
    await page.getByTestId('select-preferred-subtitle-language').click();
    await page.locator('mat-option[data-test-id="track-language-fr"]').click();
    await saveSettings(page);
    // Escape on a settings page is Back to their summary, then out.
    await page.keyboard.press('Escape');
    await page.waitForURL(/\/workspace\/settings\/overview$/);
    await page.keyboard.press('Escape');
    await page.waitForURL((url) => !url.href.includes('/workspace/settings'));
}

test.describe('Aurora: the preferred languages of the settings (idea 36)', () => {
    test('a channel starts with the subtitles in the preferred language', async ({
        dataDir,
    }) => {
        test.setTimeout(240_000);
        const filePath = writeTemporaryM3uFile(dataDir, 'langues.m3u', [
            {
                groupTitle: 'Langues',
                name: CHANNEL,
                url: `${FIXTURE}/subs-master.m3u8`,
            },
        ]);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        await routePlayableStreams(page);
        await routeSubtitledChannel(page);
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await importM3uPlaylistFromNativeDialog(app, filePath);
            await waitForM3uCatalog(page);
            await preferFrenchSubtitles(page);
            await startAndConfirmPlayback(page, () =>
                channelItemByTitle(page, CHANNEL).first().click()
            );

            // Captions are off by default; the French track shows anyway,
            // found by its language (« fre ») under its plain label. The
            // menu names that placeholder « Piste 2 » by its language, in
            // the interface's words — English here (3R-ST-FILM-NOM-PISTE).
            const buttons = await subtitleButtons(page);
            await expect(
                buttons.filter({ hasText: /^\s*French\s*$/ })
            ).toHaveAttribute('aria-checked', 'true', { timeout: 15_000 });
            await expect(buttons.filter({ hasText: 'Piste 2' })).toHaveCount(0);
            await expect(
                buttons.filter({ hasText: 'English' })
            ).toHaveAttribute('aria-checked', 'false');

            // One sound is one line (3R-SON-NOM-HLS): the stream declares no
            // alternate audio, so the player's own track (Video.js named it
            // « default ») and the element's « SoundHandler » are the same
            // sound — no audio menu, in HTML5 too (the default, C316 b).
            await expect(page.getByTestId('player-settings-audio')).toHaveCount(
                0
            );

            // The settings chose it, not the viewer: nothing is written in
            // the title's own memory (idea 35).
            const memory = await page.evaluate(() =>
                localStorage.getItem('aurora:player:title-memory')
            );
            expect(memory).toBeNull();
        } finally {
            await closeElectronApp(app);
        }
    });
});
