import {
    channelItemByTitle,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    openSources,
    openSourceEditor,
    updateSourceDialog,
    saveSettings,
    saveSourceDialog,
    test,
} from './electron-test-fixtures';
import { noonTimezone } from './epg-guide.helpers';
import { closeDesktopMini } from './playable-stream-fixture';
import { enterAccount } from './support/open-active-account';
import {
    addLiveFormatPortal,
    configureLiveFormat,
    expectLiveFormatPlaying,
    liveChannels,
    MPEG2_ACCOUNT,
    observeLiveFormatMedia,
    startDolbyPortal,
} from './xtream-live-format.fixture';

// One app for both choices of Settings → Playback, the hand-picked TS first:
// after Auto, a channel already played from its TS could play it again
// whatever the setting says.
test('@electron @xtream live format, chosen TS then Auto: TS alone, then a failing segment to playable TS; a Dolby channel is heard, its archive too; an MPEG-2 one is seen', async ({
    dataDir,
}) => {
    test.setTimeout(300_000);
    const dolby = await startDolbyPortal();
    const app = await launchElectronApp(dataDir, {
        args: ['--autoplay-policy=no-user-gesture-required'],
        // Its past programme is there to be clicked, whatever the hour.
        env: { TZ: noonTimezone() },
    });
    try {
        const page = app.mainWindow;
        const media = observeLiveFormatMedia(page);

        // The manual TS workaround: no .m3u8 asked at all, the TS once.
        await configureLiveFormat(page, 'html5', 'ts');
        await addLiveFormatPortal(page);
        await liveChannels(page).first().click();
        await expectLiveFormatPlaying(page, 'html5');
        expect(media.some((r) => r.file.endsWith('.m3u8'))).toBe(false);
        expect(media.filter((r) => r.file === '10000.ts')).toHaveLength(1);

        // Back to Auto, saved. The channel goes with its page: a mini still
        // playing it would answer for the next one.
        await openSettings(page);
        await closeDesktopMini(page);
        await openSettingsSection(page, 'playback');
        await page.getByTestId('select-stream-format').click();
        await page.getByRole('option', { name: 'auto', exact: true }).click();
        await saveSettings(page);
        await openSources(page);
        const dialog = await openSourceEditor(page, 'Synthetic live');
        await updateSourceDialog(dialog, {
            userAgent: 'IPTVnator-1513-fixture',
        });
        await saveSourceDialog(page, dialog);
        media.length = 0;
        // S2-6: no row under the account's poster — it is chosen by its
        // card on « Comptes », then the bar's Live TV opens it.
        await enterAccount(page, { title: 'Synthetic live', tab: 'live' });
        await page.locator('.context-panel .category-item').first().click();
        const [tsResponse] = await Promise.all([
            page.waitForResponse(
                (response) => response.url().endsWith('/10000.ts'),
                { timeout: 60_000 }
            ),
            liveChannels(page).first().click(),
            expectLiveFormatPlaying(page, 'html5'),
        ]);
        expect(await tsResponse.headerValue('x-fixture-user-agent')).toBe(
            'IPTVnator-1513-fixture'
        );

        expect(media).toContainEqual({ file: '10000.m3u8', status: 200 });
        expect(media).toContainEqual({
            file: 'denied-segment.ts',
            status: 403,
        });
        expect(media.filter((r) => r.file === '10000.ts')).toEqual([
            { file: '10000.ts', status: 200 },
        ]);

        // DEFAUT-CHAINE-SON-AC3-F7: this channel played without its sound.
        // The app's ffmpeg reads it, the account's one place never taken
        // twice.
        await openSettings(page);
        await closeDesktopMini(page);
        await addLiveFormatPortal(page, {
            title: 'Dolby live',
            serverUrl: dolby.origin,
        });
        await liveChannels(page).first().click();
        const video = await expectLiveFormatPlaying(page, 'html5');
        const soundBytes = () =>
            video.evaluate(
                (
                    v: HTMLVideoElement & {
                        webkitAudioDecodedByteCount?: number;
                    }
                ) => v.webkitAudioDecodedByteCount ?? 0
            );
        await expect.poll(soundBytes, { timeout: 30_000 }).toBeGreaterThan(0);
        expect(dolby.pieces()).toBe(0);
        expect(dolby.together()).toEqual([]);

        // DEFAUT-CHAINE-SON-AC3-PAR-LA-LISTE-F7: the next one has a list that
        // plays, without its sound too. Its first piece says so, once the
        // channel before is gone: its TS is read instead, never with it.
        await liveChannels(page).nth(1).click();
        await expect.poll(dolby.pieces, { timeout: 30_000 }).toBeGreaterThan(0);
        await expect.poll(soundBytes, { timeout: 30_000 }).toBeGreaterThan(0);
        expect(dolby.together()).toEqual([]);

        // LATM: its TS again, which plays it without the relay.
        const pieces = dolby.pieces();
        await liveChannels(page).nth(2).click();
        await expect
            .poll(dolby.pieces, { timeout: 30_000 })
            .toBeGreaterThan(pieces);
        await expect.poll(soundBytes, { timeout: 30_000 }).toBeGreaterThan(0);
        expect(dolby.together()).toEqual([]);

        // DEFAUT-CHAINE-ENTRELACEE-MUETTE-F6: a channel in MPEG-2 stayed black
        // for ever, without a word, its sound alone. Its first bytes say it:
        // its TS's own, its list refused, then those of a list. The app's
        // ffmpeg converts it, once the connection that told so is over.
        await openSettings(page);
        await closeDesktopMini(page);
        await addLiveFormatPortal(page, {
            title: 'MPEG-2 live',
            serverUrl: dolby.origin,
            account: MPEG2_ACCOUNT,
        });
        const pictures = () =>
            video.evaluate(
                (v: HTMLVideoElement) =>
                    v.getVideoPlaybackQuality().totalVideoFrames
            );
        for (const at of [0, 1]) {
            const before = dolby.pieces();
            await liveChannels(page).nth(at).click();
            if (at)
                await expect
                    .poll(dolby.pieces, { timeout: 30_000 })
                    .toBeGreaterThan(before);
            await expect
                .poll(pictures, { timeout: 30_000 })
                .toBeGreaterThan(25);
            await expect
                .poll(soundBytes, { timeout: 30_000 })
                .toBeGreaterThan(0);
            expect(dolby.together()).toEqual([]);
        }

        // DEFAUT-REPLAY-SON-AC3-F7: a programme watched again played its
        // picture alone. The films' relay reads it, once the connection that
        // told so is over.
        await openSettings(page);
        await closeDesktopMini(page);
        await addLiveFormatPortal(page, {
            title: 'Dolby archive',
            serverUrl: dolby.origin,
            account: 'epg',
        });
        await channelItemByTitle(page, 'Timezone News').first().click();
        await expectLiveFormatPlaying(page, 'html5');
        await page
            .locator('app-epg-timeline .epg-timeline__block')
            .filter({ hasText: 'Earlier Bulletin' })
            .first()
            .click();
        await expect
            .poll(dolby.programmes, { timeout: 30_000 })
            .toBeGreaterThan(0);
        await expectLiveFormatPlaying(page, 'html5');
        await expect.poll(soundBytes, { timeout: 30_000 }).toBeGreaterThan(0);
        expect(dolby.together()).toEqual([]);
    } finally {
        await closeElectronApp(app);
        dolby.close();
    }
});
