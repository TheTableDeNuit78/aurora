import type { Locator, Page } from '@playwright/test';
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

// ---------------------------------------------------------------------------
// Direct's « Rechercher dans cette liste… » (C70 A, Hugo, 18 Nov 2026 at
// 20:05: « La loupe permettrait de rechercher des choses dans tout, dans
// film, dans série »; notes/ecrans-ancien/direct.md § 6, :361-364,
// :486-487). The old field heads the toolbar, before « Rafraîchir », and
// filters the tiles where they are; in a category it heads the list on the
// left. It is Films' field — the same look, from the same mixin — and the
// bar keeps its own term, for the whole account.
//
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

/** What makes the field look as it does, read from the page. */
async function fieldLook(field: Locator) {
    return field.evaluate((input) => {
        const style = getComputedStyle(input);
        const box = input.getBoundingClientRect();
        return {
            background: style.backgroundColor,
            border: `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`,
            fontSize: style.fontSize,
            height: Math.round(box.height),
            paddingLeft: style.paddingLeft,
            radius: style.borderTopLeftRadius,
        };
    });
}

function header(page: Page): Locator {
    return page.locator(
        'app-workspace-shell-header .search-field input[type="search"]'
    );
}

test.describe('Aurora: Direct’s « Rechercher dans cette liste… » and its play view', () => {
    test('the field filters the tiles, then a category’s list; the list’s scrollbar is the old 16px one; the 260px column keeps its title on one line', async ({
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

            await test.step('« Rechercher dans cette liste… » heads the toolbar, filters the tiles in place, and heads a category’s list', async () => {
                // Films' field, the reference.
                await page.getByTestId('bar-tab-movies').click();
                const filmsField = page.locator(
                    'app-category-content-view [data-test-id="catalog-list-search"]'
                );
                await expect(filmsField).toBeVisible({ timeout: 30_000 });
                const filmsLook = await fieldLook(filmsField);
                // The old field's height, measured on the old Direct (rows
                // 213-251 of 125224.png): its page's 14px/1.5 plus 8px + 1px.
                expect(filmsLook.height).toBe(39);

                await page.getByTestId('bar-tab-live').click();
                await expect(page).toHaveURL(/\/live(\?|$)/);
                const tiles = page.locator(
                    'app-grid-list.live-all-items-grid mat-card'
                );
                await expect(tiles.first()).toBeVisible({ timeout: 30_000 });
                const toolbar = page.locator('app-live-showcase-toolbar');
                const field = toolbar.locator(
                    '[data-test-id="catalog-list-search"]'
                );

                // First in the toolbar, left of « Rafraîchir », Films' look.
                await expect
                    .poll(() =>
                        toolbar.evaluate(
                            (bar) => bar.firstElementChild?.tagName ?? ''
                        )
                    )
                    .toBe('APP-LIVE-LIST-SEARCH');
                await expect(field).toHaveAttribute(
                    'placeholder',
                    'Rechercher dans cette liste…'
                );
                const fieldBox = (await field.boundingBox()) ?? {
                    x: 0,
                    width: 0,
                };
                const refreshBox = (await page
                    .getByTestId('live-refresh')
                    .boundingBox()) ?? { x: 0 };
                expect(fieldBox.width).toBeGreaterThanOrEqual(140);
                expect(fieldBox.width).toBeLessThanOrEqual(320);
                expect(fieldBox.x + fieldBox.width).toBeLessThan(refreshBox.x);
                await expect.poll(() => fieldLook(field)).toEqual(filmsLook);
                await page.screenshot({
                    path: test.info().outputPath('direct-barre-champ.png'),
                });

                // The tiles, filtered where they are: one channel's name.
                const all = await tiles.count();
                expect(all).toBeGreaterThan(1);
                const name = (await tiles.first().getAttribute('title')) ?? '';
                expect(name).not.toBe('');
                await field.fill(name);
                await expect
                    .poll(() => new URL(page.url()).searchParams.get('q'))
                    .toBe(name);
                await expect(tiles.first()).toHaveAttribute('title', name);
                await expect
                    .poll(async () => {
                        const titles = await tiles.evaluateAll((cards) =>
                            cards.map(
                                (card) => card.getAttribute('title') ?? ''
                            )
                        );
                        return (
                            titles.length < all &&
                            titles.every((title) =>
                                title.toLowerCase().includes(name.toLowerCase())
                            )
                        );
                    })
                    .toBe(true);
                await expect(
                    page.locator('app-live-stream-layout .sidebar')
                ).toHaveCount(0);
                await expect(header(page)).toHaveValue('');
                await page.screenshot({
                    path: test.info().outputPath('direct-champ-filtre.png'),
                });

                await field.fill('');
                await expect.poll(() => tiles.count()).toBe(all);

                // A category keeps the page (C63 A, Hugo, 18 Nov 2026 at 12:55):
                // the toolbar's field, its own tiles, no list yet.
                const tileTitles = () =>
                    tiles.evaluateAll((cards) =>
                        cards.map((card) => card.getAttribute('title') ?? '')
                    );
                const everything = (await tileTitles()).join('|');
                await page
                    .locator(
                        'app-workspace-context-panel .category-item:visible'
                    )
                    .nth(1)
                    .click();
                const sidebar = page.locator('app-live-stream-layout .sidebar');
                await expect
                    .poll(async () => (await tileTitles()).join('|'))
                    .not.toBe(everything);
                await expect(tiles.first()).toBeVisible();
                await expect(field).toBeVisible();
                await expect(sidebar).toHaveCount(0);

                // A tile plays its channel: the same field heads its list, on
                // the left, open on the channel wherever it stands, three
                // rows above it (5-DIRECT-LISTE-OUVRE-SUR-LA-CHAINE-F7).
                const far = (await tiles.nth(20).getAttribute('title')) ?? '';
                await tiles
                    .and(page.getByTitle(far, { exact: true }))
                    .first()
                    .click();
                await expect(sidebar).toBeVisible({ timeout: 20_000 });
                const rows = sidebar.getByTestId('channel-item');
                await expect(rows.first()).toBeVisible({ timeout: 20_000 });
                await page.screenshot({
                    path: test.info().outputPath('direct-liste-ouverte.png'),
                });
                const playing = sidebar.locator('.channel-list-item.active');
                await expect(playing.locator('.channel-name')).toHaveText(far);
                await expect
                    .poll(() =>
                        playing.evaluate((row) => {
                            const list = row.closest(
                                '.scroll-viewport-portals'
                            );
                            const box = row.getBoundingClientRect();
                            const top = list?.getBoundingClientRect().top ?? 0;
                            // The playing row is lifted by 1px.
                            return Math.round((box.top - top) / box.height);
                        })
                    )
                    .toBe(3);
                await expect
                    .poll(() =>
                        sidebar.evaluate(
                            (column) =>
                                column.querySelector('.sidebar-header')
                                    ?.nextElementSibling?.tagName ?? ''
                        )
                    )
                    .toBe('APP-LIVE-LIST-SEARCH');
                const listField = sidebar.locator(
                    '[data-test-id="catalog-list-search"]'
                );
                await expect(listField).toHaveValue('');
                const { fontSize, paddingLeft, radius } =
                    await fieldLook(listField);
                expect({ fontSize, paddingLeft, radius }).toEqual({
                    fontSize: filmsLook.fontSize,
                    paddingLeft: filmsLook.paddingLeft,
                    radius: filmsLook.radius,
                });
                const first = (
                    (await rows
                        .first()
                        .locator('.channel-name')
                        .textContent()) ?? ''
                ).trim();
                expect(first).not.toBe('');
                await listField.fill(first);
                await expect
                    .poll(() => new URL(page.url()).searchParams.get('q'))
                    .toBe(first);
                await expect(rows.first().locator('.channel-name')).toHaveText(
                    first
                );
                // Every row left carries the term.
                await expect
                    .poll(async () =>
                        (
                            await rows
                                .locator('.channel-name')
                                .allTextContents()
                        ).every((row) =>
                            row.toLowerCase().includes(first.toLowerCase())
                        )
                    )
                    .toBe(true);
                await page.screenshot({
                    path: test.info().outputPath('direct-categorie-champ.png'),
                });
                await expect(header(page)).toHaveValue('');

                // The whole list again, for what follows.
                await listField.fill('');
                await expect
                    .poll(() => new URL(page.url()).searchParams.get('q') ?? '')
                    .toBe('');
            });

            await test.step('beside the channel that plays, the list has the old 16px bar and the 260px column its title on one line', async () => {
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
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
