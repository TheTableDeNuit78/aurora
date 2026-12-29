import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import { openDownloads } from './workspace-bar.helpers';

// ---------------------------------------------------------------------------
// The old film card's menu (C75 A, Hugo, 19 Nov 2026 at 14:29; `films.md`
// § 3.2, `MediaCard.tsx:138-265`): « Ouvrir la fiche », the favourites,
// « Marquer comme vu », « Copier le lien du flux », « Télécharger », then
// « Masquer ce titre » (C73 B). Each row does what the app already does: the
// card's click, its star, the film page's watched toggle, the URL its player
// opens, and the film page's own download. The copy never reaches the
// machine's clipboard; the download goes to this test's folder.
// ---------------------------------------------------------------------------

async function vodDownloads(page: Page) {
    return page.evaluate(async () =>
        ((await window.electron?.downloadsGetList?.()) ?? [])
            .filter((row) => row.contentType === 'vod')
            .map((row) => ({ status: row.status, filePath: row.filePath }))
    );
}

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

// ---------------------------------------------------------------------------
// C83 B (Hugo, 19 Nov 2026 at 17:12): the old card menu opened at the pointer
// and, near an edge of the window, only slid up or left, just enough to fit
// (`ContextMenu.tsx:57-66`). Material turned it over instead, above or before
// the pointer. Read here where the menu is painted, frame after frame, for a
// right-click in the middle, near the bottom, near the right edge and in the
// corner. (« Refine », the page's other menu, left with C170 a.)
// C86 A (Hugo, 19 Nov 2026 at 17:50): it stops at the old menu's margins, on
// its real size, also where Material, which keeps none, left it at the pointer.
// ---------------------------------------------------------------------------

const WIDTH = 1600;
const HEIGHT = 900;
/** What the menu keeps from the right edge: the old `innerWidth − 220`. */
const RIGHT_MARGIN = 20;
/** And from the bottom edge (C86 A). */
const BOTTOM_MARGIN = 4;

interface Reading {
    readonly left: number;
    readonly top: number;
    readonly opacity: string;
}

interface Place {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
    /** Where the pane was after each frame painted since the right-click. */
    readonly frames: readonly Reading[];
    /**
     * Reads queued by a frame drawn before the right-click: one can land
     * between the menu's opening and Angular's next render, which always
     * runs before the next paint (its setTimeout / requestAnimationFrame
     * race), so what it sees was never on screen. Kept for the record.
     */
    readonly early: readonly Reading[];
}

type Watched = Window & {
    placeFrames?: Reading[];
    placeEarly?: Reading[];
    placeRafs?: number;
    placeClickedAt?: number;
    placeWatching?: boolean;
};

test.describe('Aurora: the old card menu on Films (C75 A), its look (C80 B) and its place (C83 B)', () => {
    test('opens, stars, marks, copies and downloads a film from its card menu, drawn as the old one, at the pointer even near an edge; the posters’ tags written small (D1)', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const cards = page.locator(
            'app-grid-list.category-content-grid--showcase mat-card'
        );
        const rows = page.locator('.mat-mdc-menu-panel [data-test-id]');
        const row = (name: string) => page.getByTestId(`catalog-card-${name}`);
        // A new toast replaces the last one; for a tick both are there.
        const toastSays = (text: string) =>
            expect(
                page.locator('mat-snack-bar-container.app-toast', {
                    hasText: text,
                })
            ).toBeVisible();
        // A row's click closes the menu; the next opens on a closed one.
        const menuOn = async (index = 0) => {
            await expect(rows).toHaveCount(0);
            await cards.nth(index).click({ button: 'right' });
            await expect(row('hide')).toBeVisible();
        };
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'casse',
                password: 'casse',
            });
            await waitForXtreamWorkspaceReady(page);

            // This test's folder, before anything downloads.
            const folder = join(dataDir, 'e2e-card-menu-downloads');
            mkdirSync(folder, { recursive: true });
            await openDownloads(page);
            await page.waitForURL(/\/workspace\/downloads(?:\?.*)?$/);
            await app.electronApp.evaluate(({ dialog }, target) => {
                dialog.showOpenDialog = async () =>
                    ({ canceled: false, filePaths: [target] }) as Awaited<
                        ReturnType<typeof dialog.showOpenDialog>
                    >;
            }, folder);
            await page.getByRole('button', { name: 'Change Folder' }).click();
            await expect(page.getByTestId('downloads-folder')).toContainText(
                'e2e-card-menu-downloads'
            );

            await page.getByTestId('bar-tab-movies').click();
            await expect(cards).toHaveCount(4, { timeout: 30_000 });

            // D1 (Aurora, 18 Nov 2026 at 14:06): "FR - The Prosecutor (2024) vostfr" had
            // no tag on its poster — 10 titles of Hugo's catalogue end so. The tags that
            // are never words read in any case; those that can be words ("hd", "multi")
            // stay capitals only. The `casse` portal closes its films with " vostfr",
            // " 4k hdr", " hd multi", and nothing.
            await test.step('tags « vostfr » and « 4k hdr », not « hd multi »', async () => {
                // A card is found by the title written under its poster: its tags
                // come after the title in the page (20 Nov 2026), so the card's
                // whole text no longer ends with the title's closing words.
                const titled = (words: RegExp) =>
                    page.locator('.title', { hasText: words });
                const cardTitled = (words: RegExp) =>
                    cards.filter({ has: titled(words) });
                // Each closing exists on exactly one card: a missing tag is then
                // the card's, not a filter that found nothing.
                for (const words of [
                    / vostfr\s*$/,
                    / 4k hdr\s*$/,
                    / hd multi\s*$/,
                ]) {
                    await expect(cardTitled(words)).toHaveCount(1);
                }
                const tagsOf = (words: RegExp) =>
                    cardTitled(words).locator(
                        '[data-test-id="grid-card-tags"] .grid-card-tag'
                    );
                await expect(tagsOf(/ vostfr\s*$/)).toHaveText(['VOSTFR']);
                await expect(tagsOf(/ 4k hdr\s*$/)).toHaveText(['4K', 'HDR']);
                await expect(tagsOf(/ hd multi\s*$/)).toHaveCount(0);
                await expect(
                    cards
                        .filter({
                            hasNot: titled(/ (vostfr|4k hdr|hd multi)\s*$/),
                        })
                        .locator('[data-test-id="grid-card-tags"]')
                ).toHaveCount(0);
            });

            await test.step('the menu drawn as the old one (C80 B)', async () => {
                const panel = page.locator('.mat-mdc-menu-panel');
                const backgrounds = () =>
                    rows.evaluateAll((all) =>
                        all.map((el) => getComputedStyle(el).backgroundColor)
                    );
                await cards.first().click({ button: 'right' });
                await expect(row('hide')).toBeVisible();
                await expect(rows).toHaveCount(7);
                // The picture once it has finished coming in.
                await expect(panel).toHaveCSS('opacity', '1');
                await expect(panel).toHaveCSS('transform', 'none');
                await page.mouse.move(8, 890);
                await page.screenshot({
                    path: test.info().outputPath('films-menu-carte-look.png'),
                });

                await expect(panel).toHaveClass(/\bcatalog-card-menu-panel\b/);
                await expect
                    .poll(() =>
                        panel.evaluate((el) => {
                            const frame = getComputedStyle(el);
                            const inside = getComputedStyle(
                                el.querySelector(
                                    '.mat-mdc-menu-content'
                                ) as Element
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
                    )
                    .toEqual({
                        minWidth: '200px',
                        background: RAISED,
                        line: `1px solid ${LINE}`,
                        corners: '9px',
                        shadow: 'rgba(0, 0, 0, 0.6) 0px 18px 50px 0px',
                        inside: '4px',
                        motion: ['0.13s', 'cubic-bezier(0.2, 0.7, 0.3, 1)'],
                    });
                // The old `fadeUp`: from transparent, 6px lower.
                await expect
                    .poll(() =>
                        panel.evaluate((el) => {
                            const name = getComputedStyle(el).animationName;
                            for (const sheet of Array.from(
                                document.styleSheets
                            )) {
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
                                        return Array.from(rule.cssRules).map(
                                            (f) => {
                                                const frame =
                                                    f as CSSKeyframeRule;
                                                return [
                                                    frame.keyText,
                                                    frame.style.opacity,
                                                    frame.style.transform,
                                                ];
                                            }
                                        );
                                    }
                                }
                            }
                            return name;
                        })
                    )
                    .toEqual([['0%', '0', 'translateY(6px)']]);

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
                            el.querySelector(
                                '.mat-mdc-menu-item-text'
                            ) as Element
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
                                Math.round(
                                    el.getBoundingClientRect().height * 10
                                ) / 10,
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
                expect(looks).toHaveLength(7);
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
                await expect.poll(backgrounds).toEqual(Array(7).fill(NONE));
                // The keyboard lights the row it reaches.
                await page.keyboard.press('ArrowDown');
                await expect(row('favorite')).toBeFocused();
                await expect(row('favorite')).toHaveCSS(
                    'background-color',
                    HOVER
                );
                await expect(row('open')).toHaveCSS('background-color', NONE);
                // The mouse lights the row under it.
                await row('copy-link').hover();
                await expect(row('copy-link')).toHaveCSS(
                    'background-color',
                    HOVER
                );
                await expect(row('watched')).toHaveCSS(
                    'background-color',
                    NONE
                );

                // Gone at once, as the old menu: its leaving takes no time,
                // not Material's 100ms fade after 25ms (styles.scss).
                await page.evaluate(() => {
                    const el = document.querySelector(
                        '.catalog-card-menu-panel'
                    ) as Element;
                    (
                        window as unknown as { leaving: Promise<string[]> }
                    ).leaving = new Promise((resolve) => {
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
                // read once: a promise, settled by the first frame of the leaving
                expect(
                    await page.evaluate(
                        () =>
                            (
                                window as unknown as {
                                    leaving: Promise<string[]>;
                                }
                            ).leaving
                    )
                ).toEqual(['_mat-menu-exit', '0s', '0s']);
                await expect(rows).toHaveCount(0);

                // « Refine » left (C170 a): its sort and watch status are the
                // toolbar's native lists, no other menu.
                await expect(page.locator('button.refine-action')).toHaveCount(
                    0
                );
                await expect(
                    page.locator('[data-test-id="catalog-sort-select"]')
                ).toBeVisible();
            });

            await test.step('the menu at the pointer, and near an edge slid just enough to fit (C83 B)', async () => {
                const panel = page.locator(
                    '.mat-mdc-menu-panel.catalog-card-menu-panel'
                );
                const rows = panel.locator('[data-test-id]');

                const openAt = async (x: number, y: number): Promise<Place> => {
                    await expect(rows).toHaveCount(0);
                    // After each paint (a frame, then a task), where the pane is.
                    await page.evaluate(() => {
                        const host = window as Watched;
                        host.placeFrames = [];
                        host.placeEarly = [];
                        host.placeRafs = 0;
                        host.placeClickedAt = Infinity;
                        host.placeWatching = true;
                        const watch = () => {
                            if (!host.placeWatching) return;
                            requestAnimationFrame(() => {
                                const frame = (host.placeRafs =
                                    (host.placeRafs ?? 0) + 1);
                                setTimeout(() => {
                                    const panel = document.querySelector(
                                        '.catalog-card-menu-panel'
                                    );
                                    const pane =
                                        panel?.closest('.cdk-overlay-pane');
                                    if (panel && pane) {
                                        const box =
                                            pane.getBoundingClientRect();
                                        const reading = {
                                            left: box.left,
                                            top: box.top,
                                            opacity:
                                                getComputedStyle(panel).opacity,
                                        };
                                        if (
                                            frame >
                                            (host.placeClickedAt ?? Infinity)
                                        ) {
                                            host.placeFrames?.push(reading);
                                        } else {
                                            host.placeEarly?.push(reading);
                                        }
                                    }
                                    watch();
                                });
                            });
                        };
                        watch();
                    });
                    // The grid reads the pointer from the event, as from the mouse
                    // (Playwright's own dispatchEvent drops it: the card's middle).
                    await cards.first().evaluate(
                        (card, [clientX, clientY]) => {
                            const host = window as Watched;
                            host.placeClickedAt = host.placeRafs ?? 0;
                            card.dispatchEvent(
                                new MouseEvent('contextmenu', {
                                    clientX,
                                    clientY,
                                    button: 2,
                                    bubbles: true,
                                    cancelable: true,
                                })
                            );
                        },
                        [x, y]
                    );
                    await expect(rows).toHaveCount(7);
                    await expect(panel).toHaveCSS('opacity', '1');
                    const place = await page.evaluate(() => {
                        const host = window as Watched;
                        host.placeWatching = false;
                        const pane = document
                            .querySelector('.catalog-card-menu-panel')
                            ?.closest('.cdk-overlay-pane') as Element;
                        const box = pane.getBoundingClientRect();
                        return {
                            left: box.left,
                            top: box.top,
                            width: box.width,
                            height: box.height,
                            frames: host.placeFrames ?? [],
                            early: host.placeEarly ?? [],
                        };
                    });
                    await page.keyboard.press('Escape');
                    await expect(rows).toHaveCount(0);
                    return place;
                };

                const pointers = {
                    middle: [700, 400],
                    bottom: [700, 860],
                    right: [1560, 400],
                    corner: [1560, 860],
                    // Where the menu just fits: Material keeps it at the pointer.
                    justRight: [1385, 400],
                    justBottom: [700, 640],
                } as const;
                const places: Record<string, Place> = {};
                for (const [name, [x, y]] of Object.entries(pointers)) {
                    places[name] = await openAt(x, y);
                }

                // « Refine » left (C170 a, Hugo, 28 Nov 2026 at 21:35): no
                // other menu to place.
                await expect(page.locator('button.refine-action')).toHaveCount(
                    0
                );

                writeFileSync(
                    test.info().outputPath('places.json'),
                    JSON.stringify({ pointers, places }, null, 2)
                );

                for (const [name, [x, y]] of Object.entries(pointers)) {
                    const place = places[name];
                    // Where the old menu went: at the pointer, slid back only
                    // as far as the window asks.
                    const left = Math.min(
                        x,
                        WIDTH - RIGHT_MARGIN - place.width
                    );
                    const top = Math.min(
                        y,
                        HEIGHT - BOTTOM_MARGIN - place.height
                    );
                    expect([name, place.left, place.top]).toEqual([
                        name,
                        left,
                        top,
                    ]);
                    // Never painted anywhere else on the way in.
                    expect(place.frames.length).toBeGreaterThan(0);
                    for (const frame of place.frames) {
                        expect([name, frame.left, frame.top]).toEqual([
                            name,
                            left,
                            top,
                        ]);
                    }
                }
                // Its rows still fit as the old six did (200 × 223, C80 B),
                // one more since his lists (idea 122): 35.5px.
                expect([
                    places['corner'].width,
                    places['corner'].height,
                ]).toEqual([200, 258.5]);
            });

            const card = cards.first();
            // The name written under its poster: the toasts below say it.
            const name = (await card.locator('.title').innerText()).trim();
            expect(name).not.toBe('');

            // The old menu: its six rows, its order, its words, its icons;
            // his lists (idea 122) come after the star.
            await card.click({ button: 'right' });
            await expect(row('hide')).toBeVisible();
            expect(
                await rows.evaluateAll((all) =>
                    all.map((el) => [
                        el.getAttribute('data-test-id'),
                        el
                            .querySelector('.mat-mdc-menu-item-text')
                            ?.textContent?.trim(),
                        el
                            .querySelector('mat-icon')
                            ?.getAttribute('data-mat-icon-name'),
                    ])
                )
            ).toEqual([
                ['catalog-card-open', 'Open details', 'chevron_right'],
                ['catalog-card-favorite', 'Add to favorites', 'star_border'],
                ['catalog-card-lists', 'Add to a list', 'bookmark_border'],
                ['catalog-card-watched', 'Mark as watched', 'check'],
                ['catalog-card-copy-link', 'Copy stream link', 'open_in_new'],
                ['catalog-card-download', 'Download', 'download'],
                ['catalog-card-hide', 'Hide this title', 'wifi_off'],
            ]);
            // C82 C: each icon is drawn by the registry (its lucide <svg>);
            // without it, it would stay empty, silently.
            await expect(rows.locator('mat-icon svg')).toHaveCount(7);
            // The picture once the menu has finished opening (130 ms, C80 B).
            const panel = page.locator('.mat-mdc-menu-panel');
            await expect(panel).not.toHaveClass(/mat-menu-panel-animating/);
            await expect(panel).toHaveCSS('opacity', '1');
            await page.screenshot({
                path: test.info().outputPath('films-menu-carte.png'),
            });

            // « Ouvrir la fiche »: the film's page, as a click opens it —
            // and nothing downloads on a plain open.
            // The film's page is `vod/:categoryId/:vodId`.
            const filmPage = /\/vod\/[^/?#]+\/(\d+)(?:[?#]|$)/;
            await row('open').click();
            await expect(page).toHaveURL(filmPage);
            const id = Number(filmPage.exec(page.url())?.[1]);
            expect(id).toBeGreaterThan(0);
            // The page's buttons carry `data-testid`, not this suite's id.
            await expect(
                page.locator('[data-testid="vod-download-start"]')
            ).toBeVisible({ timeout: 20_000 });
            expect(await vodDownloads(page)).toEqual([]);
            await page.goBack();
            await expect(cards).toHaveCount(4, { timeout: 30_000 });

            // The favourites: the card's own star follows, both ways.
            const star = cards.first().getByTestId('grid-card-fav');
            await expect(star).toHaveAttribute('aria-pressed', 'false');
            await menuOn();
            await row('favorite').click();
            await expect(star).toHaveAttribute('aria-pressed', 'true');
            await menuOn();
            await expect(row('favorite')).toContainText(
                'Remove from favorites'
            );
            await row('favorite').click();
            await expect(star).toHaveAttribute('aria-pressed', 'false');

            // « Marquer comme vu »: the film page's toggle, the card's name
            // in the toast, its « Vu » badge; then back again.
            const seen = cards.first().getByTestId('grid-card-seen');
            await expect(seen).toHaveCount(0);
            await menuOn();
            await row('watched').click();
            await toastSays(`Marked as watched: ${name}.`);
            await expect(seen).toBeVisible();
            await menuOn();
            await expect(row('watched')).toContainText('Mark as unwatched');
            await expect(row('watched').locator('mat-icon')).toHaveAttribute(
                'data-mat-icon-name',
                'check_circle_outline'
            );
            await row('watched').click();
            await toastSays(`Marked as unwatched: ${name}.`);
            await expect(seen).toHaveCount(0);

            // « Copier le lien du flux »: the URL the film's player opens,
            // with the provider's container (the old one wrote `.mp4`).
            const info = await (
                await request.get(
                    `${xtreamMockServer}/player_api.php?username=casse&password=casse&action=get_vod_info&vod_id=${id}`
                )
            ).json();
            const extension = info?.movie_data?.container_extension;
            expect(extension).toBeTruthy();
            await page.evaluate(() => {
                const host = window as unknown as { copied: string[] };
                host.copied = [];
                Object.defineProperty(navigator.clipboard, 'writeText', {
                    configurable: true,
                    value: async (text: string) => {
                        host.copied.push(text);
                    },
                });
            });
            await menuOn();
            await row('copy-link').click();
            await toastSays('Link copied.');
            expect(
                await page.evaluate(
                    () => (window as unknown as { copied: string[] }).copied
                )
            ).toEqual([
                `${xtreamMockServer}/movie/casse/casse/${id}.${extension}`,
            ]);

            // « Télécharger »: the film's page opens and downloads it once.
            await menuOn();
            await row('download').click();
            await expect(page).toHaveURL(
                new RegExp(`/vod/[^/?#]+/${id}(?:[?#]|$)`)
            );
            // Downloaded to its end: a refused film shows its progress for a
            // moment too, then its button comes back.
            await expect(
                page.locator('[data-testid="vod-download-done"]')
            ).toBeVisible({ timeout: 20_000 });
            const downloaded = await vodDownloads(page);
            expect(downloaded).toHaveLength(1);
            expect(downloaded[0].filePath?.startsWith(folder)).toBe(true);

            // Series: the film rows are gone, the others stay.
            await page.getByTestId('bar-tab-series').click();
            await expect(cards).toHaveCount(4, { timeout: 30_000 });
            await menuOn();
            expect(
                await rows.evaluateAll((all) =>
                    all.map((el) => el.getAttribute('data-test-id'))
                )
            ).toEqual([
                'catalog-card-open',
                'catalog-card-favorite',
                'catalog-card-lists',
                'catalog-card-hide',
            ]);
        } finally {
            await closeElectronApp(app);
        }
    });
});
