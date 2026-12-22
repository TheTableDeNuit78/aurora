import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addStalkerPortal,
    interceptStalkerRequests,
} from './stalker-portal.fixture';
import { expectActiveSource, openAddPlaylist } from './workspace-bar.helpers';

// ---------------------------------------------------------------------------
// 1-l (Hugo, 27 Nov 2026 at 02:21: « Quand j'appuie sur le bouton, oui, il
// doit aller à la chaîne d'avant »): in Direct, the keyboard's « suivant »
// plays the next channel of the list and « précédent » the one before — for
// an M3U playlist and a Stalker portal too (Xtream: 5-9, in
// apps/electron-backend-e2e/src/aurora-player-media-keys.e2e.ts). A real key
// press would reach whatever else plays on the machine, so the keys are
// pressed the way Chromium does it: by calling the handlers the page gave
// navigator.mediaSession (the same three helpers as that e2e).
// ---------------------------------------------------------------------------

test.use({ serviceWorkers: 'block' });

type MediaKey = 'nexttrack' | 'previoustrack';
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

/** Presses a key once the player holds them, then waits for the row. */
async function zapTo(
    page: Page,
    key: MediaKey,
    row: ReturnType<Page['locator']>
): Promise<void> {
    await expect.poll(() => heldKeys(page), { timeout: 15_000 }).toContain(key);
    await pressKey(page, key);
    await expect(row).toHaveClass(/active/, { timeout: 20_000 });
}

const FIXTURE_HOST = 'https://aurora-zap-fixture.local';
const M3U_NAMES = ['Zap One', 'Zap Two', 'Zap Three'];

async function serveClip(page: Page): Promise<void> {
    const clip = readFileSync(
        join(__dirname, 'fixtures/playback/episode.webm')
    );
    await page.route(`${FIXTURE_HOST}/**`, (route) =>
        route.fulfill({
            status: 200,
            headers: { 'content-type': 'video/webm' },
            body: clip,
        })
    );
}

async function selectHtml5Player(page: Page): Promise<void> {
    await page.goto('/workspace/settings/playback');
    const select = page.locator('[data-test-id="select-video-player"]');
    await expect(select).toBeVisible({ timeout: 20_000 });
    const previous = await select.innerText();
    await select.click();
    await page
        .getByRole('option', { name: 'HTML5 video player', exact: true })
        .click();
    if (!previous.includes('HTML5 video player')) {
        const save = page.getByRole('button', { name: 'Save changes' });
        await save.click();
        await expect(save).toBeHidden();
    }
}

async function importM3u(page: Page): Promise<void> {
    // `.ogv`: a .webm or /movie/ address reads as a film, which keeps its
    // 15 s jumps instead of the list (m3u-vod-detection.util.ts), and no
    // extension goes to mpegts.js (playback-source-routing.ts). An .ogv goes
    // to the browser itself, which plays the webm clip by its content type.
    const playlist = [
        '#EXTM3U',
        ...M3U_NAMES.flatMap((name, index) => [
            `#EXTINF:-1 group-title="News",${name}`,
            `${FIXTURE_HOST}/live/zap-${index + 1}.ogv`,
        ]),
    ].join('\n');
    await page.goto('/');
    await openAddPlaylist(page);
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('radio', { name: /Raw m3u text/i }).click();
    await dialog.getByLabel('Insert m3u(8) playlist as text').fill(playlist);
    await Promise.all([
        page.waitForURL(/\/workspace\/playlists\/.+\/all$/),
        dialog
            .getByRole('button', { name: 'Add playlist', exact: true })
            .click(),
    ]);
    await expectActiveSource(page, {
        detail: `${M3U_NAMES.length} channels`,
    });
}

test('@m3u « suivant » and « précédent » walk the M3U list, round at its ends', async ({
    page,
}) => {
    test.setTimeout(120_000);
    await serveClip(page);
    await selectHtml5Player(page);
    await importM3u(page);
    await watchMediaSession(page);
    const row = (name: string) =>
        page.locator('.channel-list-item').filter({ hasText: name });

    await row(M3U_NAMES[0]).locator('.channel-name').click();
    await expect(row(M3U_NAMES[0])).toHaveClass(/active/);

    await zapTo(page, 'nexttrack', row(M3U_NAMES[1]));
    await zapTo(page, 'previoustrack', row(M3U_NAMES[0]));
    // Round at the start, then at the end.
    await zapTo(page, 'previoustrack', row(M3U_NAMES[2]));
    await zapTo(page, 'nexttrack', row(M3U_NAMES[0]));
});

test('@stalker « suivant » and « précédent » walk the Stalker list', async ({
    page,
}) => {
    test.setTimeout(120_000);
    await configureMockProviderBackend(page);
    await page.goto('/');
    await interceptStalkerRequests(page);
    await addStalkerPortal(page, { name: 'Zap Portal' });
    await watchMediaSession(page);
    await page.getByRole('link', { name: /live|itv/i }).click();
    await page.waitForURL(/stalker.*itv/);
    const categories = page.locator('.category-item');
    await expect(categories.nth(1)).toBeVisible({ timeout: 10_000 });
    await categories.nth(1).click();
    const channels = page.locator('[data-test-id="channel-item"]');
    await expect(channels.nth(2)).toBeVisible({ timeout: 20_000 });

    // From the second row, so that « suivant » and « précédent » differ.
    await channels.nth(1).click();
    await expect(channels.nth(1)).toHaveClass(/active/, { timeout: 20_000 });
    await expect(page.locator('app-web-player-view')).toBeVisible({
        timeout: 20_000,
    });

    await zapTo(page, 'nexttrack', channels.nth(2));
    await zapTo(page, 'previoustrack', channels.nth(1));
    await zapTo(page, 'previoustrack', channels.nth(0));
});
