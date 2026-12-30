import {
    EnvironmentInjector,
    inject,
    provideAppInitializer,
    type EnvironmentProviders,
} from '@angular/core';
import type { WaitedSearchesAfterUpdate } from '@iptvnator/portal/shared/util/tokens';
import type { PhoneArrivalsCheck } from '@iptvnator/portal/xtream/data-access';

/**
 * 3R-TEL-CATALOGUE: the gate of `PWA_CATALOG_RELOAD_GATE` (given in
 * `app.config.ts`, which already holds the data access): the phone's open
 * lists take a catalog the PC changed only once nothing plays — the wait of
 * the day's update, from its chunk, loaded with the first changed catalog
 * (never at the launch). Made in an injection context.
 */
export function catalogReloadGate(): () => Promise<void> {
    const injector = inject(EnvironmentInjector);
    return () =>
        import('./xtream-daily-update-runtime').then((runtime) =>
            runtime.whenNothingPlays(injector)
        );
}

/**
 * Idea 15 (4-15): what « Préparer » calls once an account is up to date
 * (`WAITED_SEARCHES_AFTER_UPDATE`, given in `app.config.ts`) — its waited
 * searches run again, and the series he started looked at (idea 76), from
 * the arrivals' chunk, loaded with the first update by hand (never at the
 * launch). Made in an injection context.
 */
export function waitedSearchesAfterUpdate(): WaitedSearchesAfterUpdate {
    const injector = inject(EnvironmentInjector);
    return (playlistId, outcome, shown) =>
        void import('./xtream-update-arrivals')
            .then((arrivals) =>
                arrivals.sayUpdateArrivals(injector, playlistId, outcome, shown)
            )
            .catch(() => undefined);
}

/**
 * The mobile app, 4.47: what it calls once the lists it updates itself came
 * (`PHONE_ARRIVALS`, given in `app.config.ts`), from the same arrivals, loaded
 * then (never at the launch). Made in an injection context.
 */
export function phoneArrivals(): PhoneArrivalsCheck {
    const injector = inject(EnvironmentInjector);
    return async (news, kept, byNight) => {
        const arrivals = await import('./xtream-phone-arrivals');
        await injector
            .get(arrivals.PhoneArrivalsService)
            .check(news, kept, byNight);
    };
}

/**
 * R5 (C207 b, Hugo, 29 Nov 2026): each Xtream account's catalogs updated once
 * a day, at the launch, after the first image, in the background. The preload
 * hands the delay as a value (-1 in the Electron e2e runs): nothing is asked
 * over IPC before the first card (the launch ratchet). Once it is over, the
 * update's chunk loads and does the rest — the bridge checked, the renderer's
 * idle moment awaited (`startXtreamDailyUpdate`): the startup files carry the
 * delay alone (R-octets-initiaux).
 */
export function provideXtreamDailyUpdate(): EnvironmentProviders {
    return provideAppInitializer(() => {
        // No number (the browser, an older preload, -1): nothing starts.
        const delay = window.electron?.xtreamDailyUpdateStartMs ?? -1;
        if (!(delay >= 0)) return;
        const injector = inject(EnvironmentInjector);
        // The app starts without waiting for it; a chunk that cannot load
        // leaves the catalogs as they are, until the next launch.
        setTimeout(() => {
            void import('./xtream-daily-update-runtime').then(
                (runtime) => runtime.startXtreamDailyUpdate(injector),
                () => undefined
            );
            // 3B-COMPTE-NEUF-PREPARE: a new account's catalogs, prepared in
            // the background (a backup's, the phone's).
            void import('./xtream-first-import-runtime').then(
                (runtime) => runtime.startXtreamFirstImport(injector),
                () => undefined
            );
            // Idea 150: Windows says the downloads that ended while Aurora
            // was not in front of him.
            void import('./download-notices').then(
                (notices) => notices.startDownloadNotices(injector),
                () => undefined
            );
            // Hugo, 20 Dec 2026 at 01:25: the sound tracks of the titles of
            // another language kept for their French, checked in their files.
            void import('./sound-tracks-reading-runtime').then(
                (runtime) => runtime.startSoundTracksReading(injector),
                () => undefined
            );
        }, delay);
    });
}
