/**
 * 4-11 (C123 1, Hugo, 24 Nov 2026: « Un oui ») — where a new list of Films
 * or Series starts: another category, sort, search or filter. With the
 * showcase, the lead (the showcase and the page title) and the header scroll
 * in the grid's own box; going back to its very top brought the showcase
 * back at each category picked. As the old Aurora's grid did
 * (`VirtualGrid.tsx:386-401`, D559), the new list starts at the grid's first
 * row, right under the header held below the bar — and only when the page
 * had gone past it: higher up, nothing moves.
 */

const LEAD = '[data-test-id="catalog-showcase-lead"]';

/**
 * The offset to scroll the grid to for a new list, or `null` to leave it
 * where it is. Without a lead in the grid (no showcase, a filter's state
 * standing in the cards' place), the top, as before.
 */
export function newListScrollTop(grid: HTMLElement): number | null {
    const lead = grid.querySelector<HTMLElement>(LEAD);
    if (!lead) {
        return 0;
    }
    // The header sticks under the bar (`top: var(--workspace-bar-band)`): its
    // computed `top` says how far down. The phone's scrolls with the page, in
    // a grid that starts below the bar: its `top` still says where the bar
    // ends, and counting it left the showcase's last pixels and the title on
    // screen, the filters 90 px down (the 1, 14 Dec 2026: the e2e's
    // `sousLesFiltres` red, `notes/fenetre-1-14dec/groupe-5/t411-diag/`).
    const header = grid.querySelector<HTMLElement>('.catalog-showcase-header');
    const view = grid.ownerDocument.defaultView;
    const style = header && view ? view.getComputedStyle(header) : null;
    const stuckAt =
        style && style.position === 'sticky' ? parseFloat(style.top) : 0;
    const leadBottom =
        lead.getBoundingClientRect().bottom -
        grid.getBoundingClientRect().top +
        grid.scrollTop;
    const start = Math.max(
        0,
        Math.round(leadBottom - (Number.isFinite(stuckAt) ? stuckAt : 0))
    );
    return grid.scrollTop > start ? start : null;
}

/**
 * Scrolls `grid` for a new list and tells `placed` the offset it set, or
 * `null` when the page stays where it is. Without a lead, at once to the top,
 * as before. With one, once the new list is drawn — a search hides the
 * showcase (D558), and the lead measured before would be the old, taller one —
 * but before it is painted: a frame later, it first showed as far down as the
 * old one had gone (5-FILMS-LISTE-NEUVE-PLACE-1RE-IMAGE-F7).
 */
export function scrollForNewList(
    grid: HTMLElement | null,
    placed: (top: number | null) => void,
    afterRender: (run: () => void) => void
): void {
    if (!grid?.querySelector(LEAD)) {
        placed(0);
        grid?.scrollTo?.({ top: 0 });
        return;
    }
    afterRender(() => {
        const top = newListScrollTop(grid);
        placed(top);
        if (top !== null) grid.scrollTo?.({ top });
    });
}
