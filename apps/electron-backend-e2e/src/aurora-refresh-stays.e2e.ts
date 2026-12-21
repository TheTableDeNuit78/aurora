import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    defaultXtreamPortalName,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    isXtreamImportComplete,
    readXtreamImportState,
    xtreamPlaylistIdFromUrl,
} from './xtream-import-wait';
import { armEmptyWatch, readEmptyWatch } from './aurora-grid-gap-watch';

// ---------------------------------------------------------------------------
// « Rafraîchir » keeps its screen (T-1, found by the window-1 pass over
// TESTS.md on 19 Nov 2026 at 00:18: from Séries and from Direct, the refresh
// landed on Films). The button sits in the Films, Séries and Direct toolbars.
// Since C216 a (Hugo, 29 Nov 2026 at 20:52: « Donc le choix actualisé fait le
// A »), it updates the catalog in place (R5): no confirmation, nothing
// emptied, no route change — the cards stay on screen the whole time, and the
// imported types stay complete.
// ---------------------------------------------------------------------------

const SECTIONS = [
    {
        tab: 'movies',
        section: 'vod',
        refresh: 'catalog-refresh',
        cards: 'app-category-content-view app-grid-list mat-card',
    },
    {
        tab: 'series',
        section: 'series',
        refresh: 'catalog-refresh',
        cards: 'app-category-content-view app-grid-list mat-card',
    },
    {
        tab: 'live',
        section: 'live',
        refresh: 'live-refresh',
        cards: 'app-grid-list.live-all-items-grid mat-card',
    },
] as const;

/** `vod`, `series` or `live`, wherever the app's route sits in the page URL. */
function sectionOf(url: string): string {
    return /\/workspace\/xtreams\/[^/?#]+\/([^/?#]+)/.exec(url)?.[1] ?? '';
}

interface Watched {
    readonly sections: string[];
    readonly dialogs: number;
    readonly emptyGrid: number;
    /** What stood in the cards' place, at each sample without a card. */
    readonly instead: string[];
}

/** What the screen shows where its cards should be, named in a failure. */
const INSTEAD = {
    view: 'app-category-content-view',
    grid: 'app-grid-list',
    skeleton: '.grid-skeleton-card',
    notice: '.catalog-progress-notice',
    error: '.catalog-load-error',
    watchFilter: '.watch-filter-state',
} as const;

async function whatStandsInstead(page: Page): Promise<string> {
    const seen: string[] = [];
    for (const [name, selector] of Object.entries(INSTEAD)) {
        const count = await page.locator(selector).count();
        if (count > 0) seen.push(`${name}=${count}`);
    }
    return seen.join(' ') || 'nothing';
}

/**
 * What the page shows until the refresh button is idle again: its sections,
 * and how many samples had a dialog or no card at all.
 */
async function watchUntilIdle(
    page: Page,
    button: Locator,
    cards: Locator
): Promise<Watched> {
    const seen: Watched = {
        sections: [],
        dialogs: 0,
        emptyGrid: 0,
        instead: [],
    };
    let dialogs = 0;
    let emptyGrid = 0;
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
        seen.sections.push(sectionOf(page.url()));
        if ((await page.locator('mat-dialog-container').count()) > 0) {
            dialogs += 1;
        }
        if ((await cards.count()) === 0) {
            emptyGrid += 1;
            seen.instead.push(await whatStandsInstead(page));
            if (emptyGrid === 1) {
                await page.screenshot({
                    path: test.info().outputPath('grille-vide.png'),
                });
            }
        }
        if ((await button.getAttribute('aria-busy')) === 'false') {
            return {
                sections: seen.sections,
                dialogs,
                emptyGrid,
                instead: seen.instead,
            };
        }
        await page.waitForTimeout(50);
    }
    throw new Error(`refresh-still-busy: ${seen.sections.join(',')}`);
}

test.describe('Aurora: « Rafraîchir » keeps its screen', () => {
    test('refreshes from Films, Séries and Direct in place and stays on each', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        // Named in a failure: a read that failed empties its list.
        const errors: string[] = [];
        page.on('console', (message) => {
            if (message.type() === 'error') errors.push(message.text());
        });
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);

            for (const { tab, section, refresh, cards } of SECTIONS) {
                await page.getByTestId(`bar-tab-${tab}`).click();
                await expect
                    .poll(() => sectionOf(page.url()), { timeout: 30_000 })
                    .toBe(section);
                const grid = page.locator(cards);
                await expect(grid.first()).toBeVisible({ timeout: 30_000 });
                const playlistId = xtreamPlaylistIdFromUrl(page.url());
                expect(playlistId).not.toBeNull();

                const button = page.locator(`[data-test-id="${refresh}"]`);
                await expect(button).toBeEnabled();
                await armEmptyWatch(page, cards);
                await button.click();
                // `begin()` runs before the flow's first await: busy at once.
                const seen = await watchUntilIdle(page, button, grid);
                // The reload ends after the button is free: a gap lands then.
                await page.waitForTimeout(1_500);
                const gaps = await readEmptyWatch(page);

                expect(seen.dialogs).toBe(0);
                expect(
                    { samples: seen.emptyGrid, gaps: gaps.length },
                    [
                        `section: ${section}`,
                        `instead: ${seen.instead.join(' | ')}`,
                        `gaps: ${gaps.join(' | ')}`,
                        ...errors,
                    ].join('\n')
                ).toEqual({ samples: 0, gaps: 0 });
                expect([...new Set(seen.sections)]).toEqual([section]);
                await expect(
                    page.locator('.mat-mdc-snack-bar-label').last()
                ).toContainText(`${defaultXtreamPortalName} is up to date.`);
                // Nothing was deleted: the catalog reads complete, as at once.
                expect(
                    isXtreamImportComplete(
                        await readXtreamImportState(page, playlistId as string)
                    )
                ).toBe(true);
                expect(sectionOf(page.url())).toBe(section);
                await expect(grid.first()).toBeVisible();
                await page.screenshot({
                    path: test.info().outputPath(`rafraichir-${section}.png`),
                });
            }
        } finally {
            await closeElectronApp(app);
        }
    });
});
