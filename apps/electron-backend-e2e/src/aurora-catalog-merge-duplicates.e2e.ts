import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    restartElectronApp,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { openActiveAccount } from './support/open-active-account';

// ---------------------------------------------------------------------------
// The old toolbar's « Sans doublons » (C61 2 B, Hugo, 18 Nov 2026 at 12:55;
// notes/ecrans-ancien/films.md § 2.2 point 9). The `doublons` portal lists
// 6 films, 3 of them again as « FHD VOSTFR » copies: on, each title shows
// once; the choice is kept for Films alone, across a restart; off, every copy
// is back.
// ---------------------------------------------------------------------------

test.describe('Aurora: « Sans doublons » in the Films and Series toolbar', () => {
    test('shows each title once, kept for Films across a restart, and every copy again when off', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        let app = await launchElectronApp(dataDir);
        let page = app.mainWindow;
        const parts = () => ({
            cards: page.locator(
                'app-grid-list.category-content-grid--showcase mat-card'
            ),
            merge: page.getByTestId('catalog-merge-duplicates'),
            count: page.getByTestId('catalog-result-count'),
        });
        try {
            await addXtreamPortal(page, {
                username: 'doublons',
                password: 'doublons',
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-movies').click();
            let { cards, merge, count } = parts();
            await expect(cards).toHaveCount(9, { timeout: 30_000 });

            // Right after the size pill, off by default, the old words.
            await expect(merge).toHaveAttribute('aria-pressed', 'false');
            await expect(merge).toContainText('No duplicates');
            // The old pill's `sync` icon: lucide FolderSync (films.md:381).
            await expect(merge.locator('mat-icon')).toHaveAttribute(
                'data-mat-icon-name',
                'folder_sync'
            );
            expect(
                await page
                    .getByTestId('catalog-size-toggle')
                    .evaluate((pill) =>
                        pill.nextElementSibling?.getAttribute('data-test-id')
                    )
            ).toBe('catalog-merge-duplicates');

            await merge.click();
            await expect(merge).toHaveAttribute('aria-pressed', 'true');
            await expect(cards).toHaveCount(6);
            await expect(count).toContainText('6');

            // On, it wears the old `.btn.primary` (films.md § 5 bis): the
            // prism gradient at 160 %, its glow, no line; hovered, the
            // gradient slides to 100 % and the glow grows — never the grey
            // of an idle button's hover.
            const look = () =>
                merge.evaluate((button) => {
                    const s = getComputedStyle(button);
                    return {
                        image: s.backgroundImage,
                        size: s.backgroundSize,
                        position: s.backgroundPosition,
                        shadow: s.boxShadow,
                        line: s.borderTopColor,
                        ink: s.color,
                    };
                });
            await page.mouse.move(0, 0);
            await expect.poll(look).toEqual({
                image: 'linear-gradient(120deg, rgb(106, 92, 255) 0%, rgb(157, 92, 255) 48%, rgb(255, 108, 171) 100%)',
                size: '160% 160%',
                position: '0% 50%',
                shadow: 'rgba(124, 92, 255, 0.45) 0px 10px 30px -6px',
                line: 'rgba(0, 0, 0, 0)',
                ink: 'rgb(255, 255, 255)',
            });
            await merge.hover();
            await expect.poll(look).toMatchObject({
                image: 'linear-gradient(120deg, rgb(106, 92, 255) 0%, rgb(157, 92, 255) 48%, rgb(255, 108, 171) 100%)',
                position: '100% 50%',
                shadow: 'rgba(124, 92, 255, 0.45) 0px 12px 34px -6px',
                line: 'rgba(0, 0, 0, 0)',
            });
            await page.mouse.move(0, 0);

            // Series keeps its own choice: off.
            await page.getByTestId('bar-tab-series').click();
            await expect(merge).toHaveAttribute('aria-pressed', 'false');

            // Kept for Films, after a restart.
            app = await restartElectronApp(app, dataDir);
            page = app.mainWindow;
            await openActiveAccount(page);
            await page.getByTestId('bar-tab-movies').click();
            ({ cards, merge, count } = parts());
            await expect(merge).toHaveAttribute('aria-pressed', 'true', {
                timeout: 30_000,
            });
            await expect(cards).toHaveCount(6, { timeout: 30_000 });

            // Off: every copy is back.
            await merge.click();
            await expect(merge).toHaveAttribute('aria-pressed', 'false');
            await expect(cards).toHaveCount(9);
            await expect(count).toContainText('9');
        } finally {
            await closeElectronApp(app);
        }
    });
});
