import { layOutRowsAbove } from './grid-rows-above';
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
 * Not quite true in the same one either: on a page made anew, the rows not
 * drawn yet count for a guessed height (`grid-rows-above.ts`), and the px
 * came back up to 54px off (read in the app on 20 Dec 2026).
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
    /** Its top from the line then, in px: negative when half hidden. */
    readonly fromLine: number;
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

/**
 * The title at the top (`card`, when the grid keeps another one of that row)
 * and the layout it is there in; null at the top of the page.
 */
export function gridTopTitleAnchor(
    host: HTMLElement,
    grid: HTMLElement,
    card = gridTopTitleCard(host, grid)
): GridTopTitleAnchor | null {
    const key = card?.dataset['catalogFocusKey'];
    const line = gridTopLine(host);
    const layout = gridLayoutOf(grid);
    if (!card || !key || line === null || !layout) return null;
    const fromLine = card.getBoundingClientRect().top - line;
    return { key, layout, fromLine };
}

/**
 * Brings the anchor's title back — to the line when the layout changed since,
 * to its very place in the same one — and gives its card (the grid keeps it
 * for its next change of size); null when nothing can be done (no line on a
 * host that does not scroll, its card not rendered): the caller then restores
 * the px, as before. The rows above get their real height first: placed on
 * guessed ones, the title was pushed a row down (`grid-rows-above.ts`).
 */
export function restoreGridTopTitle(
    host: HTMLElement,
    grid: HTMLElement,
    anchor: GridTopTitleAnchor
): HTMLElement | null {
    if (gridTopLine(host) === null) return null;
    const layout = gridLayoutOf(grid);
    if (!layout) return null;
    // No `CSS.escape` selector: a key is any provider id; one pass, no layout.
    const card = Array.from(cardsOf(grid)).find(
        (candidate) => candidate.dataset['catalogFocusKey'] === anchor.key
    );
    if (!card) return null;
    layOutRowsAbove(host, grid, card);
    const fromLine = layout === anchor.layout ? anchor.fromLine : 0;
    scrollGridCardToLine(host, card, fromLine);
    return card;
}
