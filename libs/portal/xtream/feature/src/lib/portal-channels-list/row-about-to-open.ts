import type { CdkVirtualScrollViewport } from '@angular/cdk/scrolling';
import { effect, type Signal, untracked } from '@angular/core';
import { SHEET_PREFETCH_DWELL_MS } from '@iptvnator/ui/components';

const ROW = 'app-channel-list-item';

/**
 * Tells which row is about to be opened: the one the mouse has rested on for
 * 0.15 s, as for a card's sheet, and once more as its button goes down, before
 * the click (5-DIRECT-PROGRAMME-AUTRE-CHAINE-DEUX-IMAGES-F8). A row only going
 * past, under the mouse or under the wheel, is not told.
 *
 * One listener for the whole list, the element's own: its rows are born again
 * at each turn of the wheel, and an Angular listener would redraw the list
 * every time the mouse crosses one.
 */
export function onRowAboutToOpen<T>(
    viewport: Signal<CdkVirtualScrollViewport | undefined>,
    rows: Signal<readonly T[]>,
    tell: (row: T) => void
): void {
    effect((onCleanup) => {
        const list = viewport();
        if (!list) return;
        const pane = list.elementRef.nativeElement;
        let under: Element | null = null;
        let rest: ReturnType<typeof setTimeout> | undefined;

        const say = (row: Element): void => {
            const drawn = row.parentElement?.getElementsByTagName(ROW) ?? [];
            const place = Array.from(drawn).indexOf(row);
            if (place < 0) return;
            const { start } = list.getRenderedRange();
            const channel = untracked(rows)[start + place];
            if (channel) tell(channel);
        };
        const mouseRow = (event: PointerEvent): Element | null =>
            event.pointerType !== 'touch' && event.target instanceof Element
                ? event.target.closest(ROW)
                : null;
        const cross = (event: PointerEvent): void => {
            const row = mouseRow(event);
            if (row === under) return;
            under = row;
            clearTimeout(rest);
            if (row) rest = setTimeout(() => say(row), SHEET_PREFETCH_DWELL_MS);
        };
        const leave = (): void => {
            under = null;
            clearTimeout(rest);
        };
        const press = (event: PointerEvent): void => {
            const row = event.button === 0 ? mouseRow(event) : null;
            if (!row) return;
            clearTimeout(rest);
            say(row);
        };

        pane.addEventListener('pointerover', cross);
        pane.addEventListener('pointerleave', leave);
        pane.addEventListener('pointerdown', press);
        onCleanup(() => {
            clearTimeout(rest);
            pane.removeEventListener('pointerover', cross);
            pane.removeEventListener('pointerleave', leave);
            pane.removeEventListener('pointerdown', press);
        });
    });
}
