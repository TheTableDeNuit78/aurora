import {
    DestroyRef,
    inject,
    InjectionToken,
    signal,
    type Signal,
} from '@angular/core';
import { phoneApp } from '@iptvnator/shared/interfaces';

const isCalm = () => phoneApp()?.calm === true;

/** At each word of the app about it, its state said first; answers its end. */
function onCalmWord(tell: () => void): () => void {
    const onApp = (event: Event) => {
        if ((event as CustomEvent).detail?.order === 'calm') tell();
    };
    window.addEventListener('aurora:app', onApp);
    return () => window.removeEventListener('aurora:app', onApp);
}

/**
 * The phone app's own phone is hot, short of battery or saving it
 * (`CalmMode.java`; the mobile app, 3.22): true, the page does nothing by
 * itself that can wait. Never true in a browser, which cannot know.
 *
 * What only the look needs is in the sheets: `.phone-calm` on `<html>`.
 */
export const PHONE_CALM = new InjectionToken<Signal<boolean>>('PHONE_CALM', {
    providedIn: 'root',
    factory: () => {
        const calm = signal(isCalm());
        if (phoneApp()) {
            inject(DestroyRef).onDestroy(onCalmWord(() => calm.set(isCalm())));
        }
        return calm.asReadonly();
    },
});

/**
 * Runs what only gets a next click ready (4.76): at once, or, on a phone hot
 * or short of battery, when that is over. The click never waits for it: it
 * does its own work, as where nothing was made ready.
 */
export function oncePhoneRests(run: () => void): void {
    if (!isCalm()) {
        run();
        return;
    }
    const stop = onCalmWord(() => {
        if (isCalm()) return;
        stop();
        run();
    });
}
