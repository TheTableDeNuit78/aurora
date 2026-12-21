import { DestroyRef, inject } from '@angular/core';

/**
 * H26 4-R10 (window 1, 27 Nov 2026 at 12:10, the exe of 12:05: Favoris ›
 * « FR Allen (2026) », its star taken off in its sheet, then « Retour »: the
 * list still showed it, though its row was gone from the base). A sheet's
 * star went through the store (`withFavorites.toggleFavorite`) and told no
 * one, where the grid's star (`xtream-grid-favorites.ts`) and the dashboard's
 * send `iptvnator-favorites-changed` after theirs: the Favoris page, alive
 * under the sheet, reloads on it (`unified-collection-page.component.ts`),
 * as the grid's stars and the dashboard's rails do.
 *
 * Told when the sheet closes, once the last write is done, and only if a
 * click changed a star. Told at the click, the Favoris list reloads under the
 * open sheet, and the page closes a sheet whose favourite left the list
 * (`unified-collection-detail-state.ts`, `syncFromHistory`): the star could
 * not be put back. A write that failed, or a title not found, gives back the
 * status it had: nothing to read again for it. A star taken off then put back
 * tells it too: the reload finds the same rows.
 *
 * Must run in an injection context (a field initializer of the sheet).
 */
export function createSheetFavoriteTeller(): {
    toggled(before: boolean, toggle: Promise<boolean>): void;
} {
    let changed = false;
    let last: Promise<unknown> = Promise.resolve();
    inject(DestroyRef).onDestroy(() => {
        void last.then(() => {
            if (changed) {
                window.dispatchEvent(new Event('iptvnator-favorites-changed'));
            }
        });
    });
    return {
        toggled(before, toggle) {
            const written = Promise.resolve(toggle).then(
                (after) => {
                    if (typeof after === 'boolean' && after !== before) {
                        changed = true;
                    }
                },
                () => undefined
            );
            last = Promise.all([last, written]);
        },
    };
}
