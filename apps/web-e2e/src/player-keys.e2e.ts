import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { createPwaMockIdentity } from './pwa-mock-state';
import {
    interceptXtreamRequests,
    playFirstSeriesEpisode,
    rewriteSeriesEpisodesToMp4,
    routeEpisodeClip,
    selectWebPlayer,
} from './xtream-series-playback.fixture';

/**
 * « Tes touches » — mock-up notes/maquettes-validees/raccourcis.html, cadre 1
 * (idea 6, validated by Hugo on 17 Nov 2026 at 13:22): from the keyboard
 * help, each player shortcut takes another key, kept with the settings and
 * read by the player.
 *
 * Tag: @xtream
 */

// Each test plays on its own account (`createPwaMockIdentity`), never on the
// shared user1: resetting user1 here regenerated it under parallel tests
// that had already read it (26 Nov 2026).
test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await interceptXtreamRequests(page);
});

/** `?` opens the help from any control but a text field: the bar's "More". */
async function openHelp(page: Page) {
    await page.locator('[data-test-id="rail-more"]').focus();
    await page.keyboard.press('?');
    const help = page.locator('app-workspace-keyboard-shortcuts-dialog');
    await expect(help).toBeVisible();
    return help;
}

/** The labels of the help's « Mute audio » row. */
function helpMuteKeys(page: Page) {
    return page
        .locator(
            'app-workspace-keyboard-shortcuts-dialog .shortcuts-dialog__row'
        )
        .filter({ hasText: 'Mute audio' })
        .locator('kbd');
}

test.describe('@xtream « Tes touches »', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'media assertions target Chromium'
    );

    test('a key chosen for « Couper le son » mutes the player instead of M, and stays after a reload', async ({
        page,
        request,
    }, testInfo) => {
        test.setTimeout(120_000);
        await routeEpisodeClip(page);
        await rewriteSeriesEpisodesToMp4(page);
        await selectWebPlayer(page, 'HTML5 video player');

        const help = await openHelp(page);
        await help.locator('[data-test-id="choose-player-keys"]').click();
        const sheet = page.locator('[data-test-id="player-keys-sheet"]');
        await expect(sheet).toBeVisible();
        await expect(page.locator('.player-keys-sheet-backdrop')).toHaveCSS(
            'background-color',
            'rgba(14, 14, 18, 0.82)'
        );
        // The mock-up's pills (14 px, 600) and « Changer » (12.5 px): the
        // sheet's button reset must not win over them.
        const finish = sheet.locator(
            '[data-test-id="player-keys-sheet-finish"]'
        );
        await expect(finish).toHaveCSS('font-size', '14px');
        await expect(finish).toHaveCSS('font-weight', '600');
        await expect(
            sheet.locator(
                '[data-test-id="player-keys-sheet-change-mute-audio"]'
            )
        ).toHaveCSS('font-size', '12.5px');
        const muteRow = sheet.locator(
            '[data-test-id="player-keys-sheet-row-mute-audio"]'
        );
        await expect(muteRow.locator('kbd')).toHaveText(['M']);

        await sheet
            .locator('[data-test-id="player-keys-sheet-change-mute-audio"]')
            .click();
        await expect(
            sheet.locator('[data-test-id="player-keys-sheet-wait"]')
        ).toHaveText('Press a key');
        await page.keyboard.press('n');
        await expect(muteRow.locator('kbd')).toHaveText(['N']);
        await expect(
            muteRow.locator('[data-test-id="player-keys-sheet-changed"]')
        ).toHaveText('changed');
        await expect(
            sheet.locator('[data-test-id="player-keys-sheet-summary"]')
        ).toHaveText('Player · 5 shortcuts · 1 changed');

        await finish.click();
        await expect(sheet).toBeHidden();
        // The help under it already shows the new key.
        await expect(helpMuteKeys(page)).toHaveText(['N']);
        await page.keyboard.press('Escape');
        await expect(help).toBeHidden();

        const { playerView, video } = await playFirstSeriesEpisode(
            page,
            request,
            createPwaMockIdentity(testInfo.parallelIndex)
        );
        await expect(playerView.locator('app-html-video-player')).toBeVisible({
            timeout: 15_000,
        });
        await expect
            .poll(() =>
                video.evaluate((el) => (el as HTMLVideoElement).readyState)
            )
            .toBeGreaterThanOrEqual(1);
        const muted = () =>
            video.evaluate((el) => (el as HTMLVideoElement).muted);
        expect(await muted()).toBe(false);

        await page.evaluate(() =>
            (document.activeElement as HTMLElement | null)?.blur()
        );
        await page.keyboard.press('m');
        // M is free now: give the player time to (not) react.
        await page.waitForTimeout(500);
        expect(await muted()).toBe(false);
        await page.keyboard.press('n');
        await expect.poll(muted).toBe(true);
        await page.keyboard.press('n');
        await expect.poll(muted).toBe(false);

        await page.reload();
        await openHelp(page);
        await expect(helpMuteKeys(page)).toHaveText(['N']);
    });
});

// 3R-AIDE-TOUCHES-FR (seen by the 5, 8 Dec 2026): in a French app the help
// wrote « Enter » and read its keys aloud in English, while « Tes touches »
// said « Entrée ».
test.describe('@xtream the « ? » help in French', () => {
    test('writes and reads its keys in French', async ({ page }) => {
        await page.evaluate(
            (key) => localStorage.setItem(key, 'fr'),
            'iptvnator:preferred-language'
        );
        await page.goto('/workspace/settings/playback');
        await expect(page.locator('html')).toHaveAttribute('lang', /^fr/);
        // A cold start shows « Preparing your library » first.
        await expect(page.locator('[data-test-id="rail-more"]')).toBeVisible({
            timeout: 20_000,
        });
        const help = await openHelp(page);
        const written = async () =>
            (await help.locator('kbd').allTextContents()).map((text) =>
                text.trim()
            );
        await expect
            .poll(written)
            .toEqual(expect.arrayContaining(['Entrée', 'Espace', 'Échap']));
        const chords = await help
            .locator('.shortcuts-dialog__chord')
            .evaluateAll((elements) =>
                elements.map((element) => element.getAttribute('aria-label'))
            );
        expect(chords).toEqual(
            expect.arrayContaining([
                'Alt + Flèche gauche',
                'Flèche bas',
                'Retour arrière',
                'Échap',
            ])
        );
        const keys = await written();
        for (const english of ['Enter', 'Space', 'Esc']) {
            expect(keys).not.toContain(english);
        }
        for (const english of ['Escape', 'Backspace', 'Alt + Left arrow']) {
            expect(chords).not.toContain(english);
        }
    });
});
