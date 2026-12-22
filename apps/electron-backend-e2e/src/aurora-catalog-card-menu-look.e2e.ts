import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// C80 B (Hugo, 19 Nov 2026 at 16:25): the card's right-click menu drawn as
// the old app's `.ctxMenu` (`notes/ecrans-ancien/fiche-film.md:98-108`,
// `bibliotheque.md:390-398`, `ContextMenu.tsx:1-84`): a 200px frame on the
// raised surface #15151c, its #24242e line, 9px corners, the deep shadow and
// 4px inside; 13px rows of 8px 10px, 9px corners, a 15px icon 9px before the
// words; #24242e under the mouse and on keyboard focus only (the old menu
// focused nothing when it opened); `fadeUp` in, gone at once. The page's
// only menu since « Refine » left (C170 a, Hugo, 28 Nov 2026 at 21:35).
// ---------------------------------------------------------------------------

const RAISED = 'rgb(21, 21, 28)';
const LINE = 'rgb(36, 36, 46)';
const HOVER = 'rgb(36, 36, 46)';
const TEXT = 'rgb(238, 238, 242)';
const NONE = 'rgba(0, 0, 0, 0)';

test.describe('Aurora: the card menu drawn as the old one (C80 B)', () => {
    test('draws the old frame and rows, lights them as the old one, and leaves the other menus alone', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const cards = page.locator(
            'app-grid-list.category-content-grid--showcase mat-card'
        );
        const panel = page.locator('.mat-mdc-menu-panel');
        const rows = panel.locator('[data-test-id]');
        const row = (name: string) => page.getByTestId(`catalog-card-${name}`);
        const backgrounds = () =>
            rows.evaluateAll((all) =>
                all.map((el) => getComputedStyle(el).backgroundColor)
            );
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'casse',
                password: 'casse',
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-movies').click();
            await expect(cards).toHaveCount(4, { timeout: 30_000 });

            await cards.first().click({ button: 'right' });
            await expect(row('hide')).toBeVisible();
            await expect(rows).toHaveCount(6);
            // The picture once it has finished coming in.
            await expect(panel).toHaveCSS('opacity', '1');
            await expect(panel).toHaveCSS('transform', 'none');
            await page.mouse.move(8, 890);
            await page.screenshot({
                path: test.info().outputPath('films-menu-carte-look.png'),
            });

            await expect(panel).toHaveClass(/\bcatalog-card-menu-panel\b/);
            expect(
                await panel.evaluate((el) => {
                    const frame = getComputedStyle(el);
                    const inside = getComputedStyle(
                        el.querySelector('.mat-mdc-menu-content') as Element
                    );
                    return {
                        minWidth: frame.minWidth,
                        background: frame.backgroundColor,
                        line: [
                            frame.borderTopWidth,
                            frame.borderTopStyle,
                            frame.borderTopColor,
                        ].join(' '),
                        corners: frame.borderTopLeftRadius,
                        shadow: frame.boxShadow,
                        inside: inside.padding,
                        motion: [
                            frame.animationDuration,
                            frame.animationTimingFunction,
                        ],
                    };
                })
            ).toEqual({
                minWidth: '200px',
                background: RAISED,
                line: `1px solid ${LINE}`,
                corners: '9px',
                shadow: 'rgba(0, 0, 0, 0.6) 0px 18px 50px 0px',
                inside: '4px',
                motion: ['0.13s', 'cubic-bezier(0.2, 0.7, 0.3, 1)'],
            });
            // The old `fadeUp`: from transparent, 6px lower.
            expect(
                await panel.evaluate((el) => {
                    const name = getComputedStyle(el).animationName;
                    for (const sheet of Array.from(document.styleSheets)) {
                        let list: CSSRuleList;
                        try {
                            list = sheet.cssRules;
                        } catch {
                            continue;
                        }
                        for (const rule of Array.from(list)) {
                            if (
                                rule instanceof CSSKeyframesRule &&
                                rule.name === name
                            ) {
                                return Array.from(rule.cssRules).map((f) => {
                                    const frame = f as CSSKeyframeRule;
                                    return [
                                        frame.keyText,
                                        frame.style.opacity,
                                        frame.style.transform,
                                    ];
                                });
                            }
                        }
                    }
                    return name;
                })
            ).toEqual([['0%', '0', 'translateY(6px)']]);

            // Each row: 13px words after a 15px icon, 9px apart, 8px 10px
            // inside, 9px corners, 35.5px high (19.5 + 16, as the old count).
            const looks = await rows.evaluateAll((all) =>
                all.map((el) => {
                    const item = getComputedStyle(el);
                    const icon = getComputedStyle(
                        el.querySelector('mat-icon') as Element
                    );
                    // The old body's `14px/1.5`, inherited by its buttons.
                    const words = getComputedStyle(
                        el.querySelector('.mat-mdc-menu-item-text') as Element
                    );
                    return {
                        display: `${item.display} ${item.alignItems}`,
                        inside: item.padding,
                        corners: item.borderTopLeftRadius,
                        words: `${item.fontSize} ${item.textAlign} ${item.color}`,
                        font: [
                            words.fontFamily.split(',')[0].trim(),
                            words.fontWeight,
                            words.fontSize,
                            words.lineHeight,
                        ],
                        height:
                            Math.round(el.getBoundingClientRect().height * 10) /
                            10,
                        icon: [
                            icon.width,
                            icon.height,
                            icon.fontSize,
                            icon.marginRight,
                            icon.color,
                        ],
                    };
                })
            );
            expect(looks).toHaveLength(6);
            for (const look of looks) {
                expect(look).toEqual({
                    display: 'flex center',
                    inside: '8px 10px',
                    corners: '9px',
                    words: `13px left ${TEXT}`,
                    font: ['"Familjen Grotesk"', '400', '13px', '19.5px'],
                    height: 35.5,
                    icon: ['15px', '15px', '15px', '9px', TEXT],
                });
            }

            // Opened by the mouse, nothing is lit, though the first row
            // still has the focus for the keyboard.
            await expect(row('open')).toBeFocused();
            expect(await backgrounds()).toEqual(Array(6).fill(NONE));
            // The keyboard lights the row it reaches.
            await page.keyboard.press('ArrowDown');
            await expect(row('favorite')).toBeFocused();
            await expect(row('favorite')).toHaveCSS('background-color', HOVER);
            await expect(row('open')).toHaveCSS('background-color', NONE);
            // The mouse lights the row under it.
            await row('copy-link').hover();
            await expect(row('copy-link')).toHaveCSS('background-color', HOVER);
            await expect(row('watched')).toHaveCSS('background-color', NONE);

            // Gone at once, as the old menu: its leaving takes 1ms, not
            // Material's 100ms fade after 25ms.
            await page.evaluate(() => {
                const el = document.querySelector(
                    '.catalog-card-menu-panel'
                ) as Element;
                (window as unknown as { leaving: Promise<string[]> }).leaving =
                    new Promise((resolve) => {
                        new MutationObserver((_, watch) => {
                            if (
                                !el.classList.contains(
                                    'mat-menu-panel-exit-animation'
                                )
                            ) {
                                return;
                            }
                            watch.disconnect();
                            const frame = getComputedStyle(el);
                            resolve([
                                frame.animationName,
                                frame.animationDuration,
                                frame.animationDelay,
                            ]);
                        }).observe(el, {
                            attributes: true,
                            attributeFilter: ['class'],
                        });
                    });
            });
            await page.mouse.move(8, 890);
            await page.keyboard.press('Escape');
            expect(
                await page.evaluate(
                    () =>
                        (window as unknown as { leaving: Promise<string[]> })
                            .leaving
                )
            ).toEqual(['_mat-menu-exit', '0.001s', '0s']);
            await expect(rows).toHaveCount(0);

            // « Refine » left (C170 a): its sort and watch status are the
            // toolbar's native lists, no other menu.
            await expect(page.locator('button.refine-action')).toHaveCount(0);
            await expect(
                page.locator('[data-test-id="catalog-sort-select"]')
            ).toBeVisible();
        } finally {
            await closeElectronApp(app);
        }
    });
});
