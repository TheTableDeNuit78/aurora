import {
    DestroyRef,
    inject,
    provideAppInitializer,
    type EnvironmentProviders,
} from '@angular/core';

/**
 * The lists' backup on the PC's window (`backup-lists.ts`), loaded once the
 * app is up: its code never weighs on the launch (3R-FIREBASE-VIDER-ACCUEIL-F5
 * grew it past the start-up bytes' ratchet — load later, never raise the
 * limit). A window closed before it loads starts nothing; one that loads it
 * stops it when it closes, as before.
 */
export function provideBackupLists(): EnvironmentProviders {
    return provideAppInitializer(() => {
        if (typeof window === 'undefined' || !window.electron) return;
        const bridge = window.electron;
        let stop: (() => void) | null = null;
        let destroyed = false;
        inject(DestroyRef).onDestroy(() => {
            destroyed = true;
            stop?.();
        });
        void import('./backup-lists').then(
            ({ startBackupLists }) => {
                if (destroyed) return;
                try {
                    stop = startBackupLists(bridge, {
                        storage: window.localStorage,
                        window,
                        document,
                    });
                } catch {
                    // No storage here: the lists stay on this PC, as before.
                }
            },
            () => {
                // Not loaded: the lists stay on this PC until the next launch.
            }
        );
    });
}
