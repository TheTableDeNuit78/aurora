import {
    addStalkerPortal,
    closeElectronApp,
    expect,
    expectPathname,
    launchElectronApp,
    openWorkspaceSection,
    test,
} from './electron-test-fixtures';
import { titledName } from './accessible-names';

// « Masquer les films vus » left with « Refine » (C170 a, Hugo, 28 Nov 2026 at
// 21:44): a watched Stalker movie stays in its catalog, and its watched badge
// tells it. Before: `stalker-hide-watched.e2e.ts`, which read the same marks
// through the cards it hid.

// « Watched », the pill of every account's card (the page is one since #3306).
const BADGE = '[data-test-id="grid-card-seen"]';

test('@electron @stalker @persistence the watched badge follows a favorite marked and unmarked, SQLite marks and external-player progress events, and nothing hides', async ({
    dataDir,
}) => {
    test.setTimeout(180_000);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await addStalkerPortal(page, {
            name: 'Stalker watched badges',
            macAddress: '00:1A:79:AF:10:06',
        });
        const cards = page.locator('app-grid-list mat-card');
        await expect(cards.first()).toBeVisible();

        const grid = page.locator('app-grid-list');
        // The title written under the poster: the card's name starts with it
        // (its rating follows), the Favorites cover is named by it alone.
        const shownTitle = cards.first().locator('.title');
        await expect(shownTitle).toHaveText(/\S/);
        const film = ((await shownTitle.textContent()) ?? '').trim();
        await cards.first().click();
        await page.getByRole('button', { name: 'Add to favorites' }).click();
        await expect(
            page.getByRole('button', { name: 'Remove from favorites' })
        ).toBeVisible();
        await page.getByTestId('workspace-header-back').click();

        for (const watched of [true, false]) {
            await openWorkspaceSection(page, 'Favorites');
            await page.getByRole('button', { name: titledName(film) }).click();
            const toggle = page.locator('[data-testid="vod-watched-toggle"]');
            await expect(toggle).toBeEnabled();
            await expect(toggle).toHaveAttribute(
                'aria-pressed',
                String(!watched)
            );
            await toggle.click();
            await expect(toggle).toHaveAttribute(
                'aria-pressed',
                String(watched)
            );
            await openWorkspaceSection(page, 'Movies');
            await expectPathname(page, /\/vod$/);
            const shown = grid.getByRole('button', { name: titledName(film) });
            await expect(shown).toHaveCount(1);
            await expect(shown.locator(BADGE)).toHaveCount(watched ? 1 : 0);
        }

        // The same film, unmarked, in its catalog.
        const playlistId = new URL(page.url()).pathname.match(
            /stalker\/([^/]+)/
        )?.[1];
        expect(playlistId).toBeTruthy();
        // Nothing left to hide them with.
        await expect(page.locator('.refine-action')).toHaveCount(0);
        await expect(page.getByTestId('catalog-hide-watched')).toHaveCount(0);
        const card = grid.getByRole('button', { name: titledName(film) });
        await expect(card).toHaveCount(1);
        await expect(card.locator(BADGE)).toHaveCount(0);

        await card.click();
        const watched = page.locator('[data-testid="vod-watched-toggle"]');
        await expect(watched).toBeEnabled();
        await watched.click();
        await expect(watched).toHaveAttribute('aria-pressed', 'true');
        // « Watched » shows at the click, the base follows.
        const readMarked = async () =>
            (
                await page.evaluate(
                    (id) => window.electron.dbGetAllPlaybackPositions(id),
                    playlistId as string
                )
            ).find(
                (row) =>
                    row.contentType === 'vod' &&
                    row.positionSeconds >= (row.durationSeconds ?? Infinity)
            );
        await expect.poll(readMarked).toBeTruthy();
        const marked = await readMarked();
        await page.getByTestId('workspace-header-back').click();
        await expect(card).toHaveCount(1);
        await expect(card.locator(BADGE)).toBeVisible();

        // Exercise the real main -> preload -> runtime bridge subscription used
        // by external players, while retaining the normal database save path.
        await app.electronApp.evaluate(({ BrowserWindow }, row) => {
            for (const window of BrowserWindow.getAllWindows()) {
                window.webContents.send('playback-position-update', {
                    ...row,
                    positionSeconds: 0,
                });
            }
        }, marked);
        await expect(card.locator(BADGE)).toHaveCount(0);
        await expect
            .poll(() =>
                page.evaluate(
                    async ({ id, contentId }) => {
                        const rows =
                            await window.electron.dbGetAllPlaybackPositions(id);
                        return rows.find(
                            (row) =>
                                row.contentType === 'vod' &&
                                row.contentXtreamId === contentId
                        )?.positionSeconds;
                    },
                    {
                        id: playlistId as string,
                        contentId: marked?.contentXtreamId,
                    }
                )
            )
            .toBe(0);
        await app.electronApp.evaluate(({ BrowserWindow }, row) => {
            for (const window of BrowserWindow.getAllWindows())
                window.webContents.send('playback-position-update', row);
        }, marked);
        await expect(card.locator(BADGE)).toBeVisible();
        await expect(card).toHaveCount(1);
    } finally {
        await closeElectronApp(app);
    }
});
