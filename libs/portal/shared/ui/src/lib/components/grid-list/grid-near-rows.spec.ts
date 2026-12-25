import {
    GRID_REST_MS,
    GridRest,
    HeldGridRows,
    oneMoreRow,
} from './grid-held-rows';
import {
    canKeepNearRows,
    drawnGridRows,
    gridItemKey,
    gridRowAt,
    GridRowHeights,
    GridRowsLayout,
    gridRowTops,
    gridSpacers,
    nearGridRows,
    NearRows,
    readGridRows,
} from './grid-near-rows';

const layout = (change: Partial<GridRowsLayout> = {}): GridRowsLayout => ({
    look: '180px 180px',
    columns: 2,
    gap: 16,
    gridOffset: 400,
    viewportHeight: 600,
    line: 72,
    ...change,
});
const titles = (count: number) =>
    Array.from({ length: count }, (_, index) => ({ stream_id: index }));
/** 50 rows, 300px from one top to the next. */
const even = Array.from({ length: 51 }, (_, row) => row * 300);

describe('the rows near the screen (5-FICHE-QUITTEE-LISTE-REVIENT-F3)', () => {
    it('keeps the height each row was drawn with, the tallest for the others', () => {
        const heights = new GridRowHeights();
        const items = titles(9);
        expect(heights.learn('180px 180px', '0|1', 284)).toBe(true);
        expect(heights.learn('180px 180px', '2|3', 266.5)).toBe(true);
        expect(heights.learn('180px 180px', '2|3', 266.5)).toBe(false);

        // Rows 0 and 1 as drawn, the last three (one title alone in the
        // last) guessed.
        expect(gridRowTops(items, layout(), heights)).toEqual([
            0, 300, 582.5, 882.5, 1182.5, 1482.5,
        ]);
        // Other columns: nothing is known there.
        expect(heights.of('140px 140px', '2|3')).toBe(0);
        // A row that is not whole only says how tall a row can be.
        expect(heights.guess('140px 140px', 222)).toBe(true);
        expect(heights.guess('140px 140px', 200)).toBe(false);
        expect(heights.of('140px 140px', '2|3')).toBe(222);
    });

    it('knows a row by its titles: another order is another row', () => {
        const heights = new GridRowHeights();
        const [a, b, c, d] = titles(4);
        heights.learn('180px 180px', '0|1', 284);
        heights.learn('180px 180px', '2|3', 266);

        expect(gridRowTops([a, b, c, d], layout(), heights)).toEqual([
            0, 300, 582,
        ]);
        expect(gridRowTops([c, d, a, b], layout(), heights)).toEqual([
            0, 282, 582,
        ]);
        expect(gridRowTops([], layout(), heights)).toEqual([0]);
    });

    it("reads a title's key as its card shows it", () => {
        expect(gridItemKey({ id: 'a', stream_id: 2 })).toBe('a');
        expect(gridItemKey({ series_id: 3, xtream_id: 4 })).toBe('3');
        expect(gridItemKey({ movie_id: 5 })).toBe('5');
        expect(gridItemKey(undefined)).toBe('');
    });

    it('finds the row at a height, the nearest past the ends', () => {
        expect(gridRowAt(even, -50)).toBe(0);
        expect(gridRowAt(even, 299)).toBe(0);
        expect(gridRowAt(even, 300)).toBe(1);
        expect(gridRowAt(even, 1_000_000)).toBe(49);
        expect(gridRowAt([0], 40)).toBe(0);
    });

    it('draws the screen and one more on each side, three rows at least', () => {
        // Rows 20 to 22 on screen; a screen is two rows, three are drawn.
        expect(nearGridRows(even, 6000, 600)).toEqual({ start: 17, end: 26 });
        // A tall screen: its own height each way, 1500px, five rows.
        expect(nearGridRows(even, 6000, 1500)).toEqual({ start: 15, end: 31 });
        expect(nearGridRows(even, -400, 600)).toEqual({ start: 0, end: 4 });
        expect(nearGridRows(even, 14_400, 600)).toEqual({ start: 45, end: 50 });
        // The list just got shorter: its last rows, never none.
        expect(nearGridRows(even, 90_000, 600)).toEqual({ start: 46, end: 50 });
        expect(nearGridRows([0], 0, 600)).toEqual({ start: 0, end: 0 });
        // A host that does not scroll shows them all.
        expect(nearGridRows(even, 0, Number.POSITIVE_INFINITY)).toEqual({
            start: 0,
            end: 50,
        });
    });

    it('keeps the focused row and one on each side, never all that parts them from the screen', () => {
        const near = { start: 17, end: 26 };
        const drawn = (kept: number | null) => drawnGridRows(near, kept, 50);
        expect(drawn(null)).toEqual([near]);
        expect(drawn(4)).toEqual([{ start: 3, end: 6 }, near]);
        expect(drawn(0)).toEqual([{ start: 0, end: 2 }, near]);
        expect(drawn(40)).toEqual([near, { start: 39, end: 42 }]);
        expect(drawn(49)).toEqual([near, { start: 48, end: 50 }]);
        // No row between them: one part.
        expect(drawn(15)).toEqual([{ start: 14, end: 26 }]);
        expect(drawn(27)).toEqual([{ start: 17, end: 29 }]);
        expect(drawn(21)).toEqual([near]);
        // The list got shorter: that row is gone.
        expect(drawn(50)).toEqual([near]);
    });

    it('keeps the rows drawn before on the page, when the near ones touch them', () => {
        const rows = new HeldGridRows();
        const list = titles(4);
        const other = titles(4).reverse();
        const hold = (start: number, end: number, items = list, look = 'a') =>
            rows.hold({ start, end }, items, look);

        expect(rows.grow(50)).toBe(false);
        expect(hold(10, 19)).toEqual({ start: 10, end: 19 });
        expect(hold(12, 21)).toEqual({ start: 10, end: 21 });
        expect(hold(5, 10)).toEqual({ start: 5, end: 21 });
        // Rows not drawn part them.
        expect(hold(22, 30)).toEqual({ start: 22, end: 30 });
        // The same list grown longer keeps them; any other starts anew.
        expect(hold(24, 32, titles(5))).toEqual({ start: 22, end: 32 });
        expect(hold(24, 33)).toEqual({ start: 24, end: 33 });
        expect(hold(25, 34, other).start).toBe(25);
        // So does another look.
        expect(hold(26, 35, other, 'b').start).toBe(26);
        rows.clear();
        expect(hold(27, 36, other, 'b').start).toBe(27);
        expect(hold(28, 37, []).start).toBe(28);
        expect(hold(29, 38, titles(1)).start).toBe(29);
    });

    it('adds one row at a time, the nearest first, until every row is there', () => {
        const near = { start: 3, end: 6 };
        const seen: string[] = [];
        let rows: NearRows | null = near;
        while (rows) {
            seen.push(`${rows.start}-${rows.end}`);
            rows = oneMoreRow(rows, near, 8);
        }
        expect(seen).toEqual(['3-6', '2-6', '2-7', '1-7', '1-8', '0-8']);
        expect(oneMoreRow({ start: 0, end: 6 }, near, 8)?.end).toBe(7);
    });

    it('waits for the list to rest, then for the page to be idle', () => {
        let now = 0;
        const clock = jest.spyOn(performance, 'now');
        clock.mockImplementation(() => now);
        const later: [() => void, number][] = [];
        const frames: (() => void)[] = [];
        const idle: (() => void)[] = [];
        const view = {
            setTimeout: (run: () => void, ms: number) => later.push([run, ms]),
            requestAnimationFrame: (run: () => void) => frames.push(run),
            requestIdleCallback: (run: () => void) => idle.push(run),
        } as unknown as Window;
        const frame = jest.fn();
        const step = jest.fn();
        const over = jest.fn();
        const rest = new GridRest(view, frame, over, step);

        rest.ask();
        rest.ask();
        expect(later).toEqual([[expect.any(Function), GRID_REST_MS]]);
        now = GRID_REST_MS;
        later.pop()?.[0]();
        // A frame first: the browser remembers the size of what it shows.
        expect(idle).toHaveLength(0);
        frames.pop()?.();
        expect(frame).toHaveBeenCalledTimes(1);
        // The wheel turns before the page is idle: from there again.
        now += 40;
        rest.moved();
        idle.pop()?.();
        expect(step).not.toHaveBeenCalled();
        now += GRID_REST_MS;
        later.pop()?.[0]();
        frames.pop()?.();
        idle.pop()?.();
        expect(step).toHaveBeenCalledTimes(1);

        // At rest already: as soon as the page is idle. The page left: never.
        rest.ask();
        expect(later).toHaveLength(0);
        rest.stop();
        frames.pop()?.();
        idle.pop()?.();
        expect(frame).toHaveBeenCalledTimes(2);
        expect(step).toHaveBeenCalledTimes(1);

        // Rows drawn before the list ever moved: at rest only.
        const calls = () => [frame.mock.calls.length, over.mock.calls.length];
        jest.clearAllMocks();
        const wheel = new GridRest(view, frame, over, step);
        wheel.drew();
        expect(frames).toHaveLength(0);
        // As the wheel turns: one frame shows them, it is over at the next.
        wheel.moved();
        wheel.drew();
        frames.pop()?.();
        expect(calls()).toEqual([1, 0]);
        // More of them meanwhile: two frames of their own, after those.
        wheel.drew();
        expect(frames).toHaveLength(1);
        frames.pop()?.();
        expect(calls()).toEqual([1, 1]);
        frames.pop()?.();
        frames.pop()?.();
        expect(calls()).toEqual([2, 2]);
        expect(frames).toHaveLength(0);
        expect(step).not.toHaveBeenCalled();

        // No window, or a browser without it: nothing is asked.
        new GridRest(null, frame, over, step).ask();
        new GridRest({} as Window, frame, over, step).ask();
        clock.mockRestore();
    });

    it('puts spacers as tall as the rows not drawn, whatever their heights', () => {
        // Heights 284, 266, 284, 266, 284, their gaps 16.
        const tops = [0, 300, 582, 882, 1164, 1464];
        expect(gridSpacers(tops, 16, [{ start: 0, end: 5 }])).toEqual([0, 0]);
        // One row above (284); below, 266 + 16 + 284.
        expect(gridSpacers(tops, 16, [{ start: 1, end: 3 }])).toEqual([
            284, 566,
        ]);
        // Between two parts: 266 + 16 + 284.
        const parts = [
            { start: 0, end: 1 },
            { start: 3, end: 4 },
        ];
        expect(gridSpacers(tops, 16, parts)).toEqual([0, 566, 284]);
    });

    it('draws further below by touch, and three rows above', () => {
        // The flick's 1250px, more than a screen; then a taller screen.
        expect(nearGridRows(even, 6000, 600, true)).toEqual({
            start: 17,
            end: 27,
        });
        expect(nearGridRows(even, 6000, 1500, true)).toEqual({
            start: 17,
            end: 31,
        });
        expect(nearGridRows(even, 14_400, 600, true)).toEqual({
            start: 45,
            end: 50,
        });
    });

    describe('where it can', () => {
        const page = (options: {
            touch?: boolean;
            anchors?: boolean;
            storage?: unknown;
        }) =>
            ({
                defaultView: {
                    localStorage: options.storage,
                    matchMedia: (query: string) => ({
                        matches: !!options.touch && query.includes('coarse'),
                    }),
                    CSS: {
                        supports: (property: string) =>
                            !!options.anchors && property === 'overflow-anchor',
                    },
                },
            }) as unknown as Document;

        it('stays off with the kill switch, without a window, and by touch where the browser does not hold its place', () => {
            expect(canKeepNearRows(page({}))).toBe(true);
            expect(canKeepNearRows(page({ touch: true }))).toBe(false);
            expect(canKeepNearRows(page({ touch: true, anchors: true }))).toBe(
                true
            );
            const off = { getItem: () => 'off' };
            expect(canKeepNearRows(page({ storage: off }))).toBe(false);
            expect(
                canKeepNearRows(
                    page({ touch: true, anchors: true, storage: off })
                )
            ).toBe(false);
            expect(canKeepNearRows(null)).toBe(false);
            const refused = {
                getItem: () => {
                    throw new Error('denied');
                },
            };
            expect(canKeepNearRows(page({ storage: refused }))).toBe(true);
        });

        it('measures nothing on a hidden page', () => {
            const host = document.createElement('app-grid-list');
            const grid = document.createElement('div');
            host.append(grid);
            expect(readGridRows(host, grid)).toBeNull();
            // jsdom draws no box, as under a `display: none`.
            grid.append(document.createElement('mat-card'));
            expect(readGridRows(host, grid)).toBeNull();
        });

        it('reads a spacer past a million pixels as any other row', () => {
            const host = document.createElement('app-grid-list');
            const grid = document.createElement('div');
            const card = document.createElement('mat-card');
            Object.defineProperty(card, 'offsetHeight', { value: 284 });
            grid.append(card);
            host.append(grid);
            const style = jest.spyOn(window, 'getComputedStyle');
            style.mockReturnValue({
                gridTemplateColumns: '180px',
                gridTemplateRows: '1.23457e+06px 284px',
                overflowY: 'visible',
            } as CSSStyleDeclaration);

            const seen = readGridRows(host, grid);
            style.mockRestore();
            // Read as no row at all, the page would draw every card, then the
            // rows near the screen, then every card again.
            expect(seen?.tracks).toEqual([1_234_570, 284]);
        });
    });
});
