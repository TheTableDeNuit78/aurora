import { CdkVirtualScrollViewport } from '@angular/cdk/scrolling';
import { afterNextRender, Injector, untracked } from '@angular/core';

/** The rows kept above the playing one as the list opens on it. */
export const ROWS_ABOVE_PLAYING = 3;

export interface ChannelListOpening {
    /** The row of the channel that plays; below 0, the list has it not. */
    readonly playing: number;
    readonly rows: number;
    readonly rowHeight: number;
    readonly rowsAbove?: number;
}

/**
 * Opens a list just born on the channel that plays: chosen among the tiles,
 * it may stand thousands of rows down. The CDK takes the list a microtask
 * after the render it is born in, and draws its rows where it is scrolled by
 * then: placed before that, it draws the right ones, once. The whole height
 * goes first, or there is nowhere to scroll to.
 */
export function openChannelListOnPlaying(
    viewport: CdkVirtualScrollViewport,
    list: ChannelListOpening,
    injector: Injector
): void {
    const first = list.playing - (list.rowsAbove ?? ROWS_ABOVE_PLAYING);
    if (first <= 0) return;
    untracked(() => {
        viewport.setTotalContentSize(list.rows * list.rowHeight);
        afterNextRender(() => viewport.scrollToOffset(first * list.rowHeight), {
            injector,
        });
    });
}
