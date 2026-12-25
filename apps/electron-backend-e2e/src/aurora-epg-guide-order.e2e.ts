import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// C87 A (Hugo, 19 Nov 2026 at 18:39): the TV guide's « All channels » lists
// Direct's « Tout » as Direct shows it — its sort, then the streaming
// platforms' channels last (C84 A) — and is numbered in that order. The mock
// has no platform group (`categories.generator.ts`): that part is proven by
// `xtream-epg-guide-source.service.spec.ts`.
// ---------------------------------------------------------------------------

const COUNT = 8;

/**
 * Playing a channel from « Tout » selects its category, and the guide opens
 * on the category selected (IPTVnator's, kept): « All channels » is picked in
 * the round « Display » menu (C65 A (3)), as a viewer does.
 */
async function showAllChannels(page: Page, guide: Locator): Promise<void> {
    await guide.getByRole('button', { name: 'Display', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Channels shown: / }).click();
    await page
        .getByRole('menuitemradio', { name: 'All channels', exact: true })
        .click();
    await expect(page.locator('.guide-toolbar__display-menu')).toHaveCount(0);
}

interface Sheets {
    /** Our components' style sheets on the page: first class, then id. */
    readonly page: readonly string[];
    /** The ids of the components drawn inside the player. */
    readonly player: readonly string[];
}

function sheets(page: Page): Promise<Sheets> {
    return page.evaluate(() => ({
        page: Array.from(
            document.head.querySelectorAll('style'),
            ({ textContent }) => textContent ?? ''
        )
            .filter((css) => /\[_ng(?:content|host)-/.test(css))
            .map((css) =>
                [/\.[a-z][\w-]*/, /ng-c\d+/]
                    .map((part) => part.exec(css)?.[0])
                    .join(' ')
            )
            .sort(),
        player: Array.from(
            document.querySelectorAll(
                'app-web-player-view, app-web-player-view *'
            )
        )
            .flatMap((element) => element.getAttributeNames())
            .map((name) => /^_nghost-.*?(ng-c\d+)$/.exec(name)?.[1] ?? '')
            .filter((id) => id !== ''),
    }));
}

/**
 * The page's sheets at each reading, without the player's own: those come and
 * go with its picture, its waiting round and its buttons, whatever the guide
 * does (run 51830481813: `.player-coming-film`, the round's, between two
 * readings). A sheet the player held at one reading is left out of them all.
 */
function besidesThePlayer(...readings: Sheets[]): string[][] {
    const player = new Set(readings.flatMap((reading) => reading.player));
    return readings.map((reading) =>
        reading.page.filter((sheet) => !player.has(sheet.split(' ')[1]))
    );
}

async function labels(cells: Locator, attribute: string): Promise<string[]> {
    const all = await cells.evaluateAll(
        (elements, name) =>
            elements.map((element) => element.getAttribute(name) ?? ''),
        attribute
    );
    return all.slice(0, COUNT);
}

/**
 * The guide's first rows, read from the top of its list: a scope switch shows
 * the playing channel's row (#15), so the list is scrolled up first.
 */
async function topRows(guide: Locator): Promise<string[]> {
    await guide
        .locator('cdk-virtual-scroll-viewport')
        .evaluate((element) => (element.scrollTop = 0));
    return labels(
        guide.locator('app-epg-guide-row .epg-guide-row__channel'),
        'aria-label'
    );
}

test.describe("Aurora: the TV guide's All channels in Direct's order (C87 A)", () => {
    test('follows the provider order, then a sort by name, as Direct does', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 1000 });
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-live').click();
            await expect(page).toHaveURL(/\/live(\?|$)/);
            const tiles = page.locator(
                'app-grid-list.live-all-items-grid mat-card'
            );
            await expect(tiles.first()).toBeVisible({ timeout: 30_000 });

            // Direct's « Tout », in the provider's order, then Z→A.
            const select = page
                .locator('app-live-showcase-toolbar')
                .getByTestId('live-sort-select');
            await expect(select).toHaveValue('server');
            const server = await labels(tiles, 'title');
            expect(server).toHaveLength(COUNT);
            await select.selectOption('name-desc');
            await expect.poll(() => labels(tiles, 'title')).not.toEqual(server);
            const descending = await labels(tiles, 'title');
            await select.selectOption('server');
            await expect.poll(() => labels(tiles, 'title')).toEqual(server);

            // The guide opens once a channel plays.
            await tiles.first().click();
            const shortcut = page.getByTestId('xtream-epg-guide');
            await expect(shortcut).toBeEnabled({ timeout: 30_000 });
            const guide = page.locator('app-epg-guide');
            // 5-GUIDE-FEUILLES-DE-DIRECT-F7: its style sheets are there before
            // the click; opening then closing it adds none and takes none off.
            await expect
                .poll(async () => (await sheets(page)).page.join('\n'), {
                    timeout: 15_000,
                })
                .toContain('.epg-guide__head ');
            const ready = await sheets(page);
            await shortcut.click();
            await expect(
                guide.locator('app-epg-guide-row').first()
            ).toBeVisible();
            await expect(page.locator('app-player-coming-film')).toHaveCount(1);
            const opened = await sheets(page);
            await shortcut.click();
            await expect(guide).toHaveCount(0);
            const [before, during, after] = besidesThePlayer(
                ready,
                opened,
                await sheets(page)
            );
            expect(during).toEqual(before);
            expect(after).toEqual(before);
            await shortcut.click();
            await showAllChannels(page, guide);
            await guide
                .getByRole('button', { name: 'Display', exact: true })
                .click();
            await expect(
                page.getByRole('menuitem', { name: /^Channels shown: / })
            ).toHaveAttribute('aria-label', 'Channels shown: All channels');
            await page.keyboard.press('Escape');
            await expect(
                page.locator('.guide-toolbar__display-menu')
            ).toHaveCount(0);
            await expect.poll(() => topRows(guide)).toEqual(server);
            await page.mouse.move(8, 990);
            await page.screenshot({
                path: test.info().outputPath('guide-ordre-direct.png'),
            });

            // Direct's sort, changed from its channel list's menu: the guide,
            // reopened, follows it.
            await shortcut.click();
            await page
                .locator('app-live-stream-layout .sidebar')
                .getByRole('button', { name: 'Sort channels', exact: true })
                .click();
            await page
                .getByRole('menuitemradio', { name: 'Name Z-A', exact: true })
                .click();
            await shortcut.click();
            await showAllChannels(page, guide);
            // A scope switch shows the playing channel's row, as the opening
            // does, not the offset of the category's list before it (#15).
            await expect(
                guide
                    .locator('app-epg-guide-row .epg-guide-row__channel')
                    .and(guide.getByLabel(server[0], { exact: true }))
            ).toBeInViewport();
            await page.mouse.move(8, 990);
            await page.screenshot({
                path: test
                    .info()
                    .outputPath('guide-portee-chaine-qui-joue.png'),
            });
            await expect.poll(() => topRows(guide)).toEqual(descending);
            await page.mouse.move(8, 990);
            await page.screenshot({
                path: test.info().outputPath('guide-ordre-z-a.png'),
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
