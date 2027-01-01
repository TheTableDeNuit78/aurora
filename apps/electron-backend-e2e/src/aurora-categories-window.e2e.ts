import type { Locator } from '@playwright/test';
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

// ---------------------------------------------------------------------------
// The « Catégories » button's window as the old Aurora's « Catégories à
// afficher » (Hugo, 24 Nov 2026 at 14:50; `notes/ecrans-ancien/films.md`
// § 2.5 and § 5.5): its frame, its words, its rows. IPTVnator's Save, Close,
// search and counts stay. The `prefixes` account has 16 categories, 4 of them
// « VOD » (`apps/xtream-mock-server/src/app/scenarios.ts`).
// ---------------------------------------------------------------------------

async function size(locator: Locator) {
    const found = await locator.boundingBox();
    expect(found).not.toBeNull();
    return found as NonNullable<typeof found>;
}

async function style(locator: Locator, name: string) {
    return locator.evaluate(
        (own, property) => getComputedStyle(own).getPropertyValue(property),
        name
    );
}

test.describe('Aurora: « Catégories à afficher »', () => {
    test("draws the old window and saves what's checked", async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'prefixes',
                password: 'prefixes',
            });
            await waitForXtreamWorkspaceReady(page);
            await openWorkspaceSection(page, 'Movies');
            const button = page.getByTestId('catalog-manage-categories');
            await button.click();
            const dialog = page.locator('mat-dialog-container').last();
            const rows = dialog.locator('.category-item');
            await expect(rows).toHaveCount(16, { timeout: 15_000 });
            // Its opening is over: the box rises 6px with its full width, so
            // only the end of the rise says it. Measured on the way, its
            // 738px read 738.00002.
            const surface = dialog.locator('.mat-mdc-dialog-surface');
            await expect(surface).toHaveCSS('transform', 'none');
            // The window has nothing to scroll under it: the dialog no longer
            // asks (dialog-size.ts).
            await expect
                .poll(() =>
                    page.evaluate(
                        () =>
                            document.documentElement.scrollHeight - innerHeight
                    )
                )
                .toBeLessThanOrEqual(0);

            // The frame: the old `.modalBox` and `.modalHead`.
            await expect
                .poll(async () => (await size(surface)).width)
                .toBe(480);
            expect(await style(surface, 'background-color')).toBe(
                'rgb(21, 21, 28)'
            );
            expect(await style(surface, 'border-top-color')).toBe(
                'rgb(36, 36, 46)'
            );
            expect(await style(surface, 'border-top-left-radius')).toBe('18px');
            expect(await style(surface, 'box-shadow')).toContain(
                'rgba(0, 0, 0, 0.6) 0px 18px 50px'
            );
            expect((await size(surface)).height).toBeLessThanOrEqual(
                900 * 0.82
            );
            const title = dialog.locator('.app-dialog__title');
            await expect(title).toHaveText('Categories to show');
            expect(await style(title, 'font-size')).toBe('15px');
            await expect(dialog.locator('.app-dialog__icon')).toHaveCount(0);

            // Its lines, in order, 9px apart.
            const lines = [
                dialog.locator('input[type="search"]'),
                dialog.locator('.header-actions'),
                dialog.locator('.category-hint'),
                dialog.locator('.categories-list'),
            ];
            for (let line = 1; line < lines.length; line++) {
                const above = await size(lines[line - 1]);
                const below = await size(lines[line]);
                expect(
                    Math.abs(below.y - (above.y + above.height) - 9)
                ).toBeLessThanOrEqual(1);
            }
            await expect(lines[0]).toHaveAttribute('placeholder', 'Filter…');
            const inner = (await size(surface)).width - 2 - 32;
            expect(
                Math.abs((await size(lines[0])).width - inner)
            ).toBeLessThanOrEqual(1);
            const shown = dialog.locator('.selection-info');
            await expect(shown).toHaveText('16/16 shown');
            await expect(dialog.locator('.bulk-actions button')).toHaveText([
                'All',
                'None',
            ]);
            await expect(lines[2]).toHaveText('Check what you want to see.');

            // Its rows: the old `label.check`, 13px of native box.
            expect(await style(rows.first(), 'font-size')).toBe('13px');
            expect((await size(rows.first())).height).toBe(29.5);
            const row = await size(rows.first());
            const check = await size(
                rows.first().locator('.mdc-checkbox__background')
            );
            expect(check.width).toBe(13);
            expect(
                Math.abs(check.y + check.height / 2 - row.y - row.height / 2)
            ).toBeLessThanOrEqual(0.5);
            await page.screenshot({
                path: test.info().outputPath('fenetre-categories.png'),
            });

            // A row's box, as before; the count follows.
            await rows.first().click();
            await expect(shown).toHaveText('15/16 shown');

            // IPTVnator's: « None » during a search touches the results only.
            await dialog.locator('input[type="search"]').fill('vod');
            await expect(rows).toHaveCount(4);
            await dialog
                .getByRole('button', { name: 'None', exact: true })
                .click();
            await expect(shown).toHaveText('11/16 shown');
            await dialog.locator('input[type="search"]').fill('zzzz');
            await expect(dialog.locator('.empty-message')).toHaveText(
                'No categories.'
            );
            await dialog
                .getByRole('button', { name: 'Save', exact: true })
                .click();
            await expect(dialog).toBeHidden();
            await expect(button).toHaveText(/Categories \(11\)$/, {
                timeout: 15_000,
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
