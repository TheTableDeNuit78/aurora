import type { APIRequestContext, Page } from '@playwright/test';
import {
    addXtreamPortal,
    channelItemByTitle,
    clickCategoryByNameExact,
    closeElectronApp,
    expect,
    launchElectronApp,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { noonTimezone } from './epg-guide.helpers';
import {
    fetchXtreamEpgFixture,
    fetchXtreamLiveFixture,
} from './portal-mock-fixtures';

// ---------------------------------------------------------------------------
// #19 of window 5 (seen in the app on 20 Nov 2026 at 22:22, case « Guide »):
// a programme begun before the visible part of the lane kept its title at
// its own start, under the opaque channel column — France 3's « 50 ans de
// "Numéro un" », its chip at x=80, its title at x=90, the column to x=210.
// The validated maquette puts the words at the window's edge with « ‹ »
// before the hours (`notes/maquettes-validees/guide-tv.html:289`,
// « ‹ 20:00 – 20:45 »). Now the title and the hours slide together beside
// the column, inside their chip, and « ‹ » shows on a programme begun before
// the visible lane. The guide puts them there when its rows move, exactly where
// the browser holds them after a step sideways (5-GUIDE-MOLETTE-PAS-MESUREE-F4).
//
// #18 of window 4 (seen in the app on 21 Nov 2026 at 02:39, with the real
// provider): a programme nearly over — less of its chip left beside the
// column than its words — had them pushed back under the column again
// (France 5's « C à vous » read « vous »). They stay beside the column and
// the chip cuts them, as close to its edge as its replay button.
//
// 5-GUIDE-COMPACTES-TITRE-HORS-DE-VUE-F8 (seen in the app on 25 Dec 2026 at
// 13:07, « Lignes compactes », 6TER): centred in its chip, the title of a long
// programme was nowhere when that middle lay past the window's right edge. The
// words stay before that edge too.
// ---------------------------------------------------------------------------

const credentials = { username: 'epg', password: 'epg' };

/**
 * How far the chosen chip's start goes under the channel column. Comfortable
 * rows set their words at the chip's start: 100px is enough to hide them.
 * Compact rows centre them in the chip (IPTVnator's own, `7d1503fd3`: a row
 * chip that keeps `justify-content: center`): half the chip puts their
 * centred place under the column.
 */
const hiddenFor = (density: 'comfortable' | 'compact', width: number) =>
    density === 'comfortable' ? 100 : Math.round(width / 2);

interface Box {
    readonly left: number;
    readonly right: number;
}

interface CutLook {
    readonly column: number;
    /** Where the visible lane ends, its scrollbar aside. */
    readonly end: number;
    readonly block: Box;
    readonly title: Box;
    /** From its chip's start: rounded once, a chip rarely starts on a whole px. */
    readonly titleInChip: number;
    readonly time: Box;
    readonly marker: string;
}

/**
 * Picks the widest programme of the first rows, scrolls the lane so its start
 * hides under the channel column (hiddenFor), and names it by its row and
 * title so a re-render does not lose it.
 */
async function cutWidestProgramme(
    page: Page,
    density: 'comfortable' | 'compact',
    hiddenPx?: number
) {
    const widest = await page.evaluate(() =>
        Math.max(
            ...[...document.querySelectorAll<HTMLElement>('app-epg-guide-row')]
                .slice(0, 6)
                .flatMap((row) => [
                    ...row.querySelectorAll<HTMLElement>(
                        '.epg-guide-row__block[data-tier="wide"]'
                    ),
                ])
                .map((block) => block.getBoundingClientRect().width)
        )
    );
    const hidden = hiddenPx ?? hiddenFor(density, widest);
    const chosen = await page.evaluate((hidden) => {
        const viewport = document.querySelector(
            '.epg-guide__viewport'
        ) as HTMLElement;
        const rows = [
            ...document.querySelectorAll<HTMLElement>('app-epg-guide-row'),
        ].slice(0, 6);
        let best: { row: number; title: string; width: number } | null = null;
        rows.forEach((row, index) => {
            for (const block of row.querySelectorAll<HTMLElement>(
                '.epg-guide-row__block[data-tier="wide"]'
            )) {
                const width = block.getBoundingClientRect().width;
                if (!best || width > best.width) {
                    best = {
                        row: index,
                        title: block.getAttribute('aria-label') ?? '',
                        width,
                    };
                }
            }
        });
        if (!best) {
            throw new Error('no wide programme in the first rows');
        }
        const chosen = best as { row: number; title: string; width: number };
        const row = rows[chosen.row];
        const block = [
            ...row.querySelectorAll<HTMLElement>('.epg-guide-row__block'),
        ].find(
            (element) => element.getAttribute('aria-label') === chosen.title
        );
        const column = row
            .querySelector('.epg-guide-row__channel-cell')
            ?.getBoundingClientRect().right;
        if (!block || column === undefined) {
            throw new Error('the chosen programme or its column is gone');
        }
        viewport.scrollTo({
            left:
                viewport.scrollLeft +
                block.getBoundingClientRect().left -
                (column - hidden),
            behavior: 'instant',
        });
        return chosen;
    }, hidden);
    return { ...chosen, hidden };
}

function lookOf(page: Page, row: number, title: string) {
    return page.evaluate(
        ({ rowIndex, name }): CutLook => {
            const rowElement =
                document.querySelectorAll<HTMLElement>('app-epg-guide-row')[
                    rowIndex
                ];
            const block = [
                ...rowElement.querySelectorAll<HTMLElement>(
                    '.epg-guide-row__block'
                ),
            ].find((element) => element.getAttribute('aria-label') === name);
            if (!block) {
                throw new Error(`« ${name} » is gone`);
            }
            const box = (element: Element | null): Box => {
                const rect = element?.getBoundingClientRect();
                return {
                    left: Math.round(rect?.left ?? -1),
                    right: Math.round(rect?.right ?? -1),
                };
            };
            const words = block.querySelector('.epg-guide-row__title');
            const time = block.querySelector('.epg-guide-row__time');
            const viewport = document.querySelector(
                '.epg-guide__viewport'
            ) as HTMLElement;
            return {
                end: Math.round(
                    viewport.getBoundingClientRect().left + viewport.clientWidth
                ),
                column: Math.round(
                    rowElement
                        .querySelector('.epg-guide-row__channel-cell')
                        ?.getBoundingClientRect().right ?? -1
                ),
                block: box(block),
                title: box(words),
                titleInChip: Math.round(
                    (words?.getBoundingClientRect().left ?? -1) -
                        block.getBoundingClientRect().left
                ),
                time: box(time),
                marker: time
                    ? getComputedStyle(time, '::before').content
                    : 'missing',
            };
        },
        { rowIndex: row, name: title }
    );
}

/**
 * Scrolls the lane so only `room` px of the named chip are left beside the
 * channel column (#18), or its first `room` px are in view at the lane's end;
 * returns how wide its words are.
 */
function leaveRoom(
    page: Page,
    row: number,
    title: string,
    room: number,
    edge: 'column' | 'end' = 'column'
) {
    return page.evaluate(
        ({ rowIndex, name, room, edge }) => {
            const viewport = document.querySelector(
                '.epg-guide__viewport'
            ) as HTMLElement;
            const rowElement =
                document.querySelectorAll<HTMLElement>('app-epg-guide-row')[
                    rowIndex
                ];
            const block = [
                ...rowElement.querySelectorAll<HTMLElement>(
                    '.epg-guide-row__block'
                ),
            ].find((element) => element.getAttribute('aria-label') === name);
            const column = rowElement
                .querySelector('.epg-guide-row__channel-cell')
                ?.getBoundingClientRect().right;
            if (!block || column === undefined) {
                throw new Error(`« ${name} » or its column is gone`);
            }
            const { left, right } = block.getBoundingClientRect();
            const end =
                viewport.getBoundingClientRect().left + viewport.clientWidth;
            viewport.scrollTo({
                left:
                    viewport.scrollLeft +
                    (edge === 'column'
                        ? right - (column + room)
                        : left - (end - room)),
                behavior: 'instant',
            });
            return (
                block.querySelector('.epg-guide-row__words') as HTMLElement
            ).getBoundingClientRect().width;
        },
        { rowIndex: row, name: title, room, edge }
    );
}

/**
 * What the pointer finds on the title's line 3px inside the chip's end and
 * 1px past it: the title is cut before the first and never spills past it.
 */
function titleAtEdge(page: Page, row: number, title: string) {
    return page.evaluate(
        ({ rowIndex, name }) => {
            const rowElement =
                document.querySelectorAll<HTMLElement>('app-epg-guide-row')[
                    rowIndex
                ];
            const block = [
                ...rowElement.querySelectorAll<HTMLElement>(
                    '.epg-guide-row__block'
                ),
            ].find((element) => element.getAttribute('aria-label') === name);
            const titleBox = block
                ?.querySelector('.epg-guide-row__title')
                ?.getBoundingClientRect();
            if (!block || !titleBox) {
                throw new Error(`« ${name} » is gone`);
            }
            const y = (titleBox.top + titleBox.bottom) / 2;
            const right = block.getBoundingClientRect().right;
            const isTitle = (x: number) =>
                !!document
                    .elementFromPoint(x, y)
                    ?.closest('.epg-guide-row__title');
            return { inside: isTitle(right - 3), past: isTitle(right + 1) };
        },
        { rowIndex: row, name: title }
    );
}

/**
 * Has the guide take the words back from the browser, as two moves of its rows
 * do. Said by hand: this list may be too short to move.
 */
async function rowsMove(page: Page): Promise<void> {
    const lane = page.locator('.epg-guide__viewport');
    await lane.dispatchEvent('scroll');
    await lane.dispatchEvent('scroll');
    await expect(lane).not.toHaveClass(/is-sliding/);
}

/**
 * The words in view, the lane at rest, then left to the browser as after a
 * step sideways: how many are sticky each time, and the farthest one moves,
 * in px.
 */
async function restAgainstSlide(page: Page) {
    await rowsMove(page);
    return page.evaluate(() => {
        const viewport = document.querySelector(
            '.epg-guide__viewport'
        ) as HTMLElement;
        // Its scrollbar hides what starts under it.
        const right =
            viewport.getBoundingClientRect().left + viewport.clientWidth;
        const words = [
            ...document.querySelectorAll<HTMLElement>('app-epg-guide-row'),
        ].flatMap((row) => {
            const column =
                row
                    .querySelector('.epg-guide-row__channel-cell')
                    ?.getBoundingClientRect().right ?? 0;
            return [
                ...row.querySelectorAll<HTMLElement>(
                    '.epg-guide-row__block:not([data-tier="micro"])'
                ),
            ].flatMap((chip) => {
                const box = chip.getBoundingClientRect();
                const inside = chip.querySelector('.epg-guide-row__words');
                return inside && box.right > column && box.left < right
                    ? [inside]
                    : [];
            });
        });
        const look = () => ({
            lefts: words.map((word) => word.getBoundingClientRect().left),
            sticky: words.filter(
                (word) => getComputedStyle(word).position === 'sticky'
            ).length,
        });
        const rest = look();
        viewport.classList.add('is-sliding');
        const slide = look();
        viewport.classList.remove('is-sliding');
        return {
            seen: words.length,
            atRest: rest.sticky,
            sliding: slide.sticky,
            apart: Math.max(
                ...rest.lefts.map((left, i) => Math.abs(left - slide.lefts[i]))
            ),
        };
    });
}

/** A programme whose whole chip is in view, right of the column. */
function wholeProgramme(page: Page) {
    return page.evaluate(() => {
        for (const row of document.querySelectorAll<HTMLElement>(
            'app-epg-guide-row'
        )) {
            const column =
                row
                    .querySelector('.epg-guide-row__channel-cell')
                    ?.getBoundingClientRect().right ?? 0;
            for (const block of row.querySelectorAll<HTMLElement>(
                '.epg-guide-row__block[data-tier="wide"]'
            )) {
                const rect = block.getBoundingClientRect();
                if (
                    rect.left > column + 20 &&
                    rect.right < window.innerWidth - 20
                ) {
                    const title = block.querySelector(
                        '.epg-guide-row__title'
                    ) as HTMLElement;
                    const time = block.querySelector(
                        '.epg-guide-row__time'
                    ) as HTMLElement;
                    const titleBox = title.getBoundingClientRect();
                    const timeBox = time.getBoundingClientRect();
                    return {
                        offset: Math.round(titleBox.left - rect.left),
                        wordsCentre:
                            (Math.min(titleBox.left, timeBox.left) +
                                Math.max(titleBox.right, timeBox.right)) /
                            2,
                        blockCentre: (rect.left + rect.right) / 2,
                        padding: Math.round(
                            parseFloat(getComputedStyle(block).paddingLeft)
                        ),
                        marker: getComputedStyle(time, '::before').content,
                    };
                }
            }
        }
        throw new Error('no whole wide programme in view');
    });
}

/** The guide open on the synthetic portal's category, its programmes drawn. */
async function openGuide(
    page: Page,
    request: APIRequestContext
): Promise<void> {
    const fixture = await fetchXtreamEpgFixture(request, credentials);
    const live = await fetchXtreamLiveFixture(request, credentials);
    const guide = page.locator('app-epg-guide');
    await page.setViewportSize({ width: 1600, height: 1000 });
    await addXtreamPortal(page, {
        name: 'Synthetic Guide Portal',
        ...credentials,
    });
    await waitForXtreamWorkspaceReady(page);
    await openWorkspaceSection(page, 'Live TV');
    await clickCategoryByNameExact(page, fixture.categoryName);
    await channelItemByTitle(page, live.items[0].name ?? '')
        .first()
        .click();
    await page.getByTestId('xtream-epg-guide').click();
    await expect(
        guide.getByRole('button', {
            name: live.items[0].name,
            exact: true,
        })
    ).toBeVisible();
    await expect(
        guide.locator('.epg-guide-row__block[data-tier="wide"]').first()
    ).toBeVisible({ timeout: 20_000 });
}

interface EdgeLook {
    /** Chips across the visible lane's right edge, and whether « › » shows. */
    readonly across: { title: string; marker: string }[];
    /** Chips that end inside the lane, with a « › » they should not have. */
    readonly wrong: string[];
    /** The space between two chips that share a time, in px (one value). */
    readonly gaps: number[];
}

/** The titles of the first row's wide chips, by their place on the lane. */
function wideTitles(page: Page): Promise<string[]> {
    return page.evaluate(() =>
        [
            ...(document
                .querySelector('app-epg-guide-row')
                ?.querySelectorAll<HTMLElement>(
                    '.epg-guide-row__block[data-tier="wide"]'
                ) ?? []),
        ]
            .sort((a, b) => a.offsetLeft - b.offsetLeft)
            .map((block) => block.getAttribute('aria-label') ?? '')
    );
}

/**
 * Scrolls the lane so its right edge crosses the named chip there. Returns
 * false when the lane ends first, scrolled to its end: the chip of a
 * programme that goes on past the day's end is cut there, so its end can
 * never reach the edge. The clock-aligned mock puts « After Midnight » across
 * the app's midnight from 13:00 to 13:59 UTC (noonTimezone: the app reads
 * noon), and the lane of « Today » stops at midnight (seen on 29 Nov 2026 at
 * 14:47, three runs out of three).
 */
async function bringToRightEdge(
    page: Page,
    title: string,
    place: 'middle' | 'inside' | 'end'
): Promise<boolean> {
    return page.evaluate(
        ({ title, place }) => {
            const viewport = document.querySelector(
                '.epg-guide__viewport'
            ) as HTMLElement;
            const block = [
                ...document.querySelectorAll<HTMLElement>(
                    '.epg-guide-row__block'
                ),
            ].find((element) => element.getAttribute('aria-label') === title);
            if (!block) {
                throw new Error(`« ${title} » is gone`);
            }
            const rect = block.getBoundingClientRect();
            const edge =
                viewport.getBoundingClientRect().left + viewport.clientWidth;
            const at = {
                middle: (rect.left + rect.right) / 2,
                inside: rect.right - 2,
                end: rect.right,
            }[place];
            const target = viewport.scrollLeft + at - edge;
            viewport.scrollTo({ left: target, behavior: 'instant' });
            const laneEnd = viewport.scrollWidth - viewport.clientWidth;
            return !(
                target > laneEnd + 1 && viewport.scrollLeft >= laneEnd - 1
            );
        },
        { title, place }
    );
}

function edgeLookOf(page: Page): Promise<EdgeLook> {
    return page.evaluate(() => {
        const viewport = document.querySelector(
            '.epg-guide__viewport'
        ) as HTMLElement;
        const edge =
            viewport.getBoundingClientRect().left + viewport.clientWidth;
        const look: EdgeLook = { across: [], wrong: [], gaps: [] };
        for (const row of document.querySelectorAll('app-epg-guide-row')) {
            const blocks = [
                ...row.querySelectorAll<HTMLElement>('.epg-guide-row__block'),
            ].sort((a, b) => a.offsetLeft - b.offsetLeft);
            blocks.forEach((block, index) => {
                const rect = block.getBoundingClientRect();
                const next = blocks[index + 1]?.getBoundingClientRect();
                const gap = next ? Math.round(next.left - rect.right) : null;
                if (gap !== null && gap > 0 && gap < 12) {
                    if (!look.gaps.includes(gap)) look.gaps.push(gap);
                }
                const time = block.querySelector('.epg-guide-row__time');
                if (!time || rect.left >= edge) return;
                const marker = getComputedStyle(time, '::after').content;
                if (rect.right > edge + 1) {
                    look.across.push({
                        title: block.getAttribute('aria-label') ?? '',
                        marker,
                    });
                } else if (rect.right < edge - 1 && marker !== 'none') {
                    look.wrong.push(block.getAttribute('aria-label') ?? '');
                }
            });
        }
        return look;
    });
}

test.describe('Aurora: a programme that goes on past the visible lane says « › », one begun before it keeps its words beside the column with « ‹ » (guide-tv.html:289-322, #19 of window 5)', () => {
    test('marks only the chips across the right edge, 4px apart, wherever the lane is scrolled; slides the title and the hours beside the channel column, inside their chip, in both densities', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir, {
            env: { TZ: noonTimezone() },
        });
        const page = app.mainWindow;
        const guide = page.locator('app-epg-guide');
        try {
            await openGuide(page, request);
            const titles = await wideTitles(page);
            expect(titles.length).toBeGreaterThan(1);
            for (const title of titles) {
                // the edge in the middle of the chip, then 2px inside its
                // end, then at its end: crossed, crossed, not crossed.
                for (const [place, crossed] of [
                    ['middle', true],
                    ['inside', true],
                    ['end', false],
                ] as const) {
                    // A chip the lane's end cuts goes on past the visible
                    // lane even there: it keeps « › » (bringToRightEdge).
                    const reached = await bringToRightEdge(page, title, place);
                    // The mark follows the scroll on the next frames.
                    await expect
                        .poll(
                            async () => {
                                const look = await edgeLookOf(page);
                                return {
                                    crossed: look.across.some(
                                        (chip) => chip.title === title
                                    ),
                                    unmarked: look.across.filter(
                                        ({ marker }) => marker !== '" ›"'
                                    ),
                                    wrong: look.wrong,
                                    gaps: look.gaps,
                                };
                            },
                            { message: `${title}: ${place}` }
                        )
                        .toEqual({
                            crossed: reached ? crossed : true,
                            unmarked: [],
                            wrong: [],
                            gaps: [4],
                        });
                }
            }
            // The last one: the first is no longer near enough to be drawn.
            await bringToRightEdge(page, titles[titles.length - 1], 'middle');
            await page.screenshot({
                path: test.info().outputPath('guide-bord-droit.png'),
            });

            // A notch sideways leaves the words to the browser.
            await rowsMove(page);
            await page.locator('.epg-guide__viewport').hover();
            await page.mouse.wheel(-300, 0);
            await expect(page.locator('.epg-guide__viewport')).toHaveClass(
                /is-sliding/
            );

            // The other edge: a programme begun before the visible lane.
            for (const density of ['comfortable', 'compact'] as const) {
                if (density === 'compact') {
                    await guide
                        .getByRole('button', { name: 'Display', exact: true })
                        .click();
                    const compact = page.getByRole('menuitemcheckbox', {
                        name: 'Compact rows',
                    });
                    await compact.click();
                    await expect(compact).toHaveAttribute(
                        'aria-checked',
                        'true'
                    );
                    // The menu closed, the guide still open: the button's
                    // tooltip may take a first Escape.
                    await expect(async () => {
                        if (await compact.count()) {
                            await page.keyboard.press('Escape');
                        }
                        await expect(compact).toHaveCount(0, {
                            timeout: 500,
                        });
                    }).toPass();
                    await expect(guide).toBeVisible();
                }
                const sameHeld = async (when: string, least = 4) => {
                    const { seen, atRest, sliding, apart } =
                        await restAgainstSlide(page);
                    expect(seen, `${density}, ${when}`).toBeGreaterThanOrEqual(
                        least
                    );
                    expect({ atRest, sliding }, `${density}, ${when}`).toEqual({
                        atRest: 0,
                        sliding: seen,
                    });
                    expect(apart, `${density}, ${when}`).toBeLessThan(1);
                };
                if (density === 'compact') {
                    // Begun before the lane, its centred words still away from
                    // the column: « ‹ » too.
                    const begun = await cutWidestProgramme(page, density, 40);
                    const begunLook = () =>
                        lookOf(page, begun.row, begun.title);
                    await expect
                        .poll(async () => (await begunLook()).marker)
                        .toBe('"‹ "');
                    const { title, column } = await begunLook();
                    expect(title.left - column).toBeGreaterThan(12);
                    await sameHeld('barely begun before');
                    await page.screenshot({
                        path: test
                            .info()
                            .outputPath('guide-commencee-avant-compact.png'),
                    });
                }
                const chosen = await cutWidestProgramme(page, density);
                expect(
                    chosen.width - chosen.hidden,
                    `${density}: room left beside the column for the words`
                ).toBeGreaterThan(160);

                // Its start under the column; its words just beside it.
                await expect
                    .poll(async () => {
                        const look = await lookOf(
                            page,
                            chosen.row,
                            chosen.title
                        );
                        return look.title.left - look.column;
                    })
                    .toBe(12);
                const look = await lookOf(page, chosen.row, chosen.title);
                expect(look.block.left, density).toBeLessThan(look.column);
                expect(look.title.right, density).toBeLessThanOrEqual(
                    look.block.right
                );
                expect(look.time.right, density).toBeLessThanOrEqual(
                    look.block.right
                );
                if (density === 'comfortable') {
                    // The hours under the title, aligned with it.
                    expect(look.time.left).toBe(look.title.left);
                } else {
                    // On one line, the hours after the title, never on it.
                    expect(look.time.left).toBeGreaterThan(look.title.right);
                }
                // The row hears of the scroll on the next frame.
                await expect
                    .poll(
                        async () =>
                            (await lookOf(page, chosen.row, chosen.title))
                                .marker,
                        { message: density }
                    )
                    .toBe('"‹ "');
                await sameHeld('begun before');
                await page.screenshot({
                    path: test.info().outputPath(`guide-coupe-${density}.png`),
                });

                // A programme wholly in view keeps its words where they
                // were — at its start (comfortable) or in its middle
                // (compact) — without « ‹ ».
                const whole = await wholeProgramme(page);
                if (density === 'comfortable') {
                    expect(whole.offset).toBe(whole.padding);
                } else {
                    expect(
                        Math.abs(whole.wordsCentre - whole.blockCentre)
                    ).toBeLessThanOrEqual(1);
                }
                expect(whole.marker, density).not.toBe('"‹ "');

                // #18: nearly over, 70px left — less than its words. They
                // stay beside the column, cut by the chip, never pushed
                // back under the column.
                const room = 70;
                const wordsWidth = await leaveRoom(
                    page,
                    chosen.row,
                    chosen.title,
                    room
                );
                expect(
                    wordsWidth,
                    `${density}: words wider than the room left`
                ).toBeGreaterThan(room - 12);
                await expect
                    .poll(
                        async () => {
                            const nearly = await lookOf(
                                page,
                                chosen.row,
                                chosen.title
                            );
                            return {
                                room:
                                    Math.abs(
                                        nearly.block.right -
                                            nearly.column -
                                            room
                                    ) <= 1,
                                title: nearly.title.left - nearly.column,
                                marker: nearly.marker,
                            };
                        },
                        { message: `${density}: nearly over` }
                    )
                    .toEqual({ room: true, title: 12, marker: '"‹ "' });
                await sameHeld('nearly over');
                expect(
                    await titleAtEdge(page, chosen.row, chosen.title),
                    density
                ).toEqual({ inside: false, past: false });
                await page.screenshot({
                    path: test
                        .info()
                        .outputPath(`guide-presque-fini-${density}.png`),
                });

                if (density === 'compact') {
                    // 5-GUIDE-COMPACTES-TITRE-HORS-DE-VUE-F8: its middle past
                    // the lane's end, room for its words before it: they stand
                    // there, whole. Then less room: their first letters stay
                    // in the chip.
                    for (const [when, inView] of [
                        ['whole words', Math.round(wordsWidth) + 60],
                        ['first letters', 60],
                    ] as const) {
                        await leaveRoom(
                            page,
                            chosen.row,
                            chosen.title,
                            inView,
                            'end'
                        );
                        await rowsMove(page);
                        // Centred, they would pass the lane's end.
                        expect(inView - 12).toBeLessThan(
                            (chosen.width + wordsWidth) / 2
                        );
                        await expect
                            .poll(
                                async () => {
                                    const { block, titleInChip, time, end } =
                                        await lookOf(
                                            page,
                                            chosen.row,
                                            chosen.title
                                        );
                                    return {
                                        inView:
                                            Math.abs(
                                                end - block.left - inView
                                            ) <= 1,
                                        words:
                                            when === 'whole words'
                                                ? end - time.right
                                                : titleInChip,
                                    };
                                },
                                { message: `compact: ${when} at the end` }
                            )
                            .toEqual({
                                inView: true,
                                words: when === 'whole words' ? 12 : 9,
                            });
                        await sameHeld(`${when} at the end`, 1);
                        await page.screenshot({
                            path: test
                                .info()
                                .outputPath(
                                    `guide-entre-${when.split(' ')[0]}.png`
                                ),
                        });
                    }
                }
            }
        } finally {
            await closeElectronApp(app);
        }
    });
});
