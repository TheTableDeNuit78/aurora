import type { Locator, Page } from '@playwright/test';
import { writeFileSync } from 'fs';
import { join } from 'path';
import { pathToFileURL } from 'url';
import {
    addXtreamPortal,
    channelItemByTitle,
    closeElectronApp,
    expect,
    expectPathname,
    goToDashboard,
    importM3uPlaylistFromNativeDialog,
    launchElectronApp,
    openOldAddress,
    openSettings,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    workspaceRoot,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// C125 (Hugo, 24 Nov 2026 at 18:32: « l'option enregistrement, en vrai, je
// m'en fous. Donc si on peut totalement la supprimer »): recordings left the
// app. Only the desktop app ever had them (the web had no recordings bridge),
// so this walks every door they had, in the real Electron app, and finds each
// one shut: the bar and its « ⋯ » panel, the old addresses, the command
// palette, the settings search, the TV guide and a programme's sheet, and the
// player's controls on a channel that plays. The MPV engines' controls are
// checked where MPV runs (player-theme.e2e.ts).
// ---------------------------------------------------------------------------

/** Any word a recording door used, in English or French: a button, link or
 * menu entry named so is a door. */
const RECORDING_WORDS =
    /record|enregistr|\bREC\b|schedul|programmer l'enregistrement/i;
/** The same words in a page's text, where « Record: » is the downloads'
 * best throughput (DOWNLOADS.THROUGHPUT.RECORD), not a recording. */
const RECORDING_TEXT = /recording|enregistr|\bREC\b|schedul/i;

async function expectNoRecordingDoor(
    scope: Locator,
    where: string
): Promise<void> {
    await expect(
        scope.getByRole('button', { name: RECORDING_WORDS }),
        `${where}: a recording button`
    ).toHaveCount(0);
    await expect(
        scope.getByRole('link', { name: RECORDING_WORDS }),
        `${where}: a recording link`
    ).toHaveCount(0);
    await expect(
        scope.getByRole('menuitem', { name: RECORDING_WORDS }),
        `${where}: a recording menu entry`
    ).toHaveCount(0);
}

async function openCommandPalette(page: Page): Promise<Locator> {
    await page.locator('body').focus();
    await page.keyboard.press(
        `${process.platform === 'darwin' ? 'Meta' : 'Control'}+K`
    );
    const palette = page.locator('app-workspace-command-palette');
    await expect(palette).toBeVisible();
    return palette;
}

test.describe('Aurora records nothing: no door to recordings is left (C125)', () => {
    test('@electron the bar, « ⋯ », old addresses, the palette, the settings search and the TV guide offer no recording', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 1000 });
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);

            // The bar: no « Enregistrements » tab, and nothing in « ⋯ ».
            await expect(page.getByTestId('bar-tab-recordings')).toHaveCount(0);
            await expectNoRecordingDoor(
                page.locator('app-workspace-shell-header'),
                'the bar'
            );
            await page.locator('[data-test-id="rail-more"]').click();
            const more = page.locator('[data-test-id="rail-more-panel"]');
            await expect(more).toBeVisible();
            await expect(more).not.toContainText(RECORDING_TEXT);
            await page.keyboard.press('Escape');
            await expect(more).toBeHidden();

            // The old addresses lead to Downloads, which shows no recording.
            for (const old of [
                '/workspace/downloads/recording/42',
                '/workspace/downloads?filter=recording',
            ]) {
                await openOldAddress(page, old);
                await expectPathname(page, /\/workspace\/downloads$/);
                const downloads = page.locator('app-downloads');
                await expect(downloads, old).toBeVisible();
                await expect(downloads, old).not.toContainText(RECORDING_TEXT);
                await expect(
                    downloads.locator('[class*="recording"]'),
                    old
                ).toHaveCount(0);
                await expectNoRecordingDoor(downloads, old);
            }

            // The command palette finds nothing to record with.
            const palette = await openCommandPalette(page);
            const field = palette.locator('.palette-search input');
            for (const word of ['record', 'recording', 'enregistr', 'REC']) {
                await field.fill(word);
                await expect(
                    palette.locator('.palette-command', {
                        hasText: RECORDING_WORDS,
                    }),
                    word
                ).toHaveCount(0);
            }
            await page.keyboard.press('Escape');
            await expect(palette).toBeHidden();

            // The settings search: no recording folder, no recording row.
            await openSettings(page);
            const search = page.locator(
                '[data-test-id="settings-page-search"]'
            );
            for (const word of ['recording', 'record', 'enregistrement']) {
                await search.fill(word);
                await expect(page).toHaveURL(/\/workspace\/settings\//);
                await expect(
                    page.locator(
                        '[data-test-id="settings-search-result-recording-folder"]'
                    ),
                    word
                ).toHaveCount(0);
                await expect(
                    page.locator('[data-test-id^="settings-search-result-"]', {
                        hasText: RECORDING_WORDS,
                    }),
                    word
                ).toHaveCount(0);
            }
            await search.fill('');

            // The TV guide and a programme still to come: nothing to record or
            // schedule, closing is its sheet's only button.
            await page.getByTestId('bar-tab-live').click();
            const tile = page
                .locator('app-grid-list.live-all-items-grid mat-card')
                .first();
            await expect(tile).toBeVisible({ timeout: 30_000 });
            await tile.click();
            await expectNoRecordingDoor(page.locator('body'), 'live channel');
            const shortcut = page.getByTestId('xtream-epg-guide');
            await expect(shortcut).toBeEnabled({ timeout: 30_000 });
            await shortcut.click();
            const guide = page.locator('app-epg-guide');
            const future = guide.locator('.epg-guide-row__block.is-future');
            await expect(future.first()).toBeAttached({ timeout: 30_000 });
            const laterTitle =
                (await future.first().getAttribute('aria-label')) ?? '';
            expect(laterTitle).not.toBe('');
            // Each Xtream row loads its own programmes (one request per
            // channel), in any order: once a row above arrives, `.first()`
            // names another block than the one read. The click goes to the
            // block whose title was read.
            const later = future
                .and(
                    guide.getByRole('button', { name: laterTitle, exact: true })
                )
                .first();
            await later.scrollIntoViewIfNeeded();
            await later.click();
            const sheet = page.locator('app-epg-guide-now-playing');
            await expect(sheet.locator('.now-playing__title')).toHaveText(
                laterTitle
            );
            await expect(
                sheet.locator('.now-playing__actions button')
            ).toHaveText([/^\s*Close details\s*Esc$/]);
            await expectNoRecordingDoor(page.locator('body'), 'the TV guide');
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@electron @playback a channel that plays shows no record button, no REC line', async ({
        dataDir,
    }) => {
        test.setTimeout(120_000);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await goToDashboard(page);
            // The channel's name holds none of the words looked for below.
            const playlist = join(dataDir, 'plain-channel.m3u');
            const url = pathToFileURL(
                join(
                    workspaceRoot,
                    'apps/web-e2e/src/fixtures/playback/episode.webm'
                )
            ).href;
            writeFileSync(
                playlist,
                `#EXTM3U\n#EXTINF:-1,Plain channel\n${url}\n`
            );
            await importM3uPlaylistFromNativeDialog(app, playlist);
            await channelItemByTitle(page, 'Plain channel').first().click();
            const controls = page.locator('app-player-controls');
            // The controls are there and the channel plays...
            await expect(
                controls.getByRole('button', { name: 'Pause', exact: true })
            ).toBeEnabled({ timeout: 20_000 });
            await page.locator('app-web-player-view').hover();
            // ...and none of them records.
            await expectNoRecordingDoor(controls, 'the player controls');
            await expect(controls.locator('[class*="record"]')).toHaveCount(0);
            await expect(controls).not.toContainText(RECORDING_TEXT);
            await expectNoRecordingDoor(
                page.locator('body'),
                'the player page'
            );
        } finally {
            await closeElectronApp(app);
        }
    });
});
