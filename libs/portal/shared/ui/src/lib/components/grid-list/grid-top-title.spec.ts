import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    gridTopLine,
    gridTopTitleCard,
    revealGridCard,
    scrollGridCardToLine,
} from './grid-top-title';

/*
 * C123 2: a laid-out grid in a scroller, its boxes computed from the scroll
 * offset as the browser would — the host 100px from the window's top, the
 * cards `offset` px below the host's content top (the showcase above them),
 * `columns` a row, a row every 296px, each card 280px high.
 */
describe('the title at the top of the grid (C123 2)', () => {
    const HOST_TOP = 100;
    const PITCH = 296;
    const HEIGHT = 280;
    let host: HTMLElement;
    let grid: HTMLElement;
    let layout: { columns: number; offset: number; lifted: number | null };
    let styles: { overflowY: string; scrollPaddingTop: string };
    let reads: number;

    const rect = (top: number, height: number) =>
        ({ top, height, bottom: top + height }) as DOMRect;
    const cardTop = (index: number) =>
        HOST_TOP +
        layout.offset +
        Math.floor(index / layout.columns) * PITCH -
        host.scrollTop -
        (layout.lifted === index ? 3 : 0);
    const cards = () => [
        ...grid.querySelectorAll<HTMLElement>(':scope > mat-card'),
    ];
    const addCards = (count: number) => {
        for (let index = 0; index < count; index++) {
            const card = document.createElement('mat-card');
            card.getBoundingClientRect = () => {
                reads += 1;
                return rect(cardTop(index), HEIGHT);
            };
            grid.appendChild(card);
        }
    };

    beforeEach(() => {
        host = document.createElement('app-grid-list');
        grid = document.createElement('div');
        grid.className = 'grid-list__grid';
        host.appendChild(grid);
        document.body.appendChild(host);
        layout = { columns: 4, offset: 400, lifted: null };
        // The bar and the sticky header: the line is 130px under the top.
        styles = { overflowY: 'auto', scrollPaddingTop: '130px' };
        reads = 0;
        jest.spyOn(window, 'getComputedStyle').mockImplementation(
            () => styles as unknown as CSSStyleDeclaration
        );
        Object.defineProperty(host, 'scrollTop', { value: 0, writable: true });
        host.getBoundingClientRect = () => rect(HOST_TOP, 640);
    });

    afterEach(() => {
        host.remove();
        jest.restoreAllMocks();
    });

    it('draws the line under the bar and the header, from scroll-padding-top', () => {
        expect(gridTopLine(host)).toBe(230);
        styles.scrollPaddingTop = 'auto';
        expect(gridTopLine(host)).toBe(100);
    });

    it('adds the scroll-margin-top of the cards: the header, under the bar alone (4-FILMS-TAB-EN-TETE-SAUTE-F4)', () => {
        addCards(4);
        // The scroller pads only the bar (58px); each card keeps the header's
        // 72px as its own margin: the line is where focus stops a card.
        styles.scrollPaddingTop = '58px';
        jest.spyOn(window, 'getComputedStyle').mockImplementation(
            (element) =>
                (element.tagName === 'MAT-CARD'
                    ? { scrollMarginTop: '72px' }
                    : styles) as unknown as CSSStyleDeclaration
        );
        expect(gridTopLine(host)).toBe(230);
    });

    it('keeps nothing at the top of the page, the first card under the line', () => {
        addCards(40);
        expect(gridTopTitleCard(host, grid)).toBeNull();
        host.scrollTop = 260; // the first card's top 10px under the line
        expect(gridTopTitleCard(host, grid)).toBeNull();
    });

    it('takes the first title of the row the line crosses, even half hidden', () => {
        addCards(40);
        // Row 3 (cards 12-15): its top 42px above the line, its bottom below.
        host.scrollTop = 1200;
        expect(cardTop(12)).toBe(188);
        expect(gridTopTitleCard(host, grid)).toBe(cards()[12]);
    });

    it('takes the next row when the row the line crosses ends above it', () => {
        addCards(40);
        // Row 3 ends on the line exactly; row 4 starts in the gap under it.
        host.scrollTop = 1438;
        expect(cardTop(12) + HEIGHT).toBe(230);
        expect(gridTopTitleCard(host, grid)).toBe(cards()[16]);
    });

    it('keeps a card lifted by the pointer in its row', () => {
        addCards(40);
        host.scrollTop = 1200;
        layout.lifted = 13;
        expect(gridTopTitleCard(host, grid)).toBe(cards()[12]);
        layout.lifted = 12;
        expect(gridTopTitleCard(host, grid)).toBe(cards()[12]);
    });

    it('reads the line from the host, not a guess: without the header, another row', () => {
        addCards(40);
        host.scrollTop = 1200;
        styles.scrollPaddingTop = '0px'; // the line at the host's top, 100px
        // Row 2 (cards 8-11): top -108, bottom 172 > 100.
        expect(gridTopTitleCard(host, grid)).toBe(cards()[8]);
    });

    it('keeps nothing on a host that does not scroll (the phone)', () => {
        addCards(40);
        host.scrollTop = 1200;
        styles.overflowY = 'visible';
        expect(gridTopTitleCard(host, grid)).toBeNull();
    });

    it('keeps nothing past the last card, nor without cards', () => {
        expect(gridTopTitleCard(host, grid)).toBeNull();
        addCards(40);
        host.scrollTop = 10_000;
        expect(gridTopTitleCard(host, grid)).toBeNull();
    });

    it('reads a handful of boxes among 2 000 cards, never each one', () => {
        layout.columns = 8;
        addCards(2_000);
        host.scrollTop = 500 + 150 * PITCH; // row 150 under the line
        expect(gridTopTitleCard(host, grid)).toBe(cards()[150 * 8]);
        // The first card, 11 for the search, 9 back to the row's start, then
        // its first card's top and bottom: 23, where one per card is 1 200.
        expect(reads).toBeLessThanOrEqual(30);
    });

    it('brings the same title back to the line once the cards are resized', () => {
        addCards(40);
        host.scrollTop = 1200;
        const card = gridTopTitleCard(host, grid) as HTMLElement;
        expect(card).toBe(cards()[12]);

        // Smaller covers: 7 a row, the showcase above 60px shorter. Card 12
        // is now in row 1, far below where the page stays.
        layout.columns = 7;
        layout.offset = 340;
        expect(cardTop(12)).not.toBe(230);
        scrollGridCardToLine(host, card);
        expect(cardTop(12)).toBe(230);
        expect(host.scrollTop).toBe(506);
        // Once there, nothing moves again.
        scrollGridCardToLine(host, card);
        expect(host.scrollTop).toBe(506);
    });

    it('leaves the page where it is for a card gone from it', () => {
        addCards(40);
        host.scrollTop = 1200;
        const card = gridTopTitleCard(host, grid) as HTMLElement;
        card.remove();
        scrollGridCardToLine(host, card);
        expect(host.scrollTop).toBe(1200);
    });

    /*
     * 3R-E2E-A11Y-RETOUR-FICHE-HAUTEUR-226-F2: the card the focus comes back
     * to, whole in the view. The view: the line (230) to the host's bottom
     * (100 + 640).
     */
    describe('the focused card shown whole', () => {
        beforeEach(() => {
            Object.defineProperty(host, 'clientHeight', {
                configurable: true,
                value: 640,
            });
            addCards(40);
            host.scrollTop = 1200;
        });

        it('brings a card cut under the header down to the line', () => {
            // Row 3's top is 42px above the line, hidden under the header.
            expect(cardTop(12)).toBe(188);
            expect(revealGridCard(host, cards()[12])).toBe(true);
            expect(cardTop(12)).toBe(230);
            expect(host.scrollTop).toBe(1158);
        });

        it('brings a card cut at the bottom up by what is hidden', () => {
            // Row 4: 484 to 764, 24px under the host's bottom (740).
            expect(cardTop(16)).toBe(484);
            expect(revealGridCard(host, cards()[16])).toBe(true);
            expect(cardTop(16) + HEIGHT).toBe(740);
            expect(host.scrollTop).toBe(1224);
        });

        it('leaves a card already whole where it is, on the line too', () => {
            host.scrollTop = 1158;
            expect(revealGridCard(host, cards()[12])).toBe(false);
            expect(revealGridCard(host, cards()[13])).toBe(false);
            expect(host.scrollTop).toBe(1158);
        });

        it('never takes a card taller than the view past the line', () => {
            Object.defineProperty(host, 'clientHeight', { value: 200 });
            // The view is 230 to 300: row 4 (484-764) comes up to the line.
            expect(revealGridCard(host, cards()[16])).toBe(true);
            expect(cardTop(16)).toBe(230);
        });

        it('moves nothing on a host that does not scroll, nor for a card gone', () => {
            const card = cards()[12];
            styles.overflowY = 'visible';
            expect(revealGridCard(host, card)).toBe(false);
            styles.overflowY = 'auto';
            card.remove();
            expect(revealGridCard(host, card)).toBe(false);
            expect(host.scrollTop).toBe(1200);
        });
    });
});

describe('the margin a page gives the cards (4-FILMS-TAB-EN-TETE-SAUTE-F4)', () => {
    it('is applied by the grid’s own stylesheet, 0 where no page gives one', () => {
        // The cards are this component's: a page's stylesheet, encapsulated,
        // never reaches them — it sets the custom property on the host.
        const styles = readFileSync(
            resolve(__dirname, 'grid-list.component.scss'),
            'utf8'
        )
            .replace(/\s+/g, ' ')
            .replace(/\( /g, '(')
            .replace(/ \)/g, ')');
        expect(styles).toContain(
            '.grid-list__grid > mat-card { scroll-margin-top: var(--grid-list-card-scroll-margin, 0px); }'
        );
    });
});
