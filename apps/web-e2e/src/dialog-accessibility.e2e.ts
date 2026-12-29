import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
    playFirstSeriesEpisode,
    rewriteSeriesEpisodesToMp4,
    routeEpisodeClip,
    selectWebPlayer,
} from './xtream-series-playback.fixture';
import { configureMockProviderBackend } from './provider-target-route';
import { playXtreamLiveChannel } from './xtream-live-channel.helpers';
import { openActiveAccountPage } from './workspace-bar.helpers';

test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ page }) => {
    await page.route('https://**', (route) => route.abort());
    await configureMockProviderBackend(page);
    await interceptXtreamRequests(page);
    await page.goto('/');
});

// C531 (Hugo, 16 Dec 2026 at 16:38: « infos du compte oui tout est dans
// compte »): IPTVnator's account dialog is gone — the Comptes page shows the
// open account, in a small window as in a large one. By its tab, since the
// palette's « Account info » left the app (3R-PALETTE-CTRL-K-SUPPRIMER-F1).
test('« Comptes » shows the open account on its page, not in a dialog, in small PWA windows', async ({
    page,
}, testInfo) => {
    test.setTimeout(120_000);
    await addXtreamPortal(page);
    for (const viewport of [
        { width: 1024, height: 520 },
        { width: 390, height: 844 },
    ]) {
        await page.setViewportSize(viewport);
        // The account just added may still import under its loading
        // screen: the bar's helper clicks again until the page opens.
        await openActiveAccountPage(page);
        await expect(page).toHaveURL(/\/workspace\/sources$/);
        // The web config has no `testIdAttribute`: the attribute, spelt out.
        const name = page.locator(
            '[data-test-id="account-poster"] .poster__name'
        );
        await expect(name).toHaveText('Mock Xtream Portal');
        await expect(name).toBeInViewport();
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await page.screenshot({
            path: testInfo.outputPath(
                `account-page-${viewport.width}x${viewport.height}.png`
            ),
        });
        // Back goes to the films.
        await page.goBack();
        await expect(page).toHaveURL(/xtreams.*vod/);
    }
});

test('a long programme remains keyboard-scrollable with reachable actions on a phone', async ({
    page,
}, testInfo) => {
    test.setTimeout(120_000);
    const description =
        'A long description of the fictional evening programme. '.repeat(45);
    // Enrich only the synthetic provider guide; no product state hooks.
    await page.route('**/localhost:3000/xtream**', async (route) => {
        const original = new URL(route.request().url());
        const action = original.searchParams.get('action');
        if (
            ![
                'get_short_epg',
                'get_simple_data_table',
                'get_simple_date_table',
            ].includes(action ?? '')
        ) {
            await route.fallback();
            return;
        }
        const url = new URL(`${MOCK_SERVER}/player_api.php`);
        original.searchParams.forEach((value, key) => {
            if (key !== 'targetId') url.searchParams.set(key, value);
        });
        url.searchParams.set('username', 'epg');
        url.searchParams.set('password', 'epg');
        const response = await route.fetch({ url: url.toString() });
        const body = await response.json();
        for (const item of body.epg_listings ?? [])
            item.description = Buffer.from(description).toString('base64');
        await route.fulfill({ response, json: { payload: body, action } });
    });
    await addXtreamPortal(page, { username: 'epg', password: 'epg' });
    await page.getByRole('link', { name: 'Live TV', exact: true }).click();
    await page
        .locator('.context-panel .category-item')
        .filter({ hasText: 'EPG Focus' })
        .click();
    // C63 A: the category shows tiles until a channel plays; the list comes
    // with it, its row with the provider's short guide.
    const channel = await playXtreamLiveChannel(page, 'Timezone News');
    await expect(channel.locator('.epg-title')).toHaveText('Global Headlines', {
        timeout: 20_000,
    });
    const timeline = page.locator('app-live-stream-layout app-epg-timeline');
    const block = timeline.locator('.epg-timeline__block.is-now').first();
    await expect(block).toBeVisible();
    await timeline.locator('.epg-timeline__zoom').click();
    await block.locator('.epg-timeline__info').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.locator('.epg-dialog__desc')).toHaveText(
        description.trim()
    );
    await page.setViewportSize({ width: 390, height: 844 });
    const body = dialog.getByRole('region', { name: 'Global Headlines' });
    await expect(body).toBeFocused();
    const start = await body.evaluate((element) => element.scrollTop);
    await page.keyboard.press('PageDown');
    await expect
        .poll(() => body.evaluate((element) => element.scrollTop))
        .toBeGreaterThan(start);
    await page.keyboard.press('End');
    await expect(dialog.locator('.epg-dialog__close')).toBeInViewport({
        ratio: 1,
    });
    await expect(dialog.locator('.epg-dialog__btn--primary')).toBeInViewport({
        ratio: 1,
    });
    await page.screenshot({
        path: testInfo.outputPath('programme-phone-scrolled.png'),
    });
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
});

// The keyboard list stood for it until it left the app
// (3R-ENLEVER-RACCOURCIS-ET-TOUCHES-F4); the account dialog did before C531.
test('a dialog over a mounted player keeps the playback keys away from it', async ({
    page,
    request,
}) => {
    test.setTimeout(120_000);
    await routeEpisodeClip(page);
    await rewriteSeriesEpisodesToMp4(page);
    await selectWebPlayer(page, 'HTML5 video player');
    const { video } = await playFirstSeriesEpisode(page, request);
    await expect
        .poll(() =>
            video.evaluate((element: HTMLVideoElement) => element.readyState)
        )
        .toBeGreaterThanOrEqual(2);
    await video.evaluate((element: HTMLVideoElement) => element.pause());
    const { volume, muted } = await video.evaluate(
        (element: HTMLVideoElement) => ({
            volume: element.volume,
            muted: element.muted,
        })
    );
    await page.setViewportSize({ width: 1024, height: 520 });

    await page.locator('[data-testid="episode-more-button"]').first().click();
    await page.locator('[data-testid="episode-info-button"]').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    for (const key of ['ArrowDown', ' ', 'k', 'm']) {
        await page.keyboard.press(key);
        await expect(video).toHaveJSProperty('volume', volume);
        await expect(video).toHaveJSProperty('muted', muted);
        await expect(video).toHaveJSProperty('paused', true);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    // The witness: once it is closed, the same key reaches the player.
    await expect.poll(() => whatKeepsKeysFrom(video)).toBe('');
    await noteTheNextKey(page);
    await page.keyboard.press('ArrowDown');
    await expect
        .poll(async () => {
            const now = await video.evaluate(
                (element: HTMLVideoElement) => element.volume
            );
            return now === volume ? await fateOfTheKey(page) : 'volume changed';
        })
        .toBe('volume changed');
});

/**
 * What would keep a playback key from the player (`controls-shortcuts.ts`),
 * '' when nothing does. The focus comes back to the episode's button, which
 * keeps its own keys: dropped here, it must stay dropped two frames later.
 */
function whatKeepsKeysFrom(video: Locator): Promise<string> {
    return video.evaluate(async (element: HTMLVideoElement) => {
        (document.activeElement as HTMLElement | null)?.blur();
        for (let frame = 0; frame < 2; frame += 1) {
            await new Promise((resolve) => requestAnimationFrame(resolve));
        }
        const holder = document.activeElement?.closest(
            'a[href], button, input, select, textarea, [role="button"], [role="dialog"], [role^="menuitem"]'
        );
        const error = document.querySelector('app-playback-diagnostic-panel');
        if (!document.hasFocus()) return 'the page has no focus';
        if (holder) {
            return `the focus went back to ${holder.tagName} ${holder.className}`;
        }
        if (element.closest('[inert], [data-player-shortcuts-suspended]')) {
            return 'an inert or suspended ancestor';
        }
        return error ? `the player's error: ${error.textContent?.trim()}` : '';
    });
}

/**
 * Lost once on GitHub (run 50949092401), the volume left at 1 and no word on
 * why: the page notes who received the key and whether anyone took it.
 */
async function noteTheNextKey(page: Page): Promise<void> {
    await page.evaluate(() => {
        const note = (fate: string) =>
            document.documentElement.setAttribute('data-e2e-key', fate);
        const receiver = (event: KeyboardEvent) => {
            const target = event.target as Element;
            return `${event.key} received by ${target.tagName} ${target.className}`;
        };
        note('the key never reached the page');
        window.addEventListener(
            'keydown',
            (event) => note(`${receiver(event)}, stopped on its way`),
            { capture: true, once: true }
        );
        // After the player's own listener, on the document.
        window.addEventListener(
            'keydown',
            (event) =>
                note(
                    `${receiver(event)}, ${event.defaultPrevented ? 'taken' : 'taken by nobody'}`
                ),
            { once: true }
        );
    });
}

async function fateOfTheKey(page: Page): Promise<string> {
    const fate = await page.locator('html').getAttribute('data-e2e-key');
    return `volume unchanged: ${fate}`;
}
