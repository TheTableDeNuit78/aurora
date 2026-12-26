import { effect, type Signal, untracked } from '@angular/core';
import { listenAboutToOpen } from '@iptvnator/ui/components';
import type { GridRowsView } from './grid-rows-view';

/**
 * Tells the page which channel of its grid is about to be opened, a tile or a
 * row, as the channel list tells its own
 * (5-DIRECT-OUVRIR-UNE-CHAINE-DES-TUILES-F4). Without a page that asks (`tell`
 * null), nothing is listened to.
 */
export function onTileAboutToOpen<T>(
    host: HTMLElement,
    view: Pick<GridRowsView<T>, 'rendered' | 'itemOf'>,
    tell: Signal<((item: T) => void) | null>
): void {
    effect((onCleanup) => {
        const told = tell();
        if (!told) return;
        onCleanup(
            listenAboutToOpen(host, 'mat-card', (place) => {
                const cell = untracked(view.rendered)[place];
                if (cell) told(view.itemOf(cell));
            })
        );
    });
}
