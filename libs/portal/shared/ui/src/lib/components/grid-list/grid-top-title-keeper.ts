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
     * That title back at the top — on the line when the layout changed since
     * (a cover size chosen in Settings, a wider window), at its very place
     * otherwise; false when it cannot be: the caller restores the px.
     */
    restore(anchor: GridTopTitleAnchor): boolean;
}

/** What it asks of the grid's rows: the ones it needs may not be drawn. */
export interface GridTopTitleRows {
    synchronize(): void;
    /** Draws the row of the title with that key, on the line. */
    showKey(key: string): void;
    /** The cards drawn at another size: the rows around that title too. */
    settle(): void;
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
    rows: () => GridTopTitleRows,
    /** A title is back at its place: the grid's page may be just back too. */
    placed: () => void = () => undefined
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
     * element) no longer shows its key. The page notes that same title on
     * its way to Settings: two sizes chosen there one after the other
     * drifted just as well (20 Dec 2026).
     */
    let kept: KeptTitle | null = null;
    const topCard = (grid: HTMLElement): HTMLElement | null => {
        const top = gridTopTitleCard(host, grid);
        return top &&
            kept &&
            keyOf(kept.card) === kept.key &&
            inSameGridRow(kept.card, top)
            ? kept.card
            : top;
    };
    return {
        keep(change) {
            const grid = host.querySelector<HTMLElement>('.grid-list__grid');
            const card = grid ? topCard(grid) : null;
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
                    rows().settle();
                    scrollGridCardToLine(host, card);
                    host.style.overflowAnchor = '';
                    if (card.isConnected) kept = { card, key };
                    rows().synchronize();
                },
                { injector }
            );
        },
        anchor() {
            const grid = host.querySelector<HTMLElement>('.grid-list__grid');
            return grid ? gridTopTitleAnchor(host, grid, topCard(grid)) : null;
        },
        restore(anchor) {
            rows().showKey(anchor.key);
            const grid = host.querySelector<HTMLElement>('.grid-list__grid');
            const card = grid ? restoreGridTopTitle(host, grid, anchor) : null;
            if (!card) return false;
            // The title brought back is the one the next change keeps, as
            // after a change of its own: seldom the first of its row.
            kept = { card, key: anchor.key };
            rows().synchronize();
            placed();
            return true;
        },
    };
}
