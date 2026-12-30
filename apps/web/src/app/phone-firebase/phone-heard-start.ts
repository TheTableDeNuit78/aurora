import {
    EnvironmentInjector,
    inject,
    provideAppInitializer,
    type EnvironmentProviders,
} from '@angular/core';
import { phoneApp } from '@iptvnator/shared/interfaces';

/** The first screen first; what is read waits for a quiet moment besides. */
const START_MS = 5_000;

/**
 * The phone app looks at his Firebase backup after the start, and each time it
 * comes back — it may stay open for days: what his PC changed since (4.65),
 * then, once a day, the titles his PCs heard in French (4.7). Everything else
 * loads with the first look (`phone-firebase`, `phone-heard`).
 */
export function providePhoneHeardTitles(): EnvironmentProviders {
    return provideAppInitializer(() => {
        if (!phoneApp()) return;
        const injector = inject(EnvironmentInjector);
        const look = () => {
            if (document.hidden) return;
            void import('./phone-firebase.service').then(
                async ({ PhoneFirebaseService }) => {
                    const firebase = injector.get(PhoneFirebaseService);
                    await firebase.rereadQuietly();
                    await firebase.hear();
                },
                () => undefined
            );
        };
        setTimeout(look, START_MS);
        document.addEventListener('visibilitychange', look);
    });
}
