import { DestroyRef, inject } from '@angular/core';

const GUIDE_AGE_CHECK_MS = 60 * 60 * 1000;
/** The hour is read on the clock: a PC that slept is seen soon after it wakes. */
const CLOCK_LOOK_MS = 5 * 60 * 1000;

/**
 * Closed, Aurora stays in the notification area, open for days, while a guide
 * covers about one: looked at only at the launch, its age left every programme
 * on air empty the next day. Asks again every hour, until destroyed.
 * During a game (idea 148), it asks once, at the end of it.
 * Call from an injection context.
 */
export function startGuideAgeChecks(check: () => void): void {
    let checkedAt = Date.now();
    let waits = false;
    let destroyed = false;
    const timer = setInterval(() => {
        if (waits || Date.now() - checkedAt < GUIDE_AGE_CHECK_MS) return;
        waits = true;
        void Promise.resolve(window.electron?.whenGameOver?.())
            .catch(() => undefined)
            .then(() => {
                waits = false;
                checkedAt = Date.now();
                if (!destroyed) check();
            });
    }, CLOCK_LOOK_MS);
    inject(DestroyRef).onDestroy(() => {
        destroyed = true;
        clearInterval(timer);
    });
}
