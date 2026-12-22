import type { Locator, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { slideColumn } from './column-slide.helpers';
import { expect, test } from './fixtures';
import { m3uChannel } from './m3u-channels.helpers';
import { selectPlayer } from './player-settings-panel.fixture';
import { openAddPlaylist } from './workspace-bar.helpers';

// ---------------------------------------------------------------------------
// 3R-M3U-GROUPE-TITRE-COUPE-SANS-POINTS-F4 (seen on 20 Dec 2026 while playing
// Hugo's phone case): « Groupes » of an M3U playlist, a channel playing — the
// group's name and its count above the list were cut clean (« Ciném »,
// « 8 éléme »). On a phone both are now whole, under the three buttons; on the
// PC a long name ends in « … » inside its box.
// ---------------------------------------------------------------------------

test.use({ serviceWorkers: 'block' });

const HOST = 'https://aurora-group-header.local';
const SHORT = 'Cinéma';
const LONG =
    'Documentaires et découvertes du monde entier, en haute définition';

async function openGroupAndPlay(page: Page, group: string): Promise<void> {
    const clip = readFileSync(
        join(__dirname, 'fixtures/playback/episode.webm')
    );
    await page.route(`${HOST}/**`, (route) =>
        route.fulfill({
            status: 200,
            headers: { 'content-type': 'video/webm' },
            body: clip,
        })
    );
    await selectPlayer(page);
    // `.ogv`: see aurora-live-zap.e2e.ts, the browser plays it itself.
    const playlist = [
        '#EXTM3U',
        ...Array.from({ length: 8 }, (_, index) => [
            `#EXTINF:-1 group-title="${group}",Channel ${index + 1}`,
            `${HOST}/live/${index + 1}.ogv`,
        ]).flat(),
    ].join('\n');
    await page.goto('/');
    await openAddPlaylist(page);
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('radio', { name: /Raw m3u text/i }).click();
    await dialog.getByLabel('Insert m3u(8) playlist as text').fill(playlist);
    await Promise.all([
        page.waitForURL(/\/workspace\/playlists\/.+\/all$/),
        dialog
            .getByRole('button', { name: 'Add playlist', exact: true })
            .click(),
    ]);
    await page.goto(page.url().replace(/\/all$/, '/groups'));
    await page.locator('.group-nav-item').first().click();
    await m3uChannel(page, 'Channel 1').click();
    await expect(header(page)).toBeVisible();
}

const header = (page: Page): Locator => page.locator('.groups-content-header');

/** Whether a text leaves its box (cut clean), and whether it ends in « … ». */
const fit = (part: Locator) =>
    part.evaluate((element) => {
        const box = element.parentElement?.getBoundingClientRect();
        const own = element.getBoundingClientRect();
        return {
            leavesItsBox: !box || own.right > box.right + 0.5,
            shortened: element.scrollWidth > element.clientWidth,
        };
    });

const WHOLE = { leavesItsBox: false, shortened: false };

const COLUMN = 'app-video-player > .sidebar';

/** What the groups' column holds; read in the page. */
const groupsAndList = () => {
    const width = (selector: string): number =>
        Math.round(
            document.querySelector(selector)?.getBoundingClientRect().width ?? 0
        );
    const top = document.querySelector('.groups-content-header');
    return {
        groups: width('.groups-nav-panel'),
        list: width('.groups-content-panel'),
        nameBelow: !!top && getComputedStyle(top).flexWrap === 'wrap',
    };
};

test('@m3u on a phone, the group’s name and its count are whole, the three buttons above', async ({
    page,
}) => {
    await openGroupAndPlay(page, SHORT);
    await page.setViewportSize({ width: 390, height: 844 });

    const title = header(page).locator('.category-title');
    const count = header(page).locator('.category-subtitle');
    await expect(title).toHaveText(SHORT);
    await expect.poll(() => fit(title)).toEqual(WHOLE);
    await expect.poll(() => fit(count)).toEqual(WHOLE);

    const buttons = header(page).locator('button');
    await expect(buttons).toHaveCount(3);
    const name = await title.boundingBox();
    for (const button of await buttons.all()) {
        const box = await button.boundingBox();
        expect(box && name && box.y + box.height).toBeLessThanOrEqual(
            (name?.y ?? 0) + 1
        );
        expect((box?.x ?? 0) + (box?.width ?? 999)).toBeLessThanOrEqual(390);
    }
});

test('@m3u on the PC, a long group’s name ends in « … » inside its box', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openGroupAndPlay(page, LONG);

    // The column slides open and shut over what it holds. Before, the list
    // followed it: under 220px, the phone's layout, the name jumped below
    // its buttons and back (3R-M3U-COLONNE-GLISSE-ENTETE-SAUTE-F2, 22 Dec
    // 2026).
    await expect(page.locator(COLUMN)).toHaveCSS('width', '460px');
    const slide = (step: string, press: Locator) =>
        slideColumn(page, COLUMN, `M3U-COLONNE-${step}`, press, groupsAndList);
    const toTiles = page.locator('[data-test-id="groups-content-back"]');
    const tiles = await slide('retour', toTiles);
    expect(tiles.list, 'the groups alone beside the tiles').toBe(0);
    const channel = m3uChannel(page, 'Channel 1');
    const beside = await slide('ouverte', channel);
    expect(beside.list).toBeGreaterThan(220);
    const hide = page.locator('.groups-sidebar-toggle');
    expect.soft(await slide('repliee', hide)).toEqual(beside);
    const show = page.locator('.content-container > .sidebar-restore');
    expect.soft(await slide('rouverte', show)).toEqual(beside);

    const title = header(page).locator('.category-title');
    await expect
        .poll(() => fit(title))
        .toEqual({ leavesItsBox: false, shortened: true });
    await expect(title).toHaveCSS('text-overflow', 'ellipsis');
    await expect
        .poll(() => fit(header(page).locator('.category-subtitle')))
        .toEqual(WHOLE);

    // Name above count, beside the buttons, as before — once the list's
    // column has its width. From the groups' tiles to the list, the column
    // grows (the resizable's `transition: width 0.15s`) and on the way its
    // list is under the 220 px where a phone puts the name under the buttons
    // (21 Dec 2026, its trace's frames: 9 ms after the name was measured, the
    // column was about 412 px wide and its list 154 px; 100 ms later, 460
    // and 251). The list only grows, so it never passes 220 px to end under.
    const back = header(page).locator('button').first();
    await expect
        .poll(async () => {
            const name = await title.boundingBox();
            const box = await back.boundingBox();
            return (name?.x ?? 0) - ((box?.x ?? 999) + (box?.width ?? 0) - 8);
        })
        .toBeGreaterThanOrEqual(0);
});
