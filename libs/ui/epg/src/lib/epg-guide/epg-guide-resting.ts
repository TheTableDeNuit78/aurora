import type { CdkVirtualScrollViewport } from '@angular/cdk/scrolling';
import type { DestroyRef } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter } from 'rxjs';
import type { EpgGuideRowPrograms } from './epg-guide-known-reading';
import {
    persistEpgGuideSize,
    restoreEpgGuideSize,
} from './epg-guide-preferences';
import { drawGuideRows, guideListAt } from './epg-guide-scroll.util';
import type { EpgGuideChannel } from './epg-guide-source';

export interface EpgGuideRestingHost {
    readonly programs: Pick<EpgGuideRowPrograms, 'showAtRest'>;
    viewport(): CdkVirtualScrollViewport | undefined;
    rows(): readonly EpgGuideChannel[];
    rowHeightPx(): number;
    channelColumnPx(): number;
    /** Run `callback` after the next render (`afterNextRender`). */
    afterRender(callback: () => void): void;
}

/**
 * The guide off the page: closed and kept built (5-GUIDE-ROUVRIR-PLEIN-F5), or
 * built there before its first opening (5-GUIDE-OUVERT-CHAINE-JOUE-88MS-F5).
 * It waits where it would open, with the rows on screen there and no other:
 * each one costs its styles and its place when it comes back. An element
 * measures nothing off the page: its last size stands.
 */
export class EpgGuideResting {
    private isAway = false;
    /** The list's height on the page. */
    private listPx = 0;
    /** The first row it waits with. */
    private firstRow = -1;

    /** `host` is asked for later: its owner may not hold it yet. */
    constructor(
        private readonly host: () => EpgGuideRestingHost,
        private readonly openingTop: () => number,
        private readonly rowsWanted: () => readonly EpgGuideChannel[]
    ) {}

    get away(): boolean {
        return this.isAway;
    }

    /**
     * Built off the page, at the size the guide last closed with: a lane one
     * pixel off moves every programme at the click. Never opened, the window's
     * stands. Gives back the lane's width.
     */
    born(): number {
        this.isAway = true;
        const last = restoreEpgGuideSize();
        this.listPx = last?.listPx ?? window.innerHeight;
        return (
            last?.lanePx ??
            Math.max(0, window.innerWidth - this.host().channelColumnPx())
        );
    }

    leave(lanePx: number): void {
        this.isAway = true;
        const listPx = this.host().viewport()?.getViewportSize();
        if (listPx) {
            this.listPx = listPx;
            persistEpgGuideSize({ lanePx, listPx });
        }
        this.redraw();
    }

    comeBack(): void {
        this.isAway = false;
    }

    /**
     * After the render: with another list, the CDK draws from the offset it
     * reads, which is 0 there. Its buffers stay: changed, they would make it
     * read that offset too.
     */
    redraw(): void {
        if (this.isAway) this.host().afterRender(() => this.draw());
    }

    /** The rows it waits with; again once the CDK went back to the top ones. */
    draw(): void {
        const host = this.host();
        const viewport = host.viewport();
        if (!this.isAway || !viewport || !this.listPx) return;
        const { range } = guideListAt(host, this.openingTop(), this.listPx);
        this.firstRow = range.start;
        drawGuideRows(viewport, range, host.rowHeightPx());
        host.programs.showAtRest(this.rowsWanted());
    }

    /**
     * Built off the page, the CDK takes the top rows as it starts, and again
     * at its first frame: each time, before they are drawn, back to those the
     * guide opens on. Tells whether it is off the page.
     */
    hold(viewport: CdkVirtualScrollViewport, destroyRef: DestroyRef): boolean {
        viewport.renderedRangeStream
            .pipe(
                filter(
                    ({ start, end }) =>
                        this.isAway && end > start && start !== this.firstRow
                ),
                takeUntilDestroyed(destroyRef)
            )
            .subscribe(() => queueMicrotask(() => this.draw()));
        return this.isAway;
    }
}
