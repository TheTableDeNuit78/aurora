import type { CDPSession, Locator, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    addXtreamPortal,
    clickFirstGridListCard,
    closeElectronApp,
    expect,
    fillWorkspaceSearch,
    launchElectronApp,
    openSettings,
    resetMockServers,
    saveSettings,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    expectRendererReloadedOnRoute,
    reloadFromMainProcess,
} from './renderer-reload.support';

// ---------------------------------------------------------------------------
// A detail page's Back lives in the workspace header's leading slot, not in
// the page. Nothing floats over the scroll owner, so the content keeps its
// full width: every column has symmetric insets instead of a reserved Back
// lane. Checked at a wide and a narrow desktop window and at phone width,
// where Back takes the context drawer toggle's slot.
//
// The "Episodes" heading must also stay on one line: the detail pane is far
// narrower than the window beside the rail and category panel, and the
// heading used to wrap beside its actions.
//
// Pages without a Back of their own get the header's history fallback while
// an in-app previous page exists, but only off the top bar's screens: the
// list a detail returns to is one of them, and the old Aurora showed that
// Back "only off the first-level pages" (`WorkspaceBarService.pageBack`).
// On a phone it yields to the drawer toggle, and with nowhere to go the slot
// is empty rather than a disabled arrow.
//
// A page with a parent route (settings here) that opened the session, as
// after a reload, has no in-app entry for history Back: its Back leads to
// the parent instead and replaces the page's entry.
//
// A detail's Back steps back one level, as Escape (Hugo, 28 Nov 2026,
// S2-3b): while an episode plays, the header Back, the mouse Back button
// and the Back chord close the player and keep the sheet; the next one
// returns to the list.
// ---------------------------------------------------------------------------

const widths = [1280, 780, 375];
const phoneWidth = 640;
/**
 * The widest translation of the heading; it must fit wherever English does.
 * Aurora ships English and French only (Hugo, 16 nov. 2026): French is it.
 */
const widestLocale = 'fr';
const widestHeading = (
    JSON.parse(
        readFileSync(
            join(__dirname, `../../web/src/assets/i18n/${widestLocale}.json`),
            'utf8'
        )
    ) as { PORTALS: { DETAIL: { EPISODES: string } } }
).PORTALS.DETAIL.EPISODES;

const detailUrlPattern = /\/workspace\/xtreams\/[^/]+\/series\/[^/]+\/[^/]+$/;

function headerBack(page: Page): Locator {
    return page.getByTestId('workspace-header-back');
}

/**
 * The generic history Back. A detail's own Back advertises Escape in browse;
 * the fallback runs no page handler, so it advertises none.
 */
async function expectHistoryBack(page: Page): Promise<void> {
    await expect(headerBack(page)).toBeVisible();
    await expect(headerBack(page)).toHaveAccessibleName('Back');
    await expect(headerBack(page)).not.toHaveAttribute('aria-keyshortcuts');
}

/** One of the top bar's screens (a list): no history Back, an empty slot. */
async function expectNoHistoryBackOnBarScreen(page: Page): Promise<void> {
    await expect(page.locator('.app-rail .bar-tab.is-active')).toHaveCount(1);
    await expect(headerBack(page)).toHaveCount(0);
}

/** Line boxes of the heading's text; 1 means it did not wrap. */
function headingLineCount(page: Page): Promise<number> {
    return page
        .locator('[data-test-id="episodes-heading"]')
        .evaluate((heading) => {
            const range = document.createRange();
            range.selectNodeContents(heading);
            const lines = [...range.getClientRects()]
                .filter((rect) => rect.width > 0)
                .map((rect) => Math.round(rect.top));
            return new Set(lines).size;
        });
}

/**
 * Columns whose start inset differs from their end inset. A reserved Back
 * lane shows up here as a wider start inset.
 */
function asymmetricColumns(shell: Locator): Promise<string[]> {
    return shell.evaluate((element) =>
        [
            '.hero__content',
            '.shell__player--active',
            '.shell__episodes',
            '.shell__extras',
            'app-content-about .about',
        ].flatMap((selector) => {
            const column = element.querySelector(selector);
            if (!column || !column.getClientRects().length) return [];
            const style = getComputedStyle(column);
            return style.paddingLeft === style.paddingRight
                ? []
                : [`${selector}: ${style.paddingLeft} / ${style.paddingRight}`];
        })
    );
}

/**
 * Lets the browse↔watch morph, the player's fade-in and the workspace's own
 * transitions settle — crossing into the phone layout slides the category
 * drawer out over the page for 200ms. Bounded, so a paused animation
 * elsewhere cannot stall the test.
 */
async function settle(shell: Locator): Promise<void> {
    await shell.evaluate((element) =>
        Promise.race([
            Promise.all(
                element.ownerDocument
                    .getAnimations()
                    .filter(
                        (animation) =>
                            animation.effect?.getTiming().iterations !==
                            Infinity
                    )
                    .map((animation) =>
                        animation.finished.catch(() => undefined)
                    )
            ),
            new Promise((resolve) => setTimeout(resolve, 2_000)),
        ])
    );
}

async function expectBackInHeader(
    page: Page,
    state: 'browse' | 'watch'
): Promise<void> {
    const shell = page.locator('app-portal-detail-shell');
    for (const width of widths) {
        const label = `${state} at ${width}px`;
        await page.setViewportSize({ width, height: 800 });
        await settle(shell);

        const back = headerBack(page);
        await expect(back, label).toBeVisible();
        await expect(back, label).toHaveAccessibleName('Back');
        // Back and Escape step back one level alike: in browse they leave
        // the page, in watch they close the player (S2-3b).
        await expect(back, label).toHaveAttribute(
            'aria-keyshortcuts',
            'Escape'
        );
        await expect(
            page
                .locator('app-workspace-shell-header')
                .getByTestId('workspace-header-back'),
            label
        ).toHaveCount(1);
        // The page itself carries no second arrow.
        await expect(
            shell.getByRole('button', { name: 'Back', exact: true }),
            label
        ).toHaveCount(0);
        expect(await asymmetricColumns(shell), label).toEqual([]);
        // On a phone, Back takes the drawer toggle's slot in the header.
        await expect(
            page.getByTestId('context-drawer-toggle'),
            label
        ).toHaveCount(0);
        // The account switcher moved to the bar's "More" panel: Back leads
        // the header row, before its search.
        if (width <= phoneWidth) {
            const [backBox, searchBox] = await Promise.all([
                back.boundingBox(),
                page
                    .locator('app-workspace-shell-header .search-field')
                    .boundingBox(),
            ]);
            expect(backBox?.x ?? Infinity, label).toBeLessThan(
                searchBox?.x ?? -Infinity
            );
        }
        expect(await headingLineCount(page), label).toBe(1);
    }
}

/**
 * Re-checks the heading in the widest translation. Below these widths (a
 * ~220px header beside the category panel) a translation wider than the pane
 * itself wraps by design rather than losing words to an ellipsis.
 */
async function expectWidestHeadingOnOneLine(
    page: Page,
    detailUrl: string
): Promise<void> {
    await page.setViewportSize({ width: widths[0], height: 800 });
    await openSettings(page);
    await page.getByTestId('select-language').click();
    await page.getByTestId(widestLocale).click();
    await saveSettings(page);
    await page.goBack();
    await page.waitForURL(detailUrl);
    await expect(page.locator('[data-test-id="episodes-heading"]')).toHaveText(
        widestHeading,
        {
            timeout: 20_000,
        }
    );
    for (const width of [...widths, 700]) {
        await page.setViewportSize({ width, height: 800 });
        expect(
            await headingLineCount(page),
            `${widestLocale} at ${width}px`
        ).toBe(1);
    }
}

/**
 * The actions move onto their own row before the heading wraps, at every
 * pane width that can hold the heading at all.
 */
async function expectHeadingOnOneLine(page: Page): Promise<void> {
    const wrapped: number[] = [];
    for (let width = 680; width <= 1600; width += 20) {
        await page.setViewportSize({ width, height: 800 });
        if ((await headingLineCount(page)) !== 1) wrapped.push(width);
    }
    expect(wrapped).toEqual([]);
}

async function openFirstSeries(page: Page): Promise<string> {
    await page.getByRole('link', { name: 'Series', exact: true }).click();
    await clickFirstGridListCard(page);
    await page.waitForURL(detailUrlPattern);
    await expect(page.locator('[data-test-id="episodes-heading"]')).toBeVisible(
        {
            timeout: 20_000,
        }
    );
    await expect(page.locator('.episode-item').first()).toBeVisible({
        timeout: 20_000,
    });
    return page.url();
}

async function startFirstEpisode(page: Page): Promise<void> {
    const shell = page.locator('app-portal-detail-shell');
    await page.locator('.episode-item').first().click();
    await expect(shell).toHaveClass(/shell-host--watch/);
    await expect(
        shell.locator('app-portal-inline-player app-web-player-view')
    ).toBeVisible({ timeout: 20_000 });
}

/**
 * One Back from watch: the player is gone, the same sheet stays in browse,
 * and it still offers its own Back. Waits for a late second step (a
 * duplicated press) to surface before checking.
 */
async function expectSheetWithoutPlayer(
    page: Page,
    detailUrl: string
): Promise<void> {
    const shell = page.locator('app-portal-detail-shell');
    await expect(shell).not.toHaveClass(/shell-host--watch/);
    await expect(shell.locator('app-portal-inline-player')).toHaveCount(0);
    await page.evaluate(
        () => new Promise((resolve) => setTimeout(resolve, 400))
    );
    await expect(page).toHaveURL(detailUrl);
    await expect(shell).toHaveCount(1);
    await expect(headerBack(page)).toBeVisible();
}

const backChord =
    process.platform === 'darwin' ? 'Meta+BracketLeft' : 'Alt+ArrowLeft';

/** Where a mouse Back press lands: the middle of the workspace. */
async function backPoint(page: Page): Promise<{ x: number; y: number }> {
    const box = await page.locator('main').first().boundingBox();
    return {
        x: Math.round((box?.x ?? 0) + (box?.width ?? 400) / 2),
        y: Math.round((box?.y ?? 0) + (box?.height ?? 400) / 2),
    };
}

/** A mouse Back press through Chromium's input pipeline. */
async function pressMouseBack(
    cdp: CDPSession,
    point: { x: number; y: number }
): Promise<void> {
    for (const type of ['mousePressed', 'mouseReleased'] as const) {
        await cdp.send('Input.dispatchMouseEvent', {
            type,
            ...point,
            button: 'back',
            buttons: type === 'mousePressed' ? 8 : 0,
            clickCount: 1,
        });
    }
}

/**
 * The header Back leaves the detail; the list it opens, one of the bar's
 * screens, shows no Back (its history fallback is off the bar only).
 */
async function expectHeaderBackReturnsToList(page: Page): Promise<void> {
    await headerBack(page).click();
    await expect(page).not.toHaveURL(detailUrlPattern);
    await expect(page.locator('app-portal-detail-shell')).toHaveCount(0);
    await expectNoHistoryBackOnBarScreen(page);
}

test.describe('Portal detail header Back', () => {
    test('@xtream @electron keeps Back in the header and the detail columns at full width', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);

        try {
            const page = app.mainWindow;
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            await expectNoHistoryBackOnBarScreen(page);

            const detailUrl = await openFirstSeries(page);
            await expectBackInHeader(page, 'browse');
            await expectHeadingOnOneLine(page);

            await page.setViewportSize({ width: widths[0], height: 800 });
            await startFirstEpisode(page);
            await expectBackInHeader(page, 'watch');
            await expectWidestHeadingOnOneLine(page, detailUrl);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@xtream @electron returns to the list from the header in browse and watch', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);

        try {
            const page = app.mainWindow;
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);

            await openFirstSeries(page);
            await expectHeaderBackReturnsToList(page);

            await clickFirstGridListCard(page);
            await page.waitForURL(detailUrlPattern);
            const detailUrl = page.url();
            await startFirstEpisode(page);
            // One level at a time (Hugo, 28 Nov 2026, S2-3b): playback → the
            // sheet → the list.
            await headerBack(page).click();
            await expectSheetWithoutPlayer(page, detailUrl);
            await expectHeaderBackReturnsToList(page);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@xtream @electron mouse Back and the Back chord close playback before leaving the sheet', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);

        try {
            const page = app.mainWindow;
            const cdp = await app.electronApp.context().newCDPSession(page);
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);

            const detailUrl = await openFirstSeries(page);
            await startFirstEpisode(page);
            await pressMouseBack(cdp, await backPoint(page));
            await expectSheetWithoutPlayer(page, detailUrl);
            await pressMouseBack(cdp, await backPoint(page));
            await expect(page).not.toHaveURL(detailUrlPattern);
            await expect(page.locator('app-portal-detail-shell')).toHaveCount(
                0
            );
            await expectNoHistoryBackOnBarScreen(page);

            await clickFirstGridListCard(page);
            await page.waitForURL(detailUrlPattern);
            const reopenedUrl = page.url();
            await startFirstEpisode(page);
            await page.keyboard.press(backChord);
            await expectSheetWithoutPlayer(page, reopenedUrl);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@xtream @electron falls back to history where no page offers Back', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);

        try {
            const page = app.mainWindow;
            await page.waitForURL(/\/workspace\//);
            // The first page of the session has nowhere to go back to: the
            // slot is empty, not a disabled arrow.
            await expect(headerBack(page)).toHaveCount(0);

            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            const listUrl = page.url();
            // The list is one of the bar's screens: no history Back there.
            await expectNoHistoryBackOnBarScreen(page);

            // On a phone the list's drawer toggle keeps the slot: it is the
            // only way into the categories.
            await page.setViewportSize({ width: 375, height: 800 });
            await expect(
                page.getByTestId('context-drawer-toggle')
            ).toBeVisible();
            await expect(headerBack(page)).toBeHidden();

            // The account's search, off the bar's screens and without a Back
            // of its own (settings has one), gets the history fallback, which
            // returns to the list. The bar's field opens it with Enter (R3:
            // the global search left « ⋯ », Hugo, 29 Nov 2026 at 20:15).
            await page.setViewportSize({ width: widths[0], height: 800 });
            // Nothing typed: the list keeps its address, unfiltered.
            await fillWorkspaceSearch(page, '', { submit: true });
            await expect(page).toHaveURL(/\/workspace\/xtreams\/[^/]+\/search/);
            const searchUrl = page.url();
            await expectHistoryBack(page);
            await headerBack(page).click();
            await expect(page).toHaveURL(listUrl);
            await expectNoHistoryBackOnBarScreen(page);

            // Forward history is not offered; browser Forward still works and
            // brings the fallback back.
            await page.goForward();
            await expect(page).toHaveURL(searchUrl);
            await expectHistoryBack(page);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@electron @settings settings Back after a reload leads to the dashboard', async ({
        dataDir,
    }) => {
        const app = await launchElectronApp(dataDir);

        try {
            const page = app.mainWindow;
            await page.waitForURL(/\/workspace\/dashboard$/);
            await openSettings(page);

            // The reloaded document re-boots on the settings route; the
            // dashboard entry before it belongs to the old document.
            await reloadFromMainProcess(app);
            await expectRendererReloadedOnRoute(
                page,
                /\/workspace\/settings\/general$/
            );
            await expect(page.getByTestId('settings-container')).toBeVisible();

            // A section page leads back to the settings' summary (mock-up
            // reglages.html), which then leaves.
            await headerBack(page).click();
            await expect(page).toHaveURL(/\/workspace\/settings\/overview$/);
            await headerBack(page).click();
            await expect(page).toHaveURL(/\/workspace\/dashboard$/);
            // The dashboard replaced the settings entry: nothing in this
            // document precedes it, so the header offers no Back.
            await expect(headerBack(page)).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
        }
    });
});
