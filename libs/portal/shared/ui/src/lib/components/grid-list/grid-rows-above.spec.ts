import { layOutRowsAbove } from './grid-rows-above';

/*
 * 3R-TAILLE-REGLAGES-RETOUR-UNE-RANGEE-TROP-BAS-F5: the cards as Chromium
 * draws them on a page just made — each counts for a guessed 300px until it
 * is laid out, and a row is as tall as its tallest card.
 */
describe('the rows above a title, laid out before its place is read', () => {
    const GUESS = 300;
    let host: HTMLElement;
    let grid: HTMLElement;
    let real: number;
    let columns: number;
    let frames: FrameRequestCallback[];

    const cards = () => [
        ...grid.querySelectorAll<HTMLElement>(':scope > mat-card'),
    ];
    const laidOut = () =>
        cards().flatMap((card, index) =>
            card.style.contentVisibility === 'visible' ? [index] : []
        );
    const range = (from: number, to: number) =>
        Array.from({ length: to - from }, (_, index) => from + index);
    const rowHeight = (index: number) => {
        const start = index - (index % columns);
        const heights = cards()
            .slice(start, start + columns)
            .map((card) =>
                card.style.contentVisibility === 'visible' ? real : GUESS
            );
        return Math.max(...heights);
    };
    const runFrame = () => {
        for (const callback of frames.splice(0)) callback(0);
    };
    const drawGrid = (count: number, perRow: number, height: number) => {
        columns = perRow;
        real = height;
        for (let index = 0; index < count; index++) {
            const card = document.createElement('mat-card');
            card.getBoundingClientRect = () =>
                ({ height: rowHeight(index) }) as DOMRect;
            grid.appendChild(card);
        }
    };

    beforeEach(() => {
        host = document.createElement('app-grid-list');
        grid = document.createElement('div');
        host.appendChild(grid);
        document.body.appendChild(host);
        Object.defineProperty(host, 'clientHeight', { value: 860 });
        frames = [];
        jest.spyOn(window, 'requestAnimationFrame').mockImplementation(
            (callback) => frames.push(callback)
        );
        jest.spyOn(window, 'getComputedStyle').mockImplementation(
            () =>
                ({
                    gridTemplateColumns: Array(columns).fill('190px').join(' '),
                }) as CSSStyleDeclaration
        );
    });

    afterEach(() => {
        host.remove();
        jest.restoreAllMocks();
    });

    it('lays out the title’s whole row, then a screen and a half of rows above it', () => {
        drawGrid(80, 4, 387);
        // Row 10 (cards 40-43), its third card: a title is seldom the first
        // of its row once the columns changed.
        layOutRowsAbove(host, grid, cards()[42]);
        // 1290px of 387px rows: 4, and one more for the row cut at the edge.
        expect(laidOut()).toEqual(range(5 * 4, 11 * 4));
    });

    it('counts the rows by the real height of small covers, not by the guess', () => {
        drawGrid(140, 7, 240);
        layOutRowsAbove(host, grid, cards()[100]);
        // Row 14 (cards 98-104). 1290px of 240px rows: 6, and one more —
        // 5 and one with the guessed 300px, had its row kept it.
        expect(laidOut()).toEqual(range(7 * 7, 15 * 7));
    });

    it('stops at the first row near the top of the grid', () => {
        drawGrid(80, 4, 387);
        layOutRowsAbove(host, grid, cards()[9]);
        expect(laidOut()).toEqual(range(0, 12));
    });

    it('gives the cards back to the browser two frames later', () => {
        drawGrid(80, 4, 387);
        layOutRowsAbove(host, grid, cards()[40]);
        runFrame();
        // Drawn once at their real height first: the browser remembers it.
        expect(laidOut()).toHaveLength(24);
        runFrame();
        expect(laidOut()).toEqual([]);
        expect(frames).toEqual([]);
    });

    it('touches nothing for a card that is not in the grid', () => {
        drawGrid(80, 4, 387);
        layOutRowsAbove(host, grid, document.createElement('mat-card'));
        expect(laidOut()).toEqual([]);
        expect(frames).toEqual([]);
    });
});
