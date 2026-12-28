import { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    bringCategoryIntoWindow,
    closeElectronApp,
    expect,
    launchElectronApp,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

/**
 * The old Aurora's categories column (C69 A, Hugo 18 Nov 2026 at 14:00;
 * `notes/ecrans-ancien/films.md` § 2.4, capture `125224.png`): a long list
 * grouped by its providers' prefixes under headers that fold, the names
 * without the prefix the header shows; and « Categories (N) », lit, once the
 * manage dialog masks some. The `prefixes` account names 16 categories of
 * each type so (`apps/xtream-mock-server/src/app/scenarios.ts`).
 */
const LOOSE = [
    'Nouveautés',
    'CINÉ - Classiques',
    'Documentaires',
    'SPORT: Football',
];
const GROUPED = [
    '4K 3',
    'Aventure',
    'Nature',
    'Espace',
    'FR 5',
    'Action',
    'Comédie',
    'Drame',
    'Enfants',
    'Policier',
    'VOD 4',
    'Drame',
    'Enfants',
    'Action',
    'Science-fiction',
];
/**
 * Direct's column: its group of 4K categories alone (« |4K| Aventure »,
 * « Nature », « Espace ») goes after the others — Hugo, 27 Nov 2026 at
 * 02:38: « tous les trucs 4K […] vont tout en bas ». Films and Series keep
 * theirs A to Z.
 */
const LIVE_GROUPED = [...GROUPED.slice(4), ...GROUPED.slice(0, 4)];

/**
 * The manage dialog's groups (C112, Hugo, 24 Nov 2026 at 16:00), each A to
 * Z — the dialog lists the categories as the database gives them, by name.
 */
const FR_NAMES = [
    'FR - Action',
    'FR - Comédie',
    'FR - Drame',
    'FR - Enfants',
    'FR - Policier',
];
const VOD_NAMES = [
    'VOD | Action',
    'VOD | Drame',
    'VOD | Enfants',
    'VOD | Science-fiction',
];
const FOUR_K_NAMES = ['|4K| Aventure', '|4K| Espace', '|4K| Nature'];
const UNTAGGED_NAMES = [
    'CINÉ - Classiques',
    'Documentaires',
    'Nouveautés',
    'SPORT: Football',
];

/**
 * The 4K badge of Direct (Hugo, 27 Nov 2026 at 12:45: « le badge 4K sur les
 * films, séries ou directs qui sont vraiment en 4K »; 12:52: « j'ai pas envie
 * de voir chaque flux »; 12:53: « Pas la page 4K, mais le badge 4K »): a
 * channel of a category whose name says 4K wears « 4K » after its name, on
 * its tile and on its row, as Films' cards do (8438b1069) — read on the
 * category's name, no stream opened. The `prefixes` account names three live
 * categories « |4K| … » of two channels each, named « <company> TV »
 * (`PREFIXED_CATEGORY_NAMES`, `live.generator.ts`).
 *
 * AURORA_E2E_SORTIE=<path> also writes <path>-4k-tuiles.png and
 * <path>-4k-rangees.png (the before/after captures shown to Hugo).
 */
const OUT = process.env['AURORA_E2E_SORTIE'];

/** Each group of the dialog: its head, « shown/all », its categories. */
async function readDialogGroups(
    dialog: Locator
): Promise<[string, string, string[]][]> {
    return dialog
        .locator('.category-tag-group')
        .evaluateAll((groups) =>
            groups.map((group): [string, string, string[]] => [
                group
                    .querySelector('.category-tag-head strong')
                    ?.textContent?.trim() ?? '',
                group
                    .querySelector('.category-tag-count')
                    ?.textContent?.trim() ?? '',
                Array.from(
                    group.querySelectorAll('.category-item .category-name')
                ).map((name) => name.textContent?.trim() ?? ''),
            ])
        );
}

function column(page: Page): Locator {
    return page.locator('app-workspace-context-panel');
}

function category(page: Page, name: string): Locator {
    return column(page).locator('.category-item', {
        has: page.locator('.nav-item-label', {
            hasText: new RegExp(`^\\s*${name}\\s*$`),
        }),
    });
}

async function capture(page: Page, name: string): Promise<void> {
    if (!OUT) return;
    // The page settled (the guide's programmes, the category's highlight),
    // so a « before » and an « after » show the same moment: with the badge,
    // nothing waits on its soft check (the first « after », 16:25, was taken
    // before the second channel's programme arrived).
    // eslint-disable-next-line playwright/no-wait-for-timeout -- only for a capture asked by hand (AURORA_E2E_SORTIE): nothing is judged on it
    await page.waitForTimeout(2_000);
    await page.screenshot({ path: `${OUT}-${name}.png` });
}

/** The column's lines as read: a header « PREFIX N », a category its name. */
async function readColumn(page: Page): Promise<string[]> {
    return column(page)
        .locator('.category-item .nav-item-label, .category-group__head')
        .evaluateAll((elements) =>
            elements.map((element) =>
                element.classList.contains('category-group__head')
                    ? [
                          element.querySelector('.category-group__name'),
                          element.querySelector('.category-group__count'),
                      ]
                          .map((part) => part?.textContent?.trim())
                          .join(' ')
                    : (element.textContent?.trim() ?? '')
            )
        );
}

function groupHead(page: Page, prefix: string): Locator {
    return column(page)
        .locator('.category-group__head')
        .filter({
            has: page.locator('.category-group__name', {
                hasText: new RegExp(`^${prefix}$`),
            }),
        });
}

/**
 * The page and the column on screen: whether each is turned to its end (up,
 * or `down`) and where the mouse turns it; whether the column's categories
 * all stand in it; how far the column's last category
 * is under the window, how far the page has risen, and how much further than
 * the column's rise it goes, in px.
 */
async function readEnds(page: Page, down: boolean) {
    return page.evaluate(async (down) => {
        // The column's rise is an animation: a scroll shows in the next frame.
        await new Promise((shown) =>
            requestAnimationFrame(() => requestAnimationFrame(shown))
        );
        const of = (selector: string) =>
            document.querySelector<HTMLElement>(selector)!;
        const grid = of('app-grid-list');
        const list = of('app-workspace-context-category-view');
        const range = grid.scrollHeight - grid.clientHeight;
        const isAtEnd = (box: HTMLElement) =>
            down
                ? box.scrollHeight - box.clientHeight - box.scrollTop <= 1
                : box.scrollTop <= 1;
        const bar = parseFloat(
            getComputedStyle(grid).getPropertyValue('--workspace-bar-band')
        );
        const lead = of('[data-test-id="catalog-showcase-lead"]');
        const lines = list.querySelectorAll('.category-item');
        const last = lines[lines.length - 1];
        return {
            page: {
                ended: isAtEnd(grid),
                x: innerWidth * 0.75,
                y: innerHeight / 2,
            },
            column: {
                ended: isAtEnd(list),
                x: list.getBoundingClientRect().left + 40,
                y: innerHeight - 20,
            },
            under: last.getBoundingClientRect().bottom - innerHeight,
            whole: list.scrollHeight <= list.clientHeight,
            risen: grid.scrollTop,
            spare: Math.round(range - (lead.offsetHeight - bar)),
        };
    }, down);
}

/** The page then the column, or one of them, turned to their ends. */
async function turnToEnds(
    page: Page,
    notch: number,
    boxes: readonly ('page' | 'column')[] = ['page', 'column']
) {
    const read = () => readEnds(page, notch > 0);
    await expect
        .poll(async () => {
            const at = await read();
            for (const box of boxes) {
                await page.mouse.move(at[box].x, at[box].y);
                await page.mouse.wheel(0, notch);
            }
            const turned = await read();
            return boxes.filter((box) => !turned[box].ended);
        })
        .toEqual([]);
    return read();
}

test.describe("Electron Xtream: the old column's prefix groups", () => {
    test('groups Films by prefix, folds a group, opens a grouped category and lights « Categories (N) »; Series and Direct the same way, its 4K channels wearing « 4K »', async ({
        dataDir,
        request,
    }) => {
        test.slow();
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await addXtreamPortal(page, {
                username: 'prefixes',
                password: 'prefixes',
            });
            await waitForXtreamWorkspaceReady(page);
            await openWorkspaceSection(page, 'Movies');
            await expect(
                column(page).locator('.category-group__head')
            ).toHaveCount(3, { timeout: 30_000 });
            await expect
                .poll(() => readColumn(page))
                .toEqual([...LOOSE, ...GROUPED]);
            const fr = groupHead(page, 'FR');
            await expect(fr).toHaveAttribute('aria-expanded', 'true');
            await expect(fr).toHaveAttribute('title', 'FR — 5 categories');
            const policier = column(page).locator('.category-item', {
                hasText: 'Policier',
            });
            await expect(policier).toHaveAttribute('title', 'FR - Policier');

            // Folded, its categories leave; unfolded, they come back.
            await bringCategoryIntoWindow(page, groupHead(page, 'VOD'));
            await fr.click();
            await expect(fr).toHaveAttribute('aria-expanded', 'false');
            await expect(policier).toHaveCount(0);
            await fr.click();
            await expect(policier).toHaveCount(1);

            // A grouped category opens as any other.
            const fiction = column(page).locator('.category-item', {
                hasText: 'Science-fiction',
            });
            await bringCategoryIntoWindow(page, fiction);
            await fiction.click();
            await expect(fiction).toHaveAttribute('aria-current', 'true');

            // Its two films do not fill the page, and the column rises with
            // the page alone: its last categories stayed under the window's
            // foot, out of reach. The page goes as far as the column, no more.
            await expect(page.locator('app-grid-list mat-card')).toHaveCount(2);

            // The mouse on the column alone: its last category comes above
            // the window's foot, the showcase still there. The old column
            // stood in its page, which took over the wheel at its end.
            await turnToEnds(page, -2_000);
            const alone = await turnToEnds(page, 2_000, ['column']);
            await page.screenshot({
                path: test.info().outputPath('colonne-molette-seule.png'),
            });
            expect(alone.under).toBeLessThan(1);
            expect(alone.risen).toBe(0);

            // The page turned then: the column rises, and its lines come back
            // to the window's foot, no lower; or they all stand there.
            await turnToEnds(page, 2_000, ['page']);
            const gap = async () => {
                const { whole, under } = await readEnds(page, true);
                return whole ? 0 : Math.abs(under);
            };
            await expect.poll(gap).toBeLessThan(1);

            // Tab goes to the last one in sight too.
            await turnToEnds(page, -2_000);
            await fiction.focus();
            await page.keyboard.press('Shift+Tab');
            await page.keyboard.press('Tab');
            await expect(fiction).toBeFocused();
            const under = () =>
                fiction.evaluate(
                    (line) => line.getBoundingClientRect().bottom - innerHeight
                );
            await expect.poll(under).toBeLessThan(1);

            await turnToEnds(page, -2_000);
            const turned = await turnToEnds(page, 2_000);
            await page.screenshot({
                path: test.info().outputPath('petite-categorie-en-bas.png'),
            });
            expect(turned.under).toBeLessThan(1);
            expect(Math.abs(turned.spare)).toBeLessThanOrEqual(1);

            // Back from a screen without the column, it is built again at the
            // top, its category chosen, then goes down with the showcase's
            // height: the chosen one stayed under the window's foot.
            await turnToEnds(page, -2_000);
            await page.getByTestId('bar-tab-home').click();
            await expect(fiction).toHaveCount(0);
            await page.goBack();
            await expect(fiction).toHaveAttribute('aria-current', 'true');
            // Down for good, the showcase there: two looks alike.
            let before = '';
            await expect
                .poll(async () => {
                    const { bottom, line } = await fiction.evaluate((line) => ({
                        bottom:
                            line
                                .closest('app-workspace-context-category-view')!
                                .getBoundingClientRect().bottom - innerHeight,
                        line: line.getBoundingClientRect().bottom,
                    }));
                    const now = `${bottom} ${line}`;
                    const still = now === before;
                    before = now;
                    return still && bottom > 100;
                })
                .toBe(true);
            await page.screenshot({
                path: test.info().outputPath('retour-categorie-choisie.png'),
            });
            const off = async () => Math.abs(await under());
            await expect.poll(off).toBeLessThan(1);

            // No network: the page starts under the notice, its column with
            // it (DEFAUT-FILMS-SANS-VITRINE-PORTAIL-MUET-F7); the column rises
            // up to the notice, its last category still in sight.
            const noticed = page.locator('.catalog-showcase--noticed');
            await page.context().setOffline(true);
            await expect(noticed).toHaveCount(1);
            const cut = await turnToEnds(page, 2_000);
            await page.screenshot({
                path: test.info().outputPath('sans-internet-en-bas.png'),
            });
            expect(cut.under).toBeLessThan(1);
            expect(Math.abs(cut.spare)).toBeLessThanOrEqual(1);
            const offNotice = () =>
                page.evaluate(() => {
                    const box = (selector: string) =>
                        document
                            .querySelector(selector)!
                            .getBoundingClientRect();
                    const foot = box(
                        'app-workspace-shell-offline-banner'
                    ).bottom;
                    return Math.max(
                        Math.abs(box('app-grid-list').top - foot),
                        Math.abs(
                            box('app-workspace-shell-context-sidebar').top -
                                foot
                        )
                    );
                });
            await expect.poll(offNotice).toBeLessThanOrEqual(1);
            // The column first, while it stands under the mouse: with the page
            // back at its top, it starts lower by the notice.
            await turnToEnds(page, -2_000, ['column']);
            await turnToEnds(page, -2_000, ['page']);
            await page.context().setOffline(false);
            await expect(noticed).toHaveCount(0);

            // Nothing masked: « Categories », unlit.
            const categories = page.getByTestId('catalog-manage-categories');
            await expect(categories).toHaveText(/Categories$/);
            await expect(categories).not.toHaveClass(/\bis-on\b/);

            // One masked in the manage dialog: « Categories (15) », lit.
            await categories.click();
            const dialog = page.locator('mat-dialog-container').last();
            await expect(dialog.locator('.category-item').first()).toBeVisible({
                timeout: 15_000,
            });

            // C112: the dialog lists them by their tag, the fullest first, a
            // tag used once (CINÉ, SPORT) with the untagged, last.
            await expect
                .poll(() => readDialogGroups(dialog))
                .toEqual([
                    ['FR', '5/5', FR_NAMES],
                    ['VOD', '4/4', VOD_NAMES],
                    ['4K', '3/3', FOUR_K_NAMES],
                    ['OTHERS', '4/4', UNTAGGED_NAMES],
                ]);
            // A group's box clears the whole group, then shows it again.
            const vod = dialog
                .locator('.category-tag-group')
                .nth(1)
                .locator('.category-tag-head mat-checkbox input');
            await vod.uncheck();
            await expect
                .poll(async () => (await readDialogGroups(dialog))[1])
                .toEqual(['VOD', '0/4', VOD_NAMES]);
            await vod.check();
            await expect
                .poll(async () => (await readDialogGroups(dialog))[1])
                .toEqual(['VOD', '4/4', VOD_NAMES]);
            await page.screenshot({
                path: test.info().outputPath('categories-par-etiquette.png'),
            });

            await dialog.locator('input[type="search"]').fill('FR - Policier');
            const checkbox = dialog
                .locator('.category-item', { hasText: 'FR - Policier' })
                .locator('mat-checkbox input');
            await checkbox.uncheck();
            await expect(checkbox).not.toBeChecked();
            await dialog
                .getByRole('button', { name: 'Save', exact: true })
                .click();
            await expect(dialog).toBeHidden();

            await expect(categories).toHaveText(/Categories \(15\)$/, {
                timeout: 15_000,
            });
            await expect(categories).toHaveClass(/\bis-on\b/);
            await expect(groupHead(page, 'FR')).toHaveAttribute(
                'title',
                'FR — 4 categories'
            );
            await expect(policier).toHaveCount(0);

            // Series groups its own list, nothing masked there.
            await openWorkspaceSection(page, 'Series');
            await expect
                .poll(() => readColumn(page), { timeout: 30_000 })
                .toEqual([...LOOSE, ...GROUPED]);
            await expect(
                page.getByTestId('catalog-manage-categories')
            ).not.toHaveClass(/\bis-on\b/);

            await test.step('groups the channels of Direct the same way', async () => {
                await openWorkspaceSection(page, 'Live TV');
                await expect
                    .poll(() => readColumn(page), { timeout: 30_000 })
                    .toEqual([...LOOSE, ...LIVE_GROUPED]);
                await expect(
                    page.getByTestId('live-manage-categories')
                ).not.toHaveClass(/\bis-on\b/);
            });

            await test.step('a channel of a 4K category wears « 4K » on its tile and its row, the others none', async () => {
                const grid = page.locator('#live-channel-tiles');
                const cards = grid.locator('mat-card');
                const badges = grid.getByTestId('channel-tile-4k');

                // « |4K| Aventure »: both its channels wear the badge, after
                // their name, on the name's line. Soft: the captures are taken
                // with or without it (the « before » shown to Hugo).
                await category(page, 'Aventure').click();
                await expect(cards).toHaveCount(2, { timeout: 30_000 });
                await expect.soft(badges).toHaveCount(2);
                await capture(page, '4k-tuiles');
                if ((await badges.count()) > 0) {
                    await expect(badges.first()).toHaveText('4K');
                    await expect(badges.first()).toBeVisible();
                    const title = await cards
                        .first()
                        .getByTestId('channel-tile-title')
                        .boundingBox();
                    const badge = await badges.first().boundingBox();
                    expect(title && badge).toBeTruthy();
                    if (title && badge) {
                        expect(badge.x).toBeGreaterThanOrEqual(
                            title.x + title.width
                        );
                        expect(
                            Math.abs(
                                badge.y +
                                    badge.height / 2 -
                                    (title.y + title.height / 2)
                            )
                        ).toBeLessThan(6);
                    }
                }
                // Read as written: the name, then « 4K ».
                await expect
                    .soft(cards.first())
                    .toHaveAttribute('aria-label', /^\S.* TV 4K(, .*)?$/);

                // A category that does not say 4K: no badge.
                await category(page, 'Nouveautés').click();
                await expect(cards).toHaveCount(2, { timeout: 30_000 });
                await expect(badges).toHaveCount(0);

                // The list view: the same badge on the rows of a 4K category.
                await page.getByTestId('live-view-list').click();
                await category(page, 'Espace').click();
                await expect(
                    grid.locator('mat-card.grid-card--row')
                ).toHaveCount(2, { timeout: 30_000 });
                await expect
                    .soft(grid.getByTestId('channel-row-4k'))
                    .toHaveCount(2);
                await capture(page, '4k-rangees');
                await expect
                    .soft(grid.getByTestId('channel-row-4k').first())
                    .toHaveText('4K');
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
