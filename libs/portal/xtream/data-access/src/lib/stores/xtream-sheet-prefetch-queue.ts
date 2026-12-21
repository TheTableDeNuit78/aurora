/**
 * C145 d2: two sheets asked at once at most; of those waiting, only the
 * latest — the card the pointer rests on now; `urgent` (the button went down
 * on the card) at once. A sheet being asked is not asked twice.
 *
 * Moved as is out of `xtream-sheet-prefetch.ts` (H26 4-R9, 27 Nov 2026), which
 * the hover's position read took past eslint's 400 lines; still exported
 * from there.
 */
export function createSheetPrefetchQueue(limit = 2) {
    const running = new Set<string>();
    let waiting: { key: string; run: () => Promise<void> } | null = null;
    const start = (key: string, run: () => Promise<void>): void => {
        running.add(key);
        void run()
            .catch(() => undefined)
            .finally(() => {
                running.delete(key);
                const next = waiting;
                if (!next || running.size >= limit) return;
                waiting = null;
                if (!running.has(next.key)) start(next.key, next.run);
            });
    };
    return {
        push(key: string, run: () => Promise<void>, urgent: boolean): void {
            if (running.has(key)) return;
            if (urgent || running.size < limit) {
                if (waiting?.key === key) waiting = null;
                start(key, run);
            } else waiting = { key, run };
        },
        running: (): readonly string[] => [...running],
        waiting: (): string | null => waiting?.key ?? null,
    };
}
