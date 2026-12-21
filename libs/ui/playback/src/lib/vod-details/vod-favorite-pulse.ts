import { DestroyRef, inject, signal } from '@angular/core';

/** The old star's beat. */
const FAVORITE_PULSE_MS = 220;

/** The old star's beat, 220 ms after a press (the Xtream sheet's). */
export function createVodFavoritePulse() {
    const active = signal(false);
    let timer: ReturnType<typeof setTimeout> | undefined;
    inject(DestroyRef).onDestroy(() => clearTimeout(timer));
    return {
        active: active.asReadonly(),
        beat(): void {
            active.set(true);
            clearTimeout(timer);
            timer = setTimeout(() => active.set(false), FAVORITE_PULSE_MS);
        },
    };
}
