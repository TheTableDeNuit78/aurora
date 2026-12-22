import {
    provideAppInitializer,
    type EnvironmentProviders,
} from '@angular/core';

/**
 * 3B-GENERIQUE-SUPPRIMER (Hugo, 3 Dec 2026 at 18:00: « supprime tout ce qui
 * fait là pour passage générique »): the intro skip is gone, and so is what
 * it kept in this browser — the intros marked, the ones heard, their sound
 * prints and the listening left by « Quitter ». Each launch removes them:
 * the first one clears them, the next ones find nothing.
 */
export const REMOVED_INTRO_STORAGE_KEYS = [
    'aurora:player:intro-marks',
    'aurora:player:intro-heard',
    'aurora:player:intro-prints',
    'aurora:player:intro-sittings',
] as const;

export function forgetRemovedIntroSkip(
    storage: Pick<Storage, 'removeItem'> | null
): void {
    for (const key of REMOVED_INTRO_STORAGE_KEYS) {
        try {
            storage?.removeItem(key);
        } catch {
            // A storage that refuses: the next launch tries again.
        }
    }
}

export function provideRemovedIntroSkipCleanup(): EnvironmentProviders {
    return provideAppInitializer(() =>
        forgetRemovedIntroSkip(
            typeof localStorage === 'undefined' ? null : localStorage
        )
    );
}
