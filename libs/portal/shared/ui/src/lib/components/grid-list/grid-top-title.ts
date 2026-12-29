/**
 * C123 2 (Hugo, 24 Nov 2026: « deux oui »): a new cover size keeps the same
 * title at the top of Films and Series. The old Aurora did it for its
 * virtual grid (D1207, `VirtualGrid.tsx:355-420`): the first title of the row
 * under what stays stuck at the top, even half hidden, scrolled back to that
 * place once the new layout is drawn.
 *
 * Here the line is read, not learnt: the scroller's top, its border, its
 * own `scroll-padding-top` (the bar), then the cards' `scroll-margin-top`
 * (the sticky header's height) — together the line focus scrolling stops a
 * card at (`grid-list.component.scss`, 4-FILMS-TAB-EN-TETE-SAUTE-F4). A host
 * that does not scroll (in the Favorites, where their page does) has no line:
 * nothing is kept. Films and Series scroll theirs, on a phone too.
 */

/** Cards of one row share their top; a hovered card is lifted by 3px. */
const SAME_ROW_PX = 8;

function cardsOf(grid: HTMLElement): NodeListOf<HTMLElement> {
    return grid.querySelectorAll<HTMLElement>(':scope > mat-card');
}

/** The line the cards scroll under, in viewport px; null if the host does not scroll. */
export function gridTopLine(host: HTMLElement): number | null {
    const view = host.ownerDocument.defaultView;
    if (!view) return null;
    const style = view.getComputedStyle(host);
    if (!/(auto|scroll|overlay)/.test(style.overflowY)) return null;
    const padding = Number.parseFloat(style.scrollPaddingTop) || 0;
    const card = host.querySelector<HTMLElement>('.grid-list__grid > mat-card');
    const margin = card
        ? Number.parseFloat(view.getComputedStyle(card).scrollMarginTop) || 0
        : 0;
    return host.getBoundingClientRect().top + host.clientTop + padding + margin;
}

/**
 * The card whose title is at the top: the first of the row the line crosses
 * (or of the next row, when that one is wholly above it). Null while the
 * first card is still below the line — the top of the page, nothing to keep —
 * or with no card past the line.
 *
 * Rows go down in DOM order: a binary search reads O(log n) boxes, 11 for
 * 2 000 cards, never one per card.
 */
export function gridTopTitleCard(
    host: HTMLElement,
    grid: HTMLElement
): HTMLElement | null {
    const line = gridTopLine(host);
    if (line === null) return null;
    const cards = cardsOf(grid);
    if (cards.length === 0) return null;
    const top = (index: number) => cards[index].getBoundingClientRect().top;
    if (top(0) >= line) return null;

    // The last card whose top is at or above the line.
    let low = 0;
    let high = cards.length - 1;
    while (low < high) {
        const middle = (low + high + 1) >> 1;
        if (top(middle) <= line) low = middle;
        else high = middle - 1;
    }

    // Back to the start of its row.
    const rowTop = top(low);
    let start = low;
    while (start > 0 && Math.abs(top(start - 1) - rowTop) < SAME_ROW_PX) {
        start -= 1;
    }

    // That row shows below the line: its first card. Wholly above it (its
    // cards end before the line): the next row's first card.
    let index = start;
    while (
        index < cards.length &&
        Math.abs(top(index) - rowTop) < SAME_ROW_PX
    ) {
        if (cards[index].getBoundingClientRect().bottom > line) {
            return cards[start];
        }
        index += 1;
    }
    return index < cards.length ? cards[index] : null;
}

/**
 * True when the card is still on the page, in the same row as `other` (a
 * card lifted by the pointer stays in its row).
 */
export function inSameGridRow(card: HTMLElement, other: HTMLElement): boolean {
    if (!card.isConnected) return false;
    const top = card.getBoundingClientRect().top;
    return Math.abs(top - other.getBoundingClientRect().top) < SAME_ROW_PX;
}

/**
 * Scrolls the host by the card's distance to the line: its top lands on it,
 * or `fromLine` px from it (negative: that much hidden above). Never
 * `scrollIntoView`, which would scroll the clipped ancestors too.
 */
export function scrollGridCardToLine(
    host: HTMLElement,
    card: HTMLElement,
    fromLine = 0
): void {
    if (!card.isConnected) return;
    const line = gridTopLine(host);
    if (line === null) return;
    const distance = card.getBoundingClientRect().top - line - fromLine;
    if (Math.abs(distance) >= 0.5) host.scrollTop += distance;
}

/**
 * 3R-E2E-A11Y-RETOUR-FICHE-HAUTEUR-226-F2: the card the focus is given back
 * to, back from a detail, whole in the view — a keyboard user sees where the
 * focus is (WCAG 2.4.11). The way back keeps the title at the top, not the
 * focused card: rows above not drawn yet, a list grown meanwhile, and the
 * card came back cut under the sticky header (1 traced run in 12, 21 Dec
 * 2026). Hidden above the line: its top brought to the line. Past the bottom:
 * up by what is hidden, never past the line. In view: nothing moves. Never
 * `scrollIntoView` (the clipped ancestors would scroll too). True when the
 * host scrolled.
 */
export function revealGridCard(host: HTMLElement, card: HTMLElement): boolean {
    if (!card.isConnected || !host.contains(card)) return false;
    const line = gridTopLine(host);
    if (line === null) return false;
    const box = card.getBoundingClientRect();
    const bottom =
        host.getBoundingClientRect().top + host.clientTop + host.clientHeight;
    let distance = 0;
    if (box.top < line) distance = box.top - line;
    else if (box.bottom > bottom) {
        distance = Math.min(box.bottom - bottom, box.top - line);
    }
    if (Math.abs(distance) < 0.5) return false;
    host.scrollTop += distance;
    return true;
}
