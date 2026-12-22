import {
    gridTopLine,
    gridTopTitleCard,
    scrollGridCardToLine,
} from './grid-top-title';
import { countColumns } from './grid-window';

/**
 * C123 2, its rest (4-12-RETOUR-REGLAGES-F4): the cover size changed in
 * Settings, the way back to Films or Series brings the same title to the top.
 * The offset the facade gives back is in px, true only for the layout that
 * wrote it: other columns, another row height, and it lands on another title.
 *
 * The old Aurora kept the index of the first title of the top row and its
 * grid's sizes (D1207, `defilement.ts:64-95`). Here the title is kept by its
 * key — still right if the list is reordered or grows in front of it — and
 * the layout is read, not learnt: a window widened meanwhile counts too.
 */
export interface GridTopTitleAnchor {
    /** The card's `data-catalog-focus-key`. */
    readonly key: string;
    /** The layout it was at the top in: columns and card width. */
    readonly layout: string;
}

function cardsOf(grid: HTMLElement): NodeListOf<HTMLElement> {
    return grid.querySelectorAll<HTMLElement>(':scope > mat-card');
}

/** The grid's layout — its columns and its cards' width — or null without cards. */
export function gridLayoutOf(grid: HTMLElement): string | null {
    const cards = cardsOf(grid);
    if (cards.length === 0) return null;
    const view = grid.ownerDocument.defaultView;
    const columns = countColumns(
        view?.getComputedStyle(grid).gridTemplateColumns ?? '',
        cards
    );
    const width = Math.round(cards[0].getBoundingClientRect().width);
    return `${columns}x${width}`;
}

/** The title at the top and the layout it is there in; null at the top of the page. */
export function gridTopTitleAnchor(
    host: HTMLElement,
    grid: HTMLElement
): GridTopTitleAnchor | null {
    const key = gridTopTitleCard(host, grid)?.dataset['catalogFocusKey'];
    if (!key) return null;
    const layout = gridLayoutOf(grid);
    return layout ? { key, layout } : null;
}

/**
 * Brings the anchor's title back to the line when the layout changed since,
 * and gives its card (the grid keeps it for its next change of size); null
 * when the px stay right (the same layout), or nothing can be done (no line
 * on a host that does not scroll, its card not rendered): the caller then
 * restores the px, as before.
 */
export function restoreGridTopTitle(
    host: HTMLElement,
    grid: HTMLElement,
    anchor: GridTopTitleAnchor
): HTMLElement | null {
    if (gridTopLine(host) === null) return null;
    const layout = gridLayoutOf(grid);
    if (!layout || layout === anchor.layout) return null;
    // No `CSS.escape` selector: a key is any provider id; one pass, no layout.
    const card = Array.from(cardsOf(grid)).find(
        (candidate) => candidate.dataset['catalogFocusKey'] === anchor.key
    );
    if (!card) return null;
    scrollGridCardToLine(host, card);
    return card;
}
