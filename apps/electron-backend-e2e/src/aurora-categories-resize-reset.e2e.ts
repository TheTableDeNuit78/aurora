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
    test('@electron takes Direct’s column back to 260px, a channel playing, then the Films one, and keeps it', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        try {
            const page = app.mainWindow;
            await page.setViewportSize({ width: 1440, height: 900 });
            await suivre(page); await addXtreamPortal(page); await viser(page);
            const dit = await dire(page, await openBarTab(page, 'Live TV', { timeout: 12_000 }).then(() => true, () => false), test.info().repeatEachIndex); if (dit) throw new Error(dit); if (dit === '') return;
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

            await test.step('the Films column, on the same key', async () => {
                await openWorkspaceSection(page, 'Movies');
                const column = page.locator('aside.context-panel--showcase');
                await expect(column).toBeVisible({ timeout: 30_000 });
                await expect(
                    column.locator(':scope > .resize-handle')
                ).toHaveAttribute('title', HINT);
                // Direct left it at its first width.
                await expect.poll(() => renderedWidth(column)).toBe(260);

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
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});

import { openBarTab } from './workspace-bar.helpers';

async function suivre(page: Page): Promise<void> {
    await page.evaluate(() => {
        const l: [number, string][] = [];
        (window as unknown as { __releve: unknown }).__releve = l;
        const note = (m: string) => l.push([performance.now(), m]);
        const fin = (u: string) => u.split(/[?]/)[0].split('/').pop() ?? '';
        const qui = (x: Element) =>
            x.closest?.('[data-rail-key]')?.getAttribute('data-rail-key') ??
            x.closest?.('[data-test-id]')?.getAttribute('data-test-id') ??
            (String(x.className || '') || x.tagName).slice(0, 30);
        for (const type of ['pointerdown', 'pointerup', 'click'])
            window.addEventListener(
                type,
                (e) =>
                    note(
                        type.replace('pointer', '') +
                            ':' +
                            qui(e.target as Element) +
                            '(retard ' +
                            Math.round(performance.now() - e.timeStamp) +
                            ')'
                    ),
                true
            );
        let etat = 'rien';
        const voir = () => {
            const n = document.querySelector('[data-test-id="aurora-loading-screen"]')
                ? 'ECRAN'
                : document.querySelector('.aurora-loading-placeholder')
                  ? 'CACHE'
                  : 'rien';
            if (n !== etat) note('couvre=' + (etat = n));
        };
        new MutationObserver(voir).observe(document, { childList: true, subtree: true });
        (window as unknown as { navigation: EventTarget }).navigation.addEventListener(
            'navigate',
            (e) => note('va=' + fin((e as unknown as { destination: { url: string } }).destination.url))
        );
    });
}

async function viser(page: Page): Promise<void> {
    await page.waitForFunction(
        (attente) => {
            const l = (window as unknown as { __releve: [number, string][] }).__releve;
            const vod = l.find(([, m]) => m === 'va=vod');
            return !!vod && performance.now() - vod[0] >= attente;
        },
        100 + Math.random() * 140,
        { polling: 5 }
    );
}

async function dire(page: Page, ouvert: boolean, tour: number): Promise<string> {
    const { texte, vole, appuis } = await page.evaluate(() => {
        const l = (window as unknown as { __releve: [number, string][] }).__releve;
        const vod = Math.max(0, l.findIndex(([, m]) => m === 'va=vod'));
        const suite = l.slice(vod);
        const zero = suite.find(([, m]) => m.startsWith('down:live'))?.[0] ?? performance.now();
        const clics = suite.filter(([, m]) => m.startsWith('click:'));
        return {
            appuis: suite.filter(([, m]) => m.startsWith('down:')).length,
            vole: clics.length > 0 && !clics.at(-1)?.[1].startsWith('click:live'),
            texte:
                suite
                    .map(([h, m]) => Math.round((h - zero) * 10) / 10 + ' ' + m)
                    .join(' ; ') +
                ' ; fin : ' +
                location.href.split(/[?]/)[0].split('/').pop() +
                ', allumé : ' +
                document.querySelector('a.bar-tab[aria-current="page"]')?.getAttribute('data-rail-key'),
        };
    });
    if (ouvert) return appuis > 1 ? 'REFAIT' + (tour < 5 ? ' ' + texte : '') : '';
    if (vole) return 'VOLE' + (tour < 15 ? ' ' + texte : '');
    return 'NON SUIVI ' + texte;
}
