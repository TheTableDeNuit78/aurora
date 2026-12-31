import { signal, untracked } from '@angular/core';

/** More rows than these come near at once (a jump): all in one frame. */
export const GRID_PACED_ROWS = 2;

/**
 * 5-TEL-FILMS-DEFILER-IMAGE-50MS-F1 (Hugo, 30 Dec 2026: what drags on the
 * phone, as smooth as it can be). By touch, each row that came near was built
 * whole in one frame, 1250px below the screen: 50 to 67 ms of it with the
 * processor four times slower, three pictures missed under the finger. Its
 * cards come in two frames instead, twice as many once a second row waits.
 */
export class GridRowPace {
    /** The place after the last card the page had, a frame ago. */
    private readonly built = signal(0);
    private frame: { readonly cancel: () => void } | null = null;
    private end = 0;

    /**
     * The place after the last card to draw now, when the near rows go to
     * `end`: at least to `seen`, where the screen stops.
     */
    upTo(end: number, seen: number, columns: number): number {
        const built = this.built();
        const late = end - built;
        if (!built || late <= 0 || late > GRID_PACED_ROWS * columns) return end;
        const step = Math.ceil(columns / 2) * Math.ceil(late / columns);
        return Math.min(end, Math.max(seen, built + step));
    }

    /** The page has its cards up to `end`: the next ones may join them. */
    drawn(view: Window, end: number): void {
        this.end = end;
        if (this.frame || end === untracked(this.built)) return;
        const id = view.requestAnimationFrame(() => {
            this.frame = null;
            this.built.set(this.end);
        });
        this.frame = { cancel: () => view.cancelAnimationFrame(id) };
    }

    stop(): void {
        this.frame?.cancel();
    }
}
