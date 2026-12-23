import { gridItemKey, NearRows } from './grid-near-rows';

/**
 * 5-FICHE-QUITTEE-LISTE-REVIENT-F3, on the PC: the near rows alone
 * (`grid-near-rows.ts`) give a list back at once, but a wheel then built and
 * dropped a row of cards at each step: down Films it lost 1 045 ms, 288 with
 * every card there (23 Dec 2026). So a row drawn stays, and the ones missing
 * join it while the list rests: the wheel finds every card, as before.
 */

/** Nothing joins the page this soon after the list moved. */
export const GRID_REST_MS = 150;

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
 * Runs `step` once the list rests and the page is idle; asked again while
 * one waits, it waits no more. Never without `requestIdleCallback` (Safari,
 * jest): a row is then built when the wheel reaches it.
 */
export class GridRest {
    private movedAt = performance.now();
    private waiting = false;
    private stopped = false;

    constructor(
        private readonly view: Window | null,
        private readonly step: () => void
    ) {}

    moved(): void {
        this.movedAt = performance.now();
    }

    ask(): void {
        const { view } = this;
        if (this.waiting || typeof view?.requestIdleCallback !== 'function') {
            return;
        }
        this.waiting = true;
        const left = this.movedAt + GRID_REST_MS - performance.now();
        const idle = () => view.requestIdleCallback(() => this.run());
        if (left > 0) view.setTimeout(idle, left);
        else idle();
    }

    stop(): void {
        this.stopped = true;
    }

    private run(): void {
        this.waiting = false;
        if (this.stopped) return;
        // Moved while this waited: from its last move again.
        if (performance.now() - this.movedAt < GRID_REST_MS) this.ask();
        else this.step();
    }
}
