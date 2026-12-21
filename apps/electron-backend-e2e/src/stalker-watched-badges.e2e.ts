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

const BADGE = 'app-watched-badge .watched-badge';

test('@electron @stalker @persistence the watched badge follows SQLite marks and external-player progress events, and nothing hides', async ({
    dataDir,
}) => {
    test.setTimeout(120_000);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await addStalkerPortal(page, {
            name: 'Stalker watched badges',
            macAddress: '00:1A:79:AF:10:03',
        });
        const cards = page.locator('app-grid-list mat-card');
        await expect(cards.first()).toBeVisible();
        await expect(cards.first()).toHaveAttribute('aria-label', /\S/);
        const title = (await cards
            .first()
            .getAttribute('aria-label')) as string;
        const playlistId = new URL(page.url()).pathname.match(
            /stalker\/([^/]+)/
        )?.[1];
        expect(playlistId).toBeTruthy();
        // Nothing left to hide them with.
        await expect(page.locator('.refine-action')).toHaveCount(0);
        await expect(page.getByTestId('catalog-hide-watched')).toHaveCount(0);
        const card = page
            .locator('app-grid-list')
            .getByRole('button', { name: title, exact: true });
        await expect(card.locator(BADGE)).toHaveCount(0);

        await cards.first().click();
        const watched = page.locator('[data-testid="vod-watched-toggle"]');
        await expect(watched).toBeEnabled();
        await watched.click();
        await expect(watched).toHaveAttribute('aria-pressed', 'true');
        const positions = await page.evaluate(
            async (id) => window.electron.dbGetAllPlaybackPositions(id),
            playlistId as string
        );
        const marked = positions.find(
            (row) =>
                row.contentType === 'vod' &&
                row.positionSeconds >= (row.durationSeconds ?? Infinity)
        );
        expect(marked).toBeTruthy();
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

test('@electron @stalker @persistence refreshes the watched badge after marking and unmarking a favorite', async ({
    dataDir,
}) => {
    test.setTimeout(120_000);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await addStalkerPortal(page, {
            name: 'Stalker favorite watch changes',
            macAddress: '00:1A:79:AF:10:06',
        });
        const grid = page.locator('app-grid-list');
        const cards = grid.locator('mat-card');
        await expect(cards.first()).toBeVisible();
        // The title written under the poster: the card's name starts with it
        // (its rating follows), the Favorites cover is named by it alone.
        const shownTitle = cards.first().locator('.title');
        await expect(shownTitle).toHaveText(/\S/);
        const title = ((await shownTitle.textContent()) ?? '').trim();
        await cards.first().click();
        await page.getByRole('button', { name: 'Add to favorites' }).click();
        await expect(
            page.getByRole('button', { name: 'Remove from favorites' })
        ).toBeVisible();
        await page.getByTestId('workspace-header-back').click();

        for (const watched of [true, false]) {
            await openWorkspaceSection(page, 'Favorites');
            await page.getByRole('button', { name: titledName(title) }).click();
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
            const card = grid.getByRole('button', { name: titledName(title) });
            await expect(card).toHaveCount(1);
            await expect(card.locator(BADGE)).toHaveCount(watched ? 1 : 0);
        }
    } finally {
        await closeElectronApp(app);
    }
});
