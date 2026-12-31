import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    restartElectronApp,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { readVisibleSidebarCategories } from './sidebar-categories.e2e-support';
import { openActiveAccount } from './support/open-active-account';
import {
    configureLiveFormat,
    expectLiveFormatPlaying,
    liveChannels,
} from './xtream-live-format.fixture';

// ---------------------------------------------------------------------------
// The old card's « Masquer ce titre » and its chip (C73 B, Hugo, 18 Nov 2026
// at 20:05; MediaCard.tsx:236-263, notes/ecrans-ancien/films.md § 2.2 point
// 10). A right click on a Films card offers it; the card leaves, a toast
// names it with « Annuler » for 6 s; hidden, the ghost chip « N titre(s)
// masqué(s) · réafficher » closes the toolbar, Series keeps its own list,
// and both outlive a restart.
// ---------------------------------------------------------------------------

/**
 * The old toast (`styles.css`: `.toastHost`, `.toast.success`, `.toastIcon`,
 * `.toastTitle`, `.toastMsg`, `.toastHint`, `.btn.small`, `.toastClose`).
 */
const OLD_TOAST = {
    fromRight: 18,
    fromBottom: 18,
    wideAtMost: true,
    radius: '9px',
    accent: '3px rgb(56, 209, 138)',
    edge: '1px',
    surface: 'rgb(21, 21, 28)',
    icon: '18px rgb(56, 209, 138)',
    title: '13.5px 600 rgb(238, 238, 242)',
    name: '12.5px 400 rgb(148, 148, 164)',
    hint: '12px 400 rgb(139, 139, 148)',
    undo: '13px 400 rgb(238, 238, 242)',
    // Padding inside the accent, the column 10px after the check, its lines
    // 3px apart, the undo as wide as the column and the cross at the top.
    iconFromAccent: 14,
    iconToWords: 10,
    gaps: [3, 3, 3],
    undoFillsColumn: true,
    closeOnTop: true,
};

function toastLook(toast: Locator) {
    return toast.evaluate((element) => {
        const part = (selector: string) =>
            element.querySelector(selector) as HTMLElement;
        const ink = (selector: string) => {
            const style = getComputedStyle(part(selector));
            return `${style.fontSize} ${style.fontWeight} ${style.color}`;
        };
        const surface = part('.mat-mdc-snackbar-surface');
        const box = surface.getBoundingClientRect();
        const style = getComputedStyle(surface);
        const icon = part('.hidden-toast__icon');
        const iconBox = icon.getBoundingClientRect();
        const body = part('.hidden-toast__body').getBoundingClientRect();
        const lines = Array.from(
            element.querySelectorAll('.hidden-toast__body > *')
        ).map((line) => line.getBoundingClientRect());
        const undo = part('.hidden-toast__undo').getBoundingClientRect();
        const close = part('.hidden-toast__close').getBoundingClientRect();
        return {
            fromRight: Math.round(innerWidth - box.right),
            fromBottom: Math.round(innerHeight - box.bottom),
            wideAtMost: box.width <= 380,
            radius: style.borderTopLeftRadius,
            accent: `${style.borderLeftWidth} ${style.borderLeftColor}`,
            edge: style.borderTopWidth,
            surface: style.backgroundColor,
            icon: `${Math.round(iconBox.width)}px ${getComputedStyle(icon).color}`,
            title: ink('.hidden-toast__title'),
            name: ink('.hidden-toast__name'),
            hint: ink('.hidden-toast__hint'),
            undo: ink('.hidden-toast__undo'),
            iconFromAccent: Math.round(iconBox.left - box.left - 3),
            iconToWords: Math.round(body.left - iconBox.right),
            gaps: lines
                .slice(1)
                .map((line, index) =>
                    Math.round(line.top - lines[index].bottom)
                ),
            undoFillsColumn: Math.abs(undo.width - body.width) < 1,
            closeOnTop: close.left >= body.right && close.bottom <= undo.top,
        };
    });
}

test.describe('Aurora: « Masquer ce titre » on the Films cards', () => {
    test('hides a card from its menu, undoes it from the toast, shows it again from the chip, then from Settings › General', async ({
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
            chip: page.getByTestId('catalog-hidden-titles'),
            hide: page.getByTestId('catalog-card-hide'),
            toast: page.locator('mat-snack-bar-container.app-toast'),
        });
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'casse',
                password: 'casse',
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-movies').click();
            let { cards, chip, hide, toast } = parts();
            await expect(cards).toHaveCount(4, { timeout: 30_000 });
            await expect(chip).toHaveCount(0);
            const name = (await cards.first().getAttribute('title')) ?? '';
            expect(name).not.toBe('');

            // The card's menu, at the pointer: one row, the old words.
            await cards.first().click({ button: 'right' });
            await expect(hide).toBeVisible();
            await expect(hide).toContainText('Hide this title');
            await expect(hide.locator('mat-icon')).toHaveAttribute(
                'data-mat-icon-name',
                'wifi_off'
            );
            // The picture once the menu has finished coming in (C80 B).
            await expect(page.locator('.mat-mdc-menu-panel')).toHaveCSS(
                'opacity',
                '1'
            );
            await page.screenshot({
                path: test.info().outputPath('films-menu-masquer.png'),
            });

            await hide.click();
            await expect(cards).toHaveCount(3);
            expect(
                await cards.evaluateAll((all) =>
                    all.map((card) => card.getAttribute('title'))
                )
            ).not.toContain(name);
            await expect(toast.locator('.hidden-toast__body > *')).toHaveText([
                'Hidden',
                name,
                'Settings ▸ General to see the list again.',
                'Undo',
            ]);
            await expect(chip).toContainText('1 hidden title(s) · show again');
            // In the old corner, drawn as the old toast.
            await expect.poll(() => toastLook(toast)).toEqual(OLD_TOAST);
            await page.screenshot({
                path: test.info().outputPath('films-titre-masque-toast.png'),
            });

            // « Annuler »: the card is back, and so the chip leaves.
            await toast.getByRole('button', { name: 'Undo' }).click();
            await expect(cards).toHaveCount(4);
            await expect(chip).toHaveCount(0);

            // Hidden again: the ghost chip closes the toolbar.
            await cards.first().click({ button: 'right' });
            await hide.click();
            await expect(cards).toHaveCount(3);
            await expect(chip.locator('mat-icon')).toHaveAttribute(
                'data-mat-icon-name',
                'wifi_off'
            );
            expect(
                await page
                    .getByTestId('catalog-merge-duplicates')
                    .evaluate((button) =>
                        button.nextElementSibling?.getAttribute('data-test-id')
                    )
            ).toBe('catalog-hidden-titles');
            await page.mouse.move(0, 0);
            await expect
                .poll(() =>
                    chip.evaluate((button) => {
                        const s = getComputedStyle(button);
                        return [
                            s.fontSize,
                            s.backgroundColor,
                            s.borderTopColor,
                        ];
                    })
                )
                .toEqual(['11.5px', 'rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)']);
            await expect(toast).toHaveCount(0, { timeout: 15_000 });
            await page.screenshot({
                path: test.info().outputPath('films-puce-reafficher.png'),
            });

            // Series keeps its own list: every series, no chip.
            await page.getByTestId('bar-tab-series').click();
            await expect(cards).toHaveCount(4, { timeout: 30_000 });
            await expect(chip).toHaveCount(0);

            // Still hidden after a restart.
            app = await restartElectronApp(app, dataDir);
            page = app.mainWindow;
            await openActiveAccount(page);
            await page.getByTestId('bar-tab-movies').click();
            ({ cards, chip, hide, toast } = parts());
            await expect(cards).toHaveCount(3, { timeout: 30_000 });

            // The chip shows them all again, then leaves.
            await chip.click();
            await expect(cards).toHaveCount(4);
            await expect(chip).toHaveCount(0);

            // C73 B 3/3: the toast says where the list is; Réglages ▸ Général lists
            // the title with its screen, and « Réafficher » brings it back.
            await test.step('the list in Settings › General', async () => {
                const name = (await cards.first().getAttribute('title')) ?? '';

                await cards.first().click({ button: 'right' });
                await page.getByTestId('catalog-card-hide').click();
                await expect(cards).toHaveCount(3);
                await expect(
                    page
                        .locator('mat-snack-bar-container.app-toast')
                        .locator('.hidden-toast__body > span')
                ).toHaveText([
                    'Hidden',
                    name,
                    'Settings ▸ General to see the list again.',
                ]);

                await openSettings(page);
                await openSettingsSection(page, 'general');
                const group = page.getByTestId('hidden-titles-setting');
                await group.scrollIntoViewIfNeeded();
                await expect(
                    group.getByTestId('hidden-titles-count')
                ).toHaveText('1 hidden title(s)');
                const row = group.getByTestId('hidden-title-row');
                await expect(row).toHaveCount(1);
                await expect(row.locator('.hidden-titles__family')).toHaveText(
                    'Movies'
                );
                await expect(row.locator('.hidden-titles__name')).toHaveText(
                    name
                );
                // The row stands out from its card (the old one did, a step
                // above), and its name is the size of the settings' text.
                expect(
                    await row.evaluate((li) => {
                        const card = li.closest(
                            '.settings-card'
                        ) as HTMLElement;
                        const title = li.querySelector(
                            '.hidden-titles__name'
                        ) as HTMLElement;
                        return [
                            getComputedStyle(li).backgroundColor ===
                                getComputedStyle(card).backgroundColor,
                            getComputedStyle(title).fontSize,
                        ];
                    })
                ).toEqual([false, '13px']);
                await page.screenshot({
                    path: test.info().outputPath('reglages-titres-masques.png'),
                });

                await row.getByTestId('hidden-title-show').click();
                await expect(row).toHaveCount(0);
                await expect(
                    group.getByTestId('hidden-titles-empty')
                ).toHaveText('No title is hidden.');

                await page.getByTestId('bar-tab-movies').click();
                await expect(cards).toHaveCount(4, { timeout: 30_000 });
                await expect(
                    page.getByTestId('catalog-hidden-titles')
                ).toHaveCount(0);
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});

// ---------------------------------------------------------------------------
// « Masquer cette chaîne » (C704 A, Hugo, 25 Dec 2026 at 21:51): a right click
// on a tile or a row of Direct hides the channel, all its versions at once.
// The `jumelles` portal files « CANAL+ HD » and « CANAL+ 4K » apart: one line.
// ---------------------------------------------------------------------------

type NextKeyWindow = Window & {
    __auroraNextKey?: MediaSessionActionHandler | null;
};

/** Keeps the handler the page gives ⏭: a real press reaches the machine. */
const watchNextKey = (page: Page) =>
    page.evaluate(() => {
        const session = navigator.mediaSession;
        const give = session.setActionHandler.bind(session);
        session.setActionHandler = (action, handler) => {
            give(action, handler);
            if (action === 'nexttrack')
                (window as NextKeyWindow).__auroraNextKey = handler;
        };
    });

const pressNextKey = (page: Page) =>
    page.evaluate(() => {
        const next = (window as NextKeyWindow).__auroraNextKey;
        if (!next) throw new Error('⏭ has no handler');
        next({ action: 'nexttrack' });
    });

/** How many channels each of the provider's categories says it has. */
const categoryCounts = async (page: Page) =>
    (await readVisibleSidebarCategories(page))
        .filter(({ id }) => /^\d+$/u.test(id))
        .map(({ itemCount }) => itemCount);

test.describe('Aurora: « Masquer cette chaîne » in Direct', () => {
    test('hides a channel with all its versions from its tile, undoes it, then from its row: the column, ⏭ and the guide go without it until Settings › General shows it again', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const tiles = page.locator(
            'app-grid-list.live-all-items-grid mat-card.grid-card--tile'
        );
        const rows = page.locator('app-channel-list-item');
        const menu = page.locator('.mat-mdc-menu-panel');
        const hide = page.getByRole('menuitem', { name: 'Hide this channel' });
        const toast = page.locator('mat-snack-bar-container.app-toast');
        const playing = page.locator('.epg-timeline__heading b').first();
        const picture = (name: string) =>
            page.screenshot({ path: test.info().outputPath(name) });
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            // The built-in player reads the provider's MPEG-TS itself.
            await configureLiveFormat(page, 'html5', 'ts');
            await addXtreamPortal(page, {
                username: 'jumelles',
                password: 'jumelles',
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-live').click();
            const canal = tiles.filter({ hasText: 'CANAL+' });
            await expect(tiles).toHaveCount(4, { timeout: 60_000 });
            await expect.poll(() => categoryCounts(page)).toEqual([3, 4]);

            await test.step('from its tile: one row at the pointer; its 4K, filed elsewhere, leaves with it, and « Undo » gives both back', async () => {
                const tile = await canal.boundingBox();
                await canal.click({
                    button: 'right',
                    position: { x: 40, y: 30 },
                });
                await expect(menu.getByRole('menuitem')).toHaveText([
                    'Hide this channel',
                ]);
                // The picture once the menu has finished coming in (C80 B).
                await expect(menu).toHaveCSS('opacity', '1');
                await picture('direct-masquer-chaine-menu.png');
                const at = await menu.boundingBox();
                expect(at?.x).toBeCloseTo((tile?.x ?? 0) + 40, -1);
                expect(at?.y).toBeCloseTo((tile?.y ?? 0) + 30, -1);

                await hide.click();
                await expect(tiles).toHaveCount(3);
                await expect(canal).toHaveCount(0);
                await expect.poll(() => categoryCounts(page)).toEqual([2, 3]);
                // The film's own toast; the name without its quality.
                await expect(
                    toast.locator('.hidden-toast__body > *')
                ).toHaveText([
                    'Hidden',
                    'FR - CANAL+',
                    'Settings ▸ General to see the list again.',
                    'Undo',
                ]);
                await picture('direct-masquer-chaine-toast.png');
                // Nothing played: a right click is no click.
                await expect(page.locator('app-web-player-view')).toHaveCount(
                    0
                );

                await toast.getByRole('button', { name: 'Undo' }).click();
                await expect(tiles).toHaveCount(4);
                await expect.poll(() => categoryCounts(page)).toEqual([3, 4]);
            });

            await test.step('from its row, under « Map EPG channel »: the column goes without it, and ⏭, which was to play it, plays the one after', async () => {
                await page
                    .locator(
                        'app-workspace-context-panel .category-item[data-category-id]:visible',
                        { hasText: 'News' }
                    )
                    .click();
                await expect(liveChannels(page)).toHaveCount(3);
                await watchNextKey(page);
                await liveChannels(page)
                    .filter({ hasText: 'TF1' })
                    .first()
                    .click();
                await expect(playing).toHaveText('FR - TF1', {
                    timeout: 30_000,
                });
                await expectLiveFormatPlaying(page, 'html5');
                await expect(rows).toContainText(['FRANCE 2', 'TF1', 'CANAL+']);

                await rows.last().click({ button: 'right' });
                await expect(menu.getByRole('menuitem')).toHaveText([
                    'Map EPG channel',
                    'Hide this channel',
                ]);
                await expect(menu).toHaveCSS('opacity', '1');
                await picture('direct-masquer-chaine-ligne.png');
                await hide.click();
                await expect(rows).toContainText(['FRANCE 2', 'TF1']);
                await expect(rows).toHaveCount(2);
                await expect(playing).toHaveText('FR - TF1');

                await pressNextKey(page);
                await expect(playing).toHaveText('FR - FRANCE 2', {
                    timeout: 30_000,
                });
            });

            await test.step('the guide lists the others alone', async () => {
                const shortcut = page.getByTestId('xtream-epg-guide');
                await expect(shortcut).toBeEnabled({ timeout: 30_000 });
                await shortcut.click();
                const guide = page.locator('app-epg-guide');
                await guide
                    .getByRole('button', { name: 'Display', exact: true })
                    .click();
                await page
                    .getByRole('menuitem', { name: /^Channels shown: / })
                    .click();
                await page
                    .getByRole('menuitemradio', {
                        name: 'All channels',
                        exact: true,
                    })
                    .click();
                const channels = guide.locator(
                    'app-epg-guide-row .epg-guide-row__channel'
                );
                await expect(channels).toHaveCount(3, { timeout: 30_000 });
                await expect(
                    guide.locator(
                        '.epg-guide-row__channel[aria-label*="CANAL+"]'
                    )
                ).toHaveCount(0);
                await page.keyboard.press('Escape');
            });

            await test.step('Settings › General lists it as Live, and « Show again » gives it back', async () => {
                await openSettings(page);
                const group = page.getByTestId('hidden-titles-setting');
                await group.scrollIntoViewIfNeeded();
                const row = group.getByTestId('hidden-title-row');
                await expect(row).toHaveCount(1);
                await expect(row.locator('.hidden-titles__family')).toHaveText(
                    'Live'
                );
                await expect(row.locator('.hidden-titles__name')).toHaveText(
                    'FR - CANAL+'
                );
                await picture('reglages-chaine-masquee.png');
                await row.getByTestId('hidden-title-show').click();
                await expect(row).toHaveCount(0);

                await page.getByTestId('bar-tab-live').click();
                await expect(
                    liveChannels(page).filter({ hasText: 'CANAL+' })
                ).toHaveCount(1, { timeout: 30_000 });
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
