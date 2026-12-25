import { GRID_REST_MS, GridRest } from './grid-held-rows';
import { gridLook, GridRowsLayout } from './grid-near-rows';
import { gridCards } from './grid-window';

type GridLook = Pick<GridRowsLayout, 'look' | 'columns'>;

/**
 * The look with the number of the columns for their width. They share the room
 * there is (`1fr`): one pixel more makes each of them wider, and every title
 * stays in its row.
 */
export function gridShape({ look, columns }: GridLook): string {
    return [columns, ...look.split('|').slice(1)].join('|');
}

/** Drawn as `before`, its columns only wider or narrower since. */
function isStretched(
    before: GridLook,
    host: HTMLElement,
    grid: HTMLElement
): boolean {
    const view = host.ownerDocument.defaultView;
    const cards = gridCards(grid);
    if (!view || !cards.length) return false;
    const now = gridLook(host, view.getComputedStyle(grid), cards);
    return now.look !== before.look && gridShape(now) === gridShape(before);
}

/**
 * Has the grid read again when its size, or its host's, is another.
 *
 * 5-FILMS-COLONNE-TIREE-A-COUP-F6: the column beside the grid dragged, at each
 * pixel the rows kept were dropped, every card measured again and the page
 * drawn anew: a frame of 38 to 69 ms on Films (25 Dec 2026). The browser
 * stretches the cards alone; they are read once it is over.
 */
export class GridResizes {
    private observer: ResizeObserver | null = null;
    private watched: HTMLElement | null = null;
    private stretched: ReturnType<typeof setTimeout> | undefined;

    constructor(
        private readonly host: HTMLElement,
        private readonly rest: GridRest,
        private readonly measure: () => void,
        /** The rows as drawn; null until they are read for this very page. */
        private readonly drawn: () => GridRowsLayout | null
    ) {}

    watch(grid: HTMLElement | null): void {
        if (!grid || grid === this.watched) return;
        this.watched = grid;
        if (typeof ResizeObserver === 'undefined') return;
        this.observer ??= new ResizeObserver(() => this.resized());
        this.observer.observe(this.host);
        this.observer.observe(grid);
    }

    stop(): void {
        clearTimeout(this.stretched);
        this.observer?.disconnect();
    }

    private resized(): void {
        clearTimeout(this.stretched);
        const { host, watched, measure } = this;
        const before = this.drawn();
        if (before && watched && isStretched(before, host, watched)) {
            // Nor does a row join: it would have them all read, each time.
            this.rest.moved();
            this.stretched = setTimeout(measure, GRID_REST_MS);
        } else measure();
    }
}
