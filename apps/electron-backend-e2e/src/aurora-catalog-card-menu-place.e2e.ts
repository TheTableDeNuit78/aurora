import { writeFileSync } from 'fs';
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

test.describe('Aurora: the card menu stays at the pointer near an edge (C83 B)', () => {
    test('opens at the pointer, and near an edge slides up or left just enough to fit', async ({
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
                            const pane = panel?.closest('.cdk-overlay-pane');
                            if (panel && pane) {
                                const box = pane.getBoundingClientRect();
                                const reading = {
                                    left: box.left,
                                    top: box.top,
                                    opacity: getComputedStyle(panel).opacity,
                                };
                                if (frame > (host.placeClickedAt ?? Infinity)) {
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
            await expect(rows).toHaveCount(6);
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

        try {
            await page.setViewportSize({ width: WIDTH, height: HEIGHT });
            await addXtreamPortal(page, {
                username: 'casse',
                password: 'casse',
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-movies').click();
            await expect(cards).toHaveCount(4, { timeout: 30_000 });

            const pointers = {
                middle: [700, 400],
                bottom: [700, 860],
                right: [1560, 400],
                corner: [1560, 860],
                // Where the menu just fits: Material keeps it at the pointer.
                justRight: [1385, 400],
                justBottom: [700, 675],
            } as const;
            const places: Record<string, Place> = {};
            for (const [name, [x, y]] of Object.entries(pointers)) {
                places[name] = await openAt(x, y);
            }

            // « Refine » left (C170 a, Hugo, 28 Nov 2026 at 21:35): no
            // other menu to place.
            await expect(page.locator('button.refine-action')).toHaveCount(0);

            writeFileSync(
                test.info().outputPath('places.json'),
                JSON.stringify({ pointers, places }, null, 2)
            );

            for (const [name, [x, y]] of Object.entries(pointers)) {
                const place = places[name];
                // Where the old menu went: at the pointer, slid back only
                // as far as the window asks.
                const left = Math.min(x, WIDTH - RIGHT_MARGIN - place.width);
                const top = Math.min(y, HEIGHT - BOTTOM_MARGIN - place.height);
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
            // Its six rows still fit as they did: 200 × 223 (C80 B).
            expect([places['corner'].width, places['corner'].height]).toEqual([
                200, 223,
            ]);
        } finally {
            await closeElectronApp(app);
        }
    });
});
