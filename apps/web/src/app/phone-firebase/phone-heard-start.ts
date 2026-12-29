import {
    EnvironmentInjector,
    inject,
    provideAppInitializer,
    type EnvironmentProviders,
} from '@angular/core';
import { phoneApp } from '@iptvnator/shared/interfaces';

/** The first screen and its pictures first. */
const START_MS = 20_000;

/**
 * The phone app takes, once a day, the titles his PCs heard in French (4.7):
 * looked at after the start, and each time the app comes back — it may stay
 * open for days. Everything else loads with the first look (`phone-heard`).
 */
export function providePhoneHeardTitles(): EnvironmentProviders {
    return provideAppInitializer(() => {
        if (!phoneApp()) return;
        const injector = inject(EnvironmentInjector);
        const look = () => {
            if (document.hidden) return;
            void import('./phone-firebase.service').then(
                ({ PhoneFirebaseService }) =>
                    injector.get(PhoneFirebaseService).hear(),
                () => undefined
            );
        };
        setTimeout(look, START_MS);
        document.addEventListener('visibilitychange', look);
    });
}
