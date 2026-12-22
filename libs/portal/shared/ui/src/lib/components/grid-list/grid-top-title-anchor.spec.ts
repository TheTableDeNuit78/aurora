import {
    GridTopTitleAnchor,
    gridLayoutOf,
    gridTopTitleAnchor,
    restoreGridTopTitle,
} from './grid-top-title-anchor';

/*
 * 4-12-RETOUR-REGLAGES-F4: the grid of `grid-top-title.spec.ts` — the host
 * 100px from the window's top, the line 130px under it, the cards `offset`
 * px below the host's content top, a row every `pitch` px — with each card's
 * key and width, and the grid's resolved columns.
 */
describe('the title at the top, kept across a new layout (4-12-RETOUR-REGLAGES-F4)', () => {
    const HOST_TOP = 100;
    let host: HTMLElement;
    let grid: HTMLElement;
    let layout: {
        columns: number;
        offset: number;
        pitch: number;
        width: number;
    };
    let styles: {
        overflowY: string;
        scrollPaddingTop: string;
        gridTemplateColumns: string;
    };

    const rect = (top: number, height: number, width: number) =>
        ({ top, height, width, bottom: top + height }) as DOMRect;
    const cardTop = (index: number) =>
        HOST_TOP +
        layout.offset +
        Math.floor(index / layout.columns) * layout.pitch -
        host.scrollTop;
    const cards = () => [
        ...grid.querySelectorAll<HTMLElement>(':scope > mat-card'),
    ];
    const setColumns = (columns: number, width: number) => {
        layout.columns = columns;
        layout.width = width;
        styles.gridTemplateColumns = Array(columns)
            .fill(`${width}px`)
            .join(' ');
    };
    const addCards = (count: number) => {
        for (let index = 0; index < count; index++) {
            const card = document.createElement('mat-card');
            // Provider ids, one with what a selector would need escaped.
            card.dataset['catalogFocusKey'] =
                index === 12 ? 'film:"12"' : String(1000 + index);
            card.getBoundingClientRect = () =>
                rect(cardTop(index), layout.pitch - 16, layout.width);
            grid.appendChild(card);
        }
    };

    beforeEach(() => {
        host = document.createElement('app-grid-list');
        grid = document.createElement('div');
        grid.className = 'grid-list__grid';
        host.appendChild(grid);
        document.body.appendChild(host);
        styles = {
            overflowY: 'auto',
            scrollPaddingTop: '130px',
            gridTemplateColumns: '',
        };
        layout = { columns: 4, offset: 400, pitch: 296, width: 190 };
        setColumns(4, 190);
        jest.spyOn(window, 'getComputedStyle').mockImplementation(
            () => styles as unknown as CSSStyleDeclaration
        );
        Object.defineProperty(host, 'scrollTop', { value: 0, writable: true });
        host.getBoundingClientRect = () => rect(HOST_TOP, 640, 1200);
    });

    afterEach(() => {
        host.remove();
        jest.restoreAllMocks();
    });

    it('reads the layout from the columns and the cards’ width', () => {
        expect(gridLayoutOf(grid)).toBeNull();
        addCards(40);
        expect(gridLayoutOf(grid)).toBe('4x190');
        setColumns(7, 112);
        expect(gridLayoutOf(grid)).toBe('7x112');
        // A wider window, the same size: more columns, another layout.
        setColumns(5, 190);
        expect(gridLayoutOf(grid)).toBe('5x190');
    });

    it('keeps the title at the top by its key, nothing at the top of the page', () => {
        addCards(40);
        expect(gridTopTitleAnchor(host, grid)).toBeNull();
        host.scrollTop = 1200; // row 3 (cards 12-15) half hidden
        expect(gridTopTitleAnchor(host, grid)).toEqual({
            key: 'film:"12"',
            layout: '4x190',
        });
    });

    it('brings that title back to the line in another layout', () => {
        addCards(40);
        host.scrollTop = 1200;
        const anchor = gridTopTitleAnchor(host, grid) as GridTopTitleAnchor;
        // Back from Settings: smaller covers, a new page at the top.
        setColumns(7, 112);
        layout.pitch = 200;
        host.scrollTop = 0;
        expect(restoreGridTopTitle(host, grid, anchor)).toBe(cards()[12]);
        expect(cardTop(12)).toBe(230);
    });

    it('finds the title by its key when the list moved under it', () => {
        addCards(40);
        host.scrollTop = 1200;
        const anchor = gridTopTitleAnchor(host, grid) as GridTopTitleAnchor;
        // Four titles came in front: its card is now the 17th.
        const keyed = cards();
        for (let index = 0; index < keyed.length; index++) {
            keyed[index].dataset['catalogFocusKey'] =
                index === 16 ? 'film:"12"' : `new-${index}`;
        }
        setColumns(7, 112);
        layout.pitch = 200;
        host.scrollTop = 0;
        expect(restoreGridTopTitle(host, grid, anchor)).toBe(cards()[16]);
        expect(cardTop(16)).toBe(230);
    });

    it('leaves the px to the caller in the same layout, without a line or a card', () => {
        addCards(40);
        host.scrollTop = 1200;
        const anchor = gridTopTitleAnchor(host, grid) as GridTopTitleAnchor;
        host.scrollTop = 900;
        expect(restoreGridTopTitle(host, grid, anchor)).toBeNull();
        expect(host.scrollTop).toBe(900);

        setColumns(7, 112);
        expect(
            restoreGridTopTitle(host, grid, { ...anchor, key: 'gone' })
        ).toBeNull();
        styles.overflowY = 'visible'; // the phone: the page scrolls
        expect(restoreGridTopTitle(host, grid, anchor)).toBeNull();
        expect(host.scrollTop).toBe(900);
    });
});
