import { DestroyRef, inject } from '@angular/core';

const GUIDE_AGE_CHECK_MS = 60 * 60 * 1000;
/** The hour is read on the clock: a PC that slept is seen soon after it wakes. */
const CLOCK_LOOK_MS = 5 * 60 * 1000;

/**
 * Closed, Aurora stays in the notification area, open for days, while a guide
 * covers about one: looked at only at the launch, its age left every programme
 * on air empty the next day. Asks again every hour, until destroyed.
 * Call from an injection context.
 */
export function startGuideAgeChecks(check: () => void): void {
    let checkedAt = Date.now();
    const timer = setInterval(() => {
        if (Date.now() - checkedAt < GUIDE_AGE_CHECK_MS) return;
        checkedAt = Date.now();
        check();
    }, CLOCK_LOOK_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
}
