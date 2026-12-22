import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { readVisibleSidebarCategories } from './sidebar-categories.e2e-support';
import { liveChannels } from './xtream-live-format.fixture';

// ---------------------------------------------------------------------------
// Direct, a channel playing (1.7, 24 Nov 2026; Hugo, 15:39: « tout les trucs
// qui sont dans les 4 ecrans faut les finir a 100% »):
// - the channel list beside the player has the old Aurora's scrollbar, as
//   every one of Direct (direct.md « La barre de défilement (toutes) »: 16px,
//   a #75757f thumb). It had the shared thin one of `.app-scrollbar` (10px,
//   `scrollbar-width: thin`);
// - the categories column keeps the old single width, 260px (1.5), and its
//   title fits on one line there: « Catégories en direct » took two beside
//   its four buttons, « Catégories » (the old column's word) takes one.
// ---------------------------------------------------------------------------

const LIST = 'cdk-virtual-scroll-viewport.scroll-viewport-portals';

test.describe('Aurora: Direct’s play view, the old list and column', () => {
    test('the list’s scrollbar is the old 16px one; the 260px column keeps its title on one line', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);

            // The suite runs in English (e2e-english-ui.preload.cjs); Hugo
            // sees Aurora in French (C33 A), whose title is the longer one.
            await openSettings(page);
            await openSettingsSection(page, 'general');
            await page.getByTestId('select-language').click();
            await page.getByTestId('fr').click();
            await saveSettings(page);
            await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
            await page.getByTestId('bar-tab-live').click();

            const categories = async () =>
                (await readVisibleSidebarCategories(page)).filter((category) =>
                    /^\d+$/u.test(category.id)
                );
            await expect
                .poll(async () => (await categories()).length, {
                    timeout: 60_000,
                })
                .toBeGreaterThan(0);
            const [first] = await categories();
            await page
                .locator(
                    `app-workspace-context-panel .category-item[data-category-id="${first.id}"]`
                )
                .click();
            await liveChannels(page).first().click();
            await expect(page.locator('app-web-player-view')).toBeVisible({
                timeout: 30_000,
            });

            const list = page.locator(LIST).first();
            await expect(list).toBeVisible({ timeout: 30_000 });
            const bar = await list.evaluate((own: HTMLElement) => {
                const style = getComputedStyle(own);
                return {
                    room:
                        own.offsetWidth -
                        own.clientWidth -
                        parseFloat(style.borderLeftWidth) -
                        parseFloat(style.borderRightWidth),
                    width: style.scrollbarWidth,
                    overflowY: style.overflowY,
                };
            });
            // `.app-scrollbar` keeps its `overflow-y: scroll`: the bar's room
            // is there even when the list does not scroll.
            expect
                .soft(bar)
                .toEqual({ room: 16, width: 'auto', overflowY: 'scroll' });

            const column = page.locator(
                'app-workspace-shell-context-sidebar .context-panel--route'
            );
            const title = column.locator('.context-header__top h2');
            await expect.soft(title).toHaveText('Catégories');
            // The width the resize handle sets (as sidebar-width.e2e.ts reads
            // it); IPTVnator's padding is around it.
            expect
                .soft(
                    await column.evaluate((own) =>
                        parseFloat(getComputedStyle(own).width)
                    )
                )
                .toBe(260);
            const heading = await title.evaluate((own: HTMLElement) => {
                const range = document.createRange();
                range.selectNodeContents(own);
                const context = document
                    .createElement('canvas')
                    .getContext('2d');
                const style = getComputedStyle(own);
                if (context) {
                    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
                }
                return {
                    lines: new Set(
                        [...range.getClientRects()].map((rect) =>
                            Math.round(rect.top)
                        )
                    ).size,
                    room: own.getBoundingClientRect().width,
                    // The suite's English title, for the report only.
                    english: context?.measureText('Live Categories').width,
                };
            });
            console.log(`TITRE de la colonne : ${JSON.stringify(heading)}`);
            expect.soft(heading.lines).toBe(1);
        } finally {
            await closeElectronApp(app);
        }
    });
});
