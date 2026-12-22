import {
    EnvironmentInjector,
    inject,
    provideAppInitializer,
    type EnvironmentProviders,
} from '@angular/core';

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
        setTimeout(
            () =>
                void import('./xtream-daily-update-runtime').then(
                    (runtime) => runtime.startXtreamDailyUpdate(injector),
                    () => undefined
                ),
            delay
        );
    });
}
