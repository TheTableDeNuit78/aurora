import {
    EnvironmentInjector,
    inject,
    provideAppInitializer,
    runInInjectionContext,
    type EnvironmentProviders,
} from '@angular/core';

type IdleScheduler = (run: () => void, options?: { timeout: number }) => number;

/** Once the delay is over, when the renderer has a moment (at most 10 s later). */
function whenIdle(run: () => void): void {
    const idle = (globalThis as { requestIdleCallback?: IdleScheduler })
        .requestIdleCallback;
    if (idle) idle(run, { timeout: 10_000 });
    else setTimeout(run, 0);
}

/**
 * R5 (C207 b, Hugo, 29 Nov 2026): each Xtream account's catalogs updated once
 * a day, at the launch, after the first image, in the background. The preload
 * hands the delay as a value (-1 in the Electron e2e runs): nothing is asked
 * over IPC before the first card (the launch ratchet). The update itself
 * lives in a chunk loaded then, never on the startup path.
 */
export function provideXtreamDailyUpdate(): EnvironmentProviders {
    return provideAppInitializer(() => {
        const electron = typeof window !== 'undefined' ? window.electron : null;
        const delay = electron?.xtreamDailyUpdateStartMs;
        if (
            !electron?.xtreamUpdateCatalog ||
            typeof delay !== 'number' ||
            !(delay >= 0)
        )
            return;
        const injector = inject(EnvironmentInjector);
        // The app starts without waiting for it.
        setTimeout(
            () =>
                whenIdle(() => {
                    void import('./xtream-daily-update-runtime')
                        .then(({ runXtreamDailyUpdate }) =>
                            runInInjectionContext(
                                injector,
                                runXtreamDailyUpdate
                            )
                        )
                        .catch((error: unknown) =>
                            console.warn(
                                '[Xtream daily update] Not started:',
                                error instanceof Error ? error.name : 'error'
                            )
                        );
                }),
            delay
        );
    });
}
