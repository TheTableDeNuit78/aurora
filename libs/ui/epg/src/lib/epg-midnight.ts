import type { WritableSignal } from '@angular/core';

/**
 * DEFAUT-GUIDE-RESTE-SUR-LA-VEILLE-F8 — a view of the day left open past
 * midnight kept the day before, and the programme on air was no longer in it.
 * Each one moves its clock on with this, which says whether midnight just took
 * today away from the day shown. `isToday` must read `nowMs`. What follows is
 * the view's own: left on now, it goes on to the new day with it; moved
 * elsewhere, it stays, and says its date.
 */
export function midnightPasses(
    nowMs: WritableSignal<number>,
    isToday: () => boolean
): boolean {
    const wasToday = isToday();
    nowMs.set(Date.now());
    return wasToday && !isToday();
}
