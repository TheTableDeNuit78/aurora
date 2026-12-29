import { effect } from '@angular/core';
import { phoneApp } from '@iptvnator/shared/interfaces';

/**
 * The phone app keeps the phone upright and the time in sight, « sauf pour le
 * lecteur » (Hugo, 8 Dec 2026 at 13:04): it is told when the big player comes
 * and goes (`PhoneScreen.java`). An injection context; nothing in a browser.
 */
export function tellPhoneApp(big: () => boolean): void {
    const app = phoneApp();
    if (!app) {
        return;
    }
    // A page starts without a player, and the app knows it.
    let told = false;
    effect(() => {
        const now = big();
        if (now !== told) {
            told = now;
            app.tell('player', now);
        }
    });
}
