import { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

/**
 * C110 1 (Hugo, 24 Nov 2026 at 13:47: « 1 oui »): a double-click on the
 * categories column's handle takes the column back to its first width and
 * keeps it, and the handle says so — the old Aurora's catalogue browser
 * (`CatalogBrowser.tsx:1446-1455`: 260px, « Glisser pour redimensionner ·
 * double-clic pour réinitialiser »). Films' column has its own width (260 by
 * default), which Direct's keeps in every state since 1.5 (24 Nov 2026), a
 * channel playing included: the old app's one width (direct.md:414-415).
 */

const HINT = 'Drag to resize · double-click to reset';

function renderedWidth(panel: Locator): Promise<number> {
    return panel.evaluate((el) => parseFloat(getComputedStyle(el).width));
}

function storedWidth(page: Page, key: string): Promise<string | null> {
    return page.evaluate((name) => localStorage.getItem(name), key);
}

/** A point on the handle inside the window (the column runs past its foot). */
async function handlePoint(
    page: Page,
    panel: Locator
): Promise<{ x: number; y: number }> {
    const handle = panel.locator(':scope > .resize-handle');
    await handle.scrollIntoViewIfNeeded();
    const box = await handle.boundingBox();
    if (!box) throw new Error('The panel has no resize handle');
    const bottom = (page.viewportSize()?.height ?? box.y + 40) - 20;
    return {
        x: Math.round(box.x + box.width / 2),
        y: Math.round(
            Math.max(box.y + 10, Math.min(box.y + box.height / 2, bottom))
        ),
    };
}

async function dragPanelTo(
    page: Page,
    panel: Locator,
    width: number
): Promise<void> {
    const { x, y } = await handlePoint(page, panel);
    const delta = width - (await renderedWidth(panel));
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + delta, y, { steps: 10 });
    await page.mouse.up();
}

async function doubleClickHandle(page: Page, panel: Locator): Promise<void> {
    const { x, y } = await handlePoint(page, panel);
    await page.mouse.dblclick(x, y);
}

test.describe('Aurora categories column: double-click to reset', () => {
    test('@electron takes the Films column back to 260px and keeps it', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        try {
            const page = app.mainWindow;
            await page.setViewportSize({ width: 1440, height: 900 });
            await addXtreamPortal(page);
            await openWorkspaceSection(page, 'Movies');
            await waitForXtreamWorkspaceReady(page);
            const column = page.locator('aside.context-panel--showcase');
            await expect(column).toBeVisible({ timeout: 30_000 });
            await expect(
                column.locator(':scope > .resize-handle')
            ).toHaveAttribute('title', HINT);

            await dragPanelTo(page, column, 420);
            await expect.poll(() => renderedWidth(column)).toBe(420);
            await expect
                .poll(() => storedWidth(page, 'catalog-categories-width'))
                .toBe('420');

            await doubleClickHandle(page, column);

            await expect.poll(() => renderedWidth(column)).toBe(260);
            await expect
                .poll(() => storedWidth(page, 'catalog-categories-width'))
                .toBe('260');
            // The other columns' shared width is not touched.
            expect(await storedWidth(page, 'sidebar-width')).toBeNull();
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@electron takes Direct’s column back to 260px, a channel playing', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        try {
            const page = app.mainWindow;
            await page.setViewportSize({ width: 1440, height: 900 });
            await addXtreamPortal(page);
            await openWorkspaceSection(page, 'Live TV');
            await waitForXtreamWorkspaceReady(page);
            // A category keeps Direct's tiles, and its column, until a
            // channel plays (C63 A): its first tile is played for the list.
            const category = page
                .locator(
                    'app-workspace-context-panel .category-item[data-category-id]'
                )
                .filter({ visible: true })
                .first();
            await expect(category).toBeVisible({ timeout: 20_000 });
            await category.click();
            const tile = page
                .locator('app-live-stream-layout mat-card.grid-card--tile')
                .first();
            await expect(tile).toBeVisible({ timeout: 20_000 });
            await tile.click();
            const plain = page.locator(
                'aside.context-panel--route:not(.context-panel--showcase)'
            );
            await expect(plain).toBeVisible({ timeout: 20_000 });
            await expect(
                plain.locator(':scope > .resize-handle')
            ).toHaveAttribute('title', HINT);

            await expect.poll(() => renderedWidth(plain)).toBe(260);

            await dragPanelTo(page, plain, 520);
            await expect.poll(() => renderedWidth(plain)).toBe(520);
            await expect
                .poll(() => storedWidth(page, 'catalog-categories-width'))
                .toBe('520');

            await doubleClickHandle(page, plain);

            await expect.poll(() => renderedWidth(plain)).toBe(260);
            await expect
                .poll(() => storedWidth(page, 'catalog-categories-width'))
                .toBe('260');
            // IPTVnator's shared width, the other routes', is not touched.
            expect(await storedWidth(page, 'sidebar-width')).toBeNull();
        } finally {
            await closeElectronApp(app);
        }
    });
});
