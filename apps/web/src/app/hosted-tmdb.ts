import {
    effect,
    type EnvironmentProviders,
    inject,
    provideAppInitializer,
} from '@angular/core';
import { TmdbPcRelayService, TmdbRuntimeService } from '@iptvnator/services';

/**
 * 3R-TEL-ACTEUR-TMDB-F5 (Hugo, 8 Dec 2026 at 02:50 and 02:59: « au
 * téléphone, la fiche acteur passe par le TMDB du PC, la clé reste au PC »).
 * On the PC: its TMDB key, while its TMDB is on, goes to the main process
 * (kept in memory, lent to its own server only), at startup and at each
 * change; TMDB off or no key: `null`. On a phone: it follows its PC's TMDB.
 */
export function provideHostedTmdb(): EnvironmentProviders {
    return provideAppInitializer(() => {
        if (typeof window === 'undefined') return;
        if (!window.electron) {
            inject(TmdbPcRelayService).start();
            return;
        }
        const runtime = inject(TmdbRuntimeService);
        let sent: string | null | undefined;
        effect(() => {
            const key = runtime.isEnabled() ? runtime.apiKey() || null : null;
            if (key === sent) return;
            const send = window.electron?.hostedServerTmdbKey;
            if (!send) return; // an older preload: nothing to lend
            sent = key;
            void send(key).catch(() => {
                // Sent again at the next change.
                sent = undefined;
            });
        });
    });
}
