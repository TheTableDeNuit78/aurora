import { gridItemKey, NearRows, readGridRows } from './grid-near-rows';
import { gridCards } from './grid-window';

/**
 * 5-FICHE-QUITTEE-LISTE-REVIENT-F3, on the PC: the near rows alone
 * (`grid-near-rows.ts`) give a list back at once, but a wheel then built and
 * dropped a row of cards at each step: down Films it lost 1 045 ms, 288 with
 * every card there (23 Dec 2026). So a row drawn stays, and the ones missing
 * join it while the list rests: the wheel finds every card, as before.
 */

/** Nothing joins the page this soon after the list moved. */
export const GRID_REST_MS = 150;
/** `grid-list.component.scss`: skipped off the screen. */
const MEASURED = 'grid-card--measured';

/**
 * The near rows, and those already on the page (`held`) when they touch. Far
 * from them (the bar dragged, a list given back lower), the near ones alone.
 */
export function withHeldRows(near: NearRows, held: NearRows | null): NearRows {
    if (!held || held.end < near.start || near.end < held.start) return near;
    return {
        start: Math.min(near.start, held.start),
        end: Math.max(near.end, held.end),
    };
}

/**
 * One row more than `held`, on the side that reaches the least far from the
 * `near` ones; null once all the `rows` are there.
 */
export function oneMoreRow(
    held: NearRows,
    near: NearRows,
    rows: number
): NearRows | null {
    const { start, end } = held;
    if (start <= 0 && end >= rows) return null;
    const above = near.start - start <= end - near.end;
    return start > 0 && (above || end >= rows)
        ? { start: start - 1, end }
        : { start, end: end + 1 };
}

/** The same list, or the same one grown longer: its rows are where they were. */
export function isListGrown(
    before: readonly object[],
    now: readonly object[]
): boolean {
    if (before === now) return true;
    const last = before.length - 1;
    return (
        last >= 0 &&
        now.length > last &&
        gridItemKey(before[0]) === gridItemKey(now[0]) &&
        gridItemKey(before[last]) === gridItemKey(now[last])
    );
}

/** The rows on the page, for one list in one look: another one starts anew. */
export class HeldGridRows {
    private held: {
        readonly rows: NearRows;
        readonly near: NearRows;
        readonly items: readonly object[];
        readonly look: string;
    } | null = null;

    /** The rows to draw, now that those are `near`. */
    hold(near: NearRows, items: readonly object[], look: string): NearRows {
        const before = this.held;
        const same = before?.look === look && isListGrown(before.items, items);
        const rows = withHeldRows(near, same ? before.rows : null);
        this.held = { rows, near, items, look };
        return rows;
    }

    /** One row more for the next {@link hold}; false once all are there. */
    grow(rows: number): boolean {
        const { held } = this;
        const more = held && oneMoreRow(held.rows, held.near, rows);
        if (!more) return false;
        this.held = { ...held, rows: more };
        return true;
    }

    clear(): void {
        this.held = null;
    }
}

/**
 * The cards already measured. To be measured a card has to be laid out, off
 * the screen too; left so, the 300 kept were all painted at each frame: down
 * Films the wheel lost 1 408 ms, 327 without them (23 Dec 2026). Once a frame
 * has shown it, the browser remembers a card's size (`contain-intrinsic-size:
 * auto`): it may skip it again, its row stays as tall.
 */
export class MeasuredCards {
    /** The title each card was shown with. */
    private readonly titles = new WeakMap<Element, object>();
    private shown: Element[] = [];

    /** A frame is about to show these `cards`, `cells` their titles. */
    show(cards: readonly HTMLElement[], cells: readonly object[]): void {
        // On a hidden page, a card has no size to remember.
        if (!(cards[0]?.offsetHeight > 0)) return;
        cards.forEach((card, at) => {
            if (this.titles.has(card) || !cells[at]) return;
            this.titles.set(card, cells[at]);
            this.shown.push(card);
        });
    }

    /** That frame is over: off the screen, they are skipped again. */
    keep(): void {
        for (const card of this.shown) {
            if (this.titles.has(card)) card.classList.add(MEASURED);
        }
        this.shown = [];
    }

    /** {@link readGridRows}, each card it has to measure laid out first. */
    read(
        host: HTMLElement,
        grid: HTMLElement,
        cells: readonly object[],
        look: string | undefined
    ): ReturnType<typeof readGridRows> {
        const cards = gridCards(grid);
        this.renew(cards, cells);
        const seen = readGridRows(host, grid);
        // In another look, a card skipped still has its height of before.
        const stale = seen && seen.layout.look !== look && this.renew(cards);
        return stale ? readGridRows(host, grid) : seen;
    }

    /**
     * Those with another title in `cells` are laid out again, every one
     * without `cells`; true when one of them was skipped.
     */
    private renew(
        cards: readonly Element[],
        cells?: readonly object[]
    ): boolean {
        let skipped = false;
        cards.forEach((card, at) => {
            const title = this.titles.get(card);
            if (!title || title === cells?.[at]) return;
            this.titles.delete(card);
            skipped ||= card.classList.contains(MEASURED);
            card.classList.remove(MEASURED);
        });
        return skipped;
    }
}

/**
 * Runs `step` once the list rests and the page is idle, after a frame that
 * `frame` was told of; asked again while one waits, it waits no more. Never
 * without `requestIdleCallback` (Safari, jest): a row is then built when the
 * wheel reaches it.
 *
 * `over`: a frame has shown what `frame` was told of. At rest, before each
 * step; and while the list moves, a frame after the rows were drawn
 * (5-MOLETTE-FILMS-1RE-DESCENTE-CARTE-F8; Hugo, 24 Dec 2026: a wheel is judged
 * by its pictures). It waited for a rest: down Films without a pause, the 200
 * cards drawn were all painted, wherever they were, to the last.
 */
export class GridRest {
    private movedAt = performance.now();
    private scrolled = false;
    /** Rows drawn as the list moved, which no frame has shown yet. */
    private drawn = false;
    private passing = false;
    private waiting = false;
    private stopped = false;

    constructor(
        private readonly view: Window | null,
        private readonly frame: () => void,
        private readonly over: () => void,
        private readonly step: () => void
    ) {}

    moved(): void {
        this.scrolled = true;
        this.movedAt = performance.now();
    }

    /** Rows were drawn: shown then over as the list moves, a step at rest. */
    drew(): void {
        this.ask();
        this.drawn =
            this.view?.localStorage?.getItem('f6-de-cote') !== 'avant' &&
            this.scrolled &&
            performance.now() - this.movedAt < GRID_REST_MS;
        if (!this.passing) this.pass();
    }

    ask(): void {
        const { view } = this;
        if (this.waiting || typeof view?.requestIdleCallback !== 'function') {
            return;
        }
        this.waiting = true;
        const left = this.movedAt + GRID_REST_MS - performance.now();
        const next = () =>
            view.requestAnimationFrame(() => {
                if (!this.stopped) this.frame();
                view.requestIdleCallback(() => this.run());
            });
        if (left > 0) view.setTimeout(next, left);
        else next();
    }

    stop(): void {
        this.stopped = true;
    }

    private pass(): void {
        const { view } = this;
        this.passing = this.drawn && !!view;
        this.drawn = false;
        if (!this.passing) return;
        view?.requestAnimationFrame(() => {
            if (this.stopped) return;
            this.frame();
            view.requestAnimationFrame(() => {
                if (this.stopped) return;
                this.over();
                // Those drawn meanwhile.
                this.pass();
            });
        });
    }

    private run(): void {
        this.waiting = false;
        if (this.stopped) return;
        // Moved while this waited: from its last move again.
        if (performance.now() - this.movedAt < GRID_REST_MS) {
            this.ask();
            return;
        }
        this.over();
        this.step();
    }
}
