import {
    DestroyRef,
    inject,
    InjectionToken,
    signal,
    type Signal,
} from '@angular/core';
import { phoneApp } from '@iptvnator/shared/interfaces';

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
        const app = phoneApp();
        const calm = signal(app?.calm === true);
        if (app) {
            const onApp = (event: Event) => {
                if ((event as CustomEvent).detail?.order === 'calm') {
                    calm.set(phoneApp()?.calm === true);
                }
            };
            window.addEventListener('aurora:app', onApp);
            inject(DestroyRef).onDestroy(() =>
                window.removeEventListener('aurora:app', onApp)
            );
        }
        return calm.asReadonly();
    },
});
