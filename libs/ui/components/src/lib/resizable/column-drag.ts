import { Injectable, signal } from '@angular/core';

/**
 * Whether a column is dragged by its handle (`ResizableDirective`), from the
 * press to the release: what stands beside it, wider or narrower at each
 * pixel, can keep its longer work for the end (the grid of Films,
 * `grid-column-drag.ts`).
 */
@Injectable({ providedIn: 'root' })
export class ColumnDrag {
    readonly active = signal(false);
}
