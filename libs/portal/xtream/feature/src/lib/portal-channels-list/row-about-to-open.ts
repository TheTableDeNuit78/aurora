import type { CdkVirtualScrollViewport } from '@angular/cdk/scrolling';
import { effect, type Signal, untracked } from '@angular/core';
import { listenAboutToOpen } from '@iptvnator/ui/components';

/**
 * Tells which row of the channel list is about to be opened, under the mouse
 * or its button ({@link listenAboutToOpen}).
 */
export function onRowAboutToOpen<T>(
    viewport: Signal<CdkVirtualScrollViewport | undefined>,
    rows: Signal<readonly T[]>,
    tell: (row: T) => void
): void {
    effect((onCleanup) => {
        const list = viewport();
        if (!list) return;
        onCleanup(
            listenAboutToOpen(
                list.elementRef.nativeElement,
                'app-channel-list-item',
                (place) => {
                    const { start } = list.getRenderedRange();
                    const channel = untracked(rows)[start + place];
                    if (channel) tell(channel);
                }
            )
        );
    });
}
