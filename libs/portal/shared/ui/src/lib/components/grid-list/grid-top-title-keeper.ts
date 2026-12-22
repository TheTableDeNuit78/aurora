import { Injector, afterNextRender, inject } from '@angular/core';
import {
    gridTopTitleCard,
    inSameGridRow,
    scrollGridCardToLine,
} from './grid-top-title';
import {
    GridTopTitleAnchor,
    gridTopTitleAnchor,
    restoreGridTopTitle,
} from './grid-top-title-anchor';

/** What the grid lends its page for the title at its top (C123 2). */
export interface GridTopTitleKeeper {
    /**
     * `change` draws the cards at another size; the title at the top before
     * it is at the top after it, once the new layout is drawn. The browser's
     * own scroll anchoring is off meanwhile: it would hold another node. At
     * the top of the page, nothing is kept and nothing moves.
     */
    keep(change: () => void): void;
    /**
     * 4-12-RETOUR-REGLAGES-F4: the title at the top and the layout it is
     * there in, for the page to keep past its own end; null at the top.
     */
    anchor(): GridTopTitleAnchor | null;
    /**
     * That title back at the top when the layout changed since (a cover size
     * chosen in Settings, a wider window); false: the px are right, or there
     * is nothing to do — the caller restores them.
     */
    restore(anchor: GridTopTitleAnchor): boolean;
}

/** The title a change kept, and the key it showed then. */
interface KeptTitle {
    readonly card: HTMLElement;
    readonly key: string | undefined;
}

const keyOf = (card: HTMLElement) => card.dataset['catalogFocusKey'];

/** Built in the grid's injection context: `afterNextRender` needs it. */
export function createGridTopTitleKeeper(
    host: HTMLElement,
    synchronize: () => void
): GridTopTitleKeeper {
    const injector = inject(Injector);
    /*
     * The title the last change kept. Once the columns change it is seldom
     * the first of its row; while that row stays the top one, the next
     * change keeps it again. Taking the row's first card instead drifted:
     * medium → large → medium came back a row higher (4-12, 16 Dec 2026),
     * as the old Aurora's grid did (its anchor re-written on every scroll,
     * its own included). Scrolled to another row, the row's first card
     * again; a card re-used for another title (a new list in the same
     * element) no longer shows its key.
     */
    let kept: KeptTitle | null = null;
    return {
        keep(change) {
            const grid = host.querySelector<HTMLElement>('.grid-list__grid');
            const top = grid ? gridTopTitleCard(host, grid) : null;
            const card =
                top &&
                kept &&
                keyOf(kept.card) === kept.key &&
                inSameGridRow(kept.card, top)
                    ? kept.card
                    : top;
            kept = null;
            if (!card) {
                change();
                return;
            }
            const key = keyOf(card);
            host.style.overflowAnchor = 'none';
            change();
            afterNextRender(
                () => {
                    scrollGridCardToLine(host, card);
                    host.style.overflowAnchor = '';
                    if (card.isConnected) kept = { card, key };
                    synchronize();
                },
                { injector }
            );
        },
        anchor() {
            const grid = host.querySelector<HTMLElement>('.grid-list__grid');
            return grid ? gridTopTitleAnchor(host, grid) : null;
        },
        restore(anchor) {
            const grid = host.querySelector<HTMLElement>('.grid-list__grid');
            const card = grid ? restoreGridTopTitle(host, grid, anchor) : null;
            if (!card) return false;
            // The title brought back is the one the next change keeps, as
            // after a change of its own: seldom the first of its row.
            kept = { card, key: anchor.key };
            synchronize();
            return true;
        },
    };
}
