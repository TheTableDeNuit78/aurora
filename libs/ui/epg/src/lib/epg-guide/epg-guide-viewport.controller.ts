import { ListRange } from '@angular/cdk/collections';
import { DestroyRef, effect, untracked } from '@angular/core';
import { CdkVirtualScrollViewport } from '@angular/cdk/scrolling';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { afterTheImage } from '@iptvnator/pipes';
import { filter, Subscription, take } from 'rxjs';
import { TimelineRenderBlock } from '../epg-timeline/epg-timeline-render.util';
import { EpgGuideFocus } from './epg-guide-keyboard.controller';
import { EPG_GUIDE_ROW_BUFFER } from './epg-guide-layout.util';
import {
    persistEpgGuideSize,
    restoreEpgGuideSize,
} from './epg-guide-preferences';
import {
    drawGuideRows,
    guideBlockRevealScrollLeft,
    guideListAt,
    guideNowScrollLeft,
    guideRowNeedsReveal,
    guideRowsOnScreenFirst,
    guideScrollLeftAcrossZoom,
    GuideZoomFrame,
} from './epg-guide-scroll.util';
import { type EpgGuideLaneHost, EpgGuideSlide } from './epg-guide-slide';
import { EpgGuideChannel } from './epg-guide-source';

/** Rows kept above the keyboard focus when it is scrolled into view. */
const FOCUS_ROW_MARGIN = 2;
/** Rows kept above the playing channel when the guide jumps to now. */
const ACTIVE_ROW_MARGIN = 3;
/** Rows requested before the viewport has reported a rendered range. */
const INITIAL_LOAD_ROWS = 30;

/** `setScrollLeft`: the viewport's horizontal offset drives the ruler and
 * the now-line. */
export interface EpgGuideViewportHost extends EpgGuideLaneHost {
    guideElement(): HTMLElement;
    viewport(): CdkVirtualScrollViewport | undefined;
    rows(): readonly EpgGuideChannel[];
    rowHeightPx(): number;
    channelColumnPx(): number;
    blocksFor(row: number): TimelineRenderBlock[];
    activeRow(): number;
    /** The row of the programme it opens on; -1 when it opens on now. */
    arrivalRow(): number;
    /** The time it opens on (now, or that programme's), on the track; null
     * when the day shown is another. */
    openingLeftPx(): number | null;
    /** Reports the visible lane right of the channel column (C65 A (1)). */
    setLaneWidth(px: number): void;
    /** Whether the rows around those on screen are drawn too. */
    drawNearRows(drawn: boolean): void;
    /** Run `callback` after the next render (`afterNextRender`). */
    afterRender(callback: () => void): void;
}

/**
 * Scrolling and lazy loading for the guide's virtual viewport: which rows the
 * programme cache is asked about, where "now" and the keyboard focus are
 * scrolled to. Split out of the shell component, which owns state and
 * rendering only.
 */
export class EpgGuideViewportController {
    private renderedRange: ListRange | null = null;
    private pendingFocus: Subscription | null = null;
    /** Set once the lane shows a chosen time: jumped to now, or scrolled. */
    private placed = false;
    /** Set while the rows have their place and the lane not yet its time. */
    private arriving = false;
    /** Set from another list chosen to its first render. */
    private replacing = false;
    /** Calls off the rows due around those on screen. */
    private nearRowsDue: (() => void) | null = null;
    /** Off the page (`rest`), where an element measures nothing. */
    private away = false;
    /** The lane's last width. */
    private lanePx = 0;
    /** The list's height when it left the page. */
    private size = 0;
    /** The first row it waits with, off the page. */
    private restingStart = -1;
    /** Its first view (`follow`). */
    private arrive: () => void = () => undefined;
    private readonly slide = new EpgGuideSlide(() => this.host);

    constructor(private readonly host: EpgGuideViewportHost) {}

    /**
     * Watch the viewport from the moment it is there; `arrive` runs once, after
     * its first rows are drawn. Call it in an injection context.
     */
    follow(destroyRef: DestroyRef, arrive: () => void): void {
        this.arrive = arrive;
        destroyRef.onDestroy(() => this.nearRowsDue?.());
        effect(() => {
            const viewport = this.host.viewport();
            if (!viewport) return;
            untracked(() => {
                this.watch(viewport, destroyRef);
                if (this.away) {
                    this.holdResting(viewport, destroyRef);
                    return;
                }
                this.expectFirstRows(viewport.elementRef.nativeElement);
                const held = this.holdNearRows();
                this.whenRowsRendered(viewport, destroyRef, () =>
                    this.host.afterRender(() => {
                        arrive();
                        if (held) this.drawNearRowsAfterTheImage();
                    })
                );
            });
        });
    }

    /**
     * 5-GUIDE-OUVERT-CHAINE-JOUE-88MS-F5: off the page the CDK reads an offset of
     * 0. It takes the top rows as it starts, and again at its first frame:
     * each time, before they are drawn, back to those the guide opens on.
     */
    private holdResting(
        viewport: CdkVirtualScrollViewport,
        destroyRef: DestroyRef
    ): void {
        viewport.renderedRangeStream
            .pipe(
                filter(
                    ({ start, end }) =>
                        this.away && end > start && start !== this.restingStart
                ),
                takeUntilDestroyed(destroyRef)
            )
            .subscribe(() => queueMicrotask(() => this.drawResting()));
    }

    /**
     * 5-DIRECT-F5: the CDK picks its first rows from the offset it reads a
     * microtask after its first render. Opened at the top, then scrolled to
     * the playing channel, the guide drew itself twice. Its spacer gets here
     * the height the CDK is about to give it, so that the offset holds; after
     * the render, which empties that height.
     */
    private expectFirstRows(element: HTMLElement): void {
        this.host.afterRender(() => {
            const top = this.openingTop();
            if (!top || !this.fitSpacer(element)) return;
            this.arriving = true;
            element.scrollTop = top;
            this.host.programs.knownReading.placed(element);
        });
    }

    /** The spacer as tall as the rows are now, before the CDK's next render. */
    private fitSpacer(element: HTMLElement): boolean {
        const spacer = element.querySelector<HTMLElement>(
            '.cdk-virtual-scroll-spacer'
        );
        if (!spacer) return false;
        const height = this.host.rows().length * this.host.rowHeightPx();
        spacer.style.height = `${height}px`;
        return true;
    }

    /**
     * The rows just became others, the list keeps its place: another day
     * (5-GUIDE-JOUR-LIGNES-CACHEES-F5: it draws every row again), « Only with
     * EPG ». Call it in the same task: drawn at the old offset, then scrolled,
     * the list drew itself twice.
     */
    showNewList(): void {
        const element = this.host.viewport()?.elementRef.nativeElement;
        if (element) this.openListAt(element.scrollTop);
    }

    /**
     * The field's `words` made it another list: what they find opens at its
     * top (its first channels were hidden above). The words gone, it opens as
     * the guide does: on the channel that plays, or on that of a search hit
     * (`row`). DEFAUT-GUIDE-RECHERCHE-LISTE-PAS-A-SA-PLACE-F8.
     */
    showWords(words: string, row = -1): void {
        this.openListAt(
            words.trim() ? 0 : this.topShowing(row, this.activeRowTop() ?? 0)
        );
    }

    private openListAt(wanted: number): void {
        const viewport = this.host.viewport();
        const element = viewport?.elementRef.nativeElement;
        const height = element?.clientHeight;
        if (!viewport || !element || !height) return;
        if (!this.fitSpacer(element)) return;
        const { top, range } = guideListAt(this.host, wanted, height);
        this.replacing = true;
        this.host.afterRender(() => {
            this.replacing = false;
            this.loadRenderedRange();
        });
        element.scrollTop = top;
        this.host.programs.knownReading.placed(element);
        // The window may have changed size while the guide was off the page.
        if (viewport.getViewportSize() !== height) viewport.checkViewportSize();
        this.holdNearRows();
        // The CDK keeps the rows it has as long as the new list is as long.
        drawGuideRows(viewport, range, this.host.rowHeightPx());
        this.drawNearRowsAfterTheImage();
    }

    /**
     * 5-GUIDE-OUVERT-CHAINE-JOUE-88MS-F5: built off the page, before its first
     * opening, at the size it last closed with: a lane one pixel off moves
     * every programme at the click. Never opened, the window's stands.
     */
    bornAway(): void {
        this.away = true;
        const last = restoreEpgGuideSize();
        this.size = last?.listPx ?? window.innerHeight;
        this.lanePx =
            last?.lanePx ??
            Math.max(0, window.innerWidth - this.host.channelColumnPx());
        this.host.setLaneWidth(this.lanePx);
    }

    /**
     * 5-GUIDE-ROUVRIR-PLEIN-F5: the guide left the page and stays built. It
     * waits where it would open, with the rows on screen there and no other:
     * each one costs its styles and its place when it comes back. Its last
     * size stands, an element measures nothing off the page.
     */
    rest(): void {
        this.away = true;
        this.pendingFocus?.unsubscribe();
        this.pendingFocus = null;
        this.nearRowsDue?.();
        this.nearRowsDue = null;
        const listPx = this.host.viewport()?.getViewportSize();
        if (listPx) {
            this.size = listPx;
            persistEpgGuideSize({ lanePx: this.lanePx, listPx });
        }
        this.expectNow(this.lanePx + this.host.channelColumnPx());
        // After the render: with another list, the CDK draws from the offset
        // it reads, which is 0 there. Its buffers stay: changed, they would
        // make it read that offset too.
        this.host.afterRender(() => this.drawResting());
    }

    /** The rows it waits with; again once the CDK went back to the top ones. */
    drawResting(): void {
        const viewport = this.host.viewport();
        if (!this.away || !viewport || !this.size) return;
        const { range } = guideListAt(this.host, this.openingTop(), this.size);
        this.restingStart = range.start;
        drawGuideRows(viewport, range, this.host.rowHeightPx());
        this.host.programs.showAtRest(this.rowsWanted());
    }

    /** Back on the page: its first view, as after a new guide's first rows. */
    comeBack(): void {
        this.away = false;
        this.placed = false;
        const element = this.host.viewport()?.elementRef.nativeElement;
        if (element) {
            this.reportLaneWidth(element);
            this.expectNow(element.clientWidth);
            this.openListAt(this.openingTop());
        }
        this.loadRenderedRange();
        this.host.afterRender(this.arrive);
    }

    /**
     * 5-DIRECT-F5: up to eighteen rows nobody sees were drawn with the first
     * image of a list; they come once it is there. A viewport that measures
     * nothing (jsdom) has only those: they stay.
     */
    private holdNearRows(): boolean {
        this.nearRowsDue?.();
        this.nearRowsDue = null;
        if (!this.screenHeight()) return false;
        this.host.drawNearRows(false);
        return true;
    }

    private drawNearRowsAfterTheImage(): void {
        const element = this.host.viewport()?.elementRef.nativeElement;
        const view = element?.ownerDocument.defaultView;
        if (!view) return;
        this.nearRowsDue = afterTheImage(view, () =>
            this.host.drawNearRows(true)
        );
    }

    private screenHeight(): number {
        return this.host.viewport()?.elementRef.nativeElement.clientHeight ?? 0;
    }

    /**
     * Reload as the viewport renders new rows, mirror its horizontal offset and
     * re-measure it when the host resizes — all until the host is destroyed.
     * `elementScrolled()` runs outside the zone, and the signal write it feeds
     * schedules change detection itself, so scrolling costs no zone churn.
     */
    watch(viewport: CdkVirtualScrollViewport, destroyRef: DestroyRef): void {
        viewport.renderedRangeStream
            .pipe(takeUntilDestroyed(destroyRef))
            .subscribe((range) => {
                this.renderedRange = range;
                // The CDK goes through ranges it never draws on its way to
                // another list: asked once it has it.
                if (!this.replacing) this.loadRenderedRange();
            });
        const element = viewport.elementRef.nativeElement;
        viewport
            .elementScrolled()
            .pipe(takeUntilDestroyed(destroyRef))
            .subscribe(() => {
                // The rows' own place: the lane is still at midnight.
                if (this.arriving || this.away) return;
                this.placed = true;
                this.slide.scrolled(element.scrollLeft);
                this.host.programs.knownReading.moved(element, () =>
                    this.rowsWanted()
                );
            });
        this.slide.watch(element, destroyRef);
        this.reportLaneWidth(element);
        this.expectNow(element.clientWidth);
        this.observeSize(viewport, element, destroyRef);
    }

    /**
     * The rows draw only what is near the visible lane: the first ones already
     * look where `arrive` is about to scroll, instead of drawing midnight.
     */
    private expectNow(width: number): void {
        const now = this.host.openingLeftPx();
        const column = this.host.channelColumnPx();
        if (now === null || width <= column) return;
        this.slide.put(guideNowScrollLeft(width, now, column));
    }

    /**
     * The CDK only re-measures on window resize, so a viewport that changes
     * size with its container (a drawer opening, a split pane) keeps a stale
     * height and renders the wrong range. `ResizeObserver` is absent in jsdom.
     * The span buttons fit their hours into the lane, so its width goes too.
     */
    private observeSize(
        viewport: CdkVirtualScrollViewport,
        element: HTMLElement,
        destroyRef: DestroyRef
    ): void {
        if (typeof ResizeObserver === 'undefined') {
            return;
        }
        const observer = new ResizeObserver(() => {
            if (this.away) return;
            viewport.checkViewportSize();
            this.reportLaneWidth(element);
        });
        observer.observe(element);
        destroyRef.onDestroy(() => observer.disconnect());
    }

    /** A hidden or collapsed viewport measures nothing: its last lane stays. */
    private reportLaneWidth(element: HTMLElement): void {
        const lane = element.clientWidth - this.host.channelColumnPx();
        if (lane > 0) {
            this.lanePx = lane;
            this.host.setLaneWidth(lane);
        }
    }

    /**
     * C65 A (1): keep « now » in place while the lane shows it, else the
     * lane's middle, when another span or a resize changes the zoom
     * (`guideScrollLeftAcrossZoom`).
     * The offset is read now, before the new track renders and the browser
     * clamps it, and applied after. Before the guide shows a chosen time its
     * offset means nothing, and the jump to now is still to come.
     */
    keepTimeAcrossZoom(from: GuideZoomFrame, to: GuideZoomFrame): void {
        const viewport = this.host.viewport();
        if (
            !viewport ||
            !this.placed ||
            (from.zoom === to.zoom && from.lanePx === to.lanePx)
        ) {
            return;
        }
        const element = viewport.elementRef.nativeElement;
        const left = guideScrollLeftAcrossZoom(element.scrollLeft, from, to);
        this.host.afterRender(() => this.slide.go(element, { left }, false));
    }

    /** Request programmes for the rendered rows plus a buffer. */
    loadRenderedRange(): void {
        this.host.programs.ensureLoaded(this.rowsWanted());
    }

    /**
     * Those rows, the ones on screen first. Before the viewport has measured
     * itself (it reports nothing in a zero-sized host, e.g. jsdom) they are the
     * screenful it opens on, so the guide is never blank waiting for a range
     * that will not arrive.
     */
    private rowsWanted(): readonly EpgGuideChannel[] {
        const rows = this.host.rows();
        const rowHeight = this.host.rowHeightPx();
        const opensOn = Math.floor(this.openingTop() / rowHeight);
        const range = this.renderedRange ?? {
            start: opensOn,
            end: Math.min(rows.length, opensOn + INITIAL_LOAD_ROWS),
        };
        const start = Math.max(0, range.start - EPG_GUIDE_ROW_BUFFER);
        const end = Math.min(rows.length, range.end + EPG_GUIDE_ROW_BUFFER);
        const viewport = this.host.viewport();
        // Unmeasured, it shows none of them.
        if (!viewport || !this.screenHeight()) return rows.slice(start, end);
        const first = this.renderedRange
            ? Math.floor(viewport.measureScrollOffset('top') / rowHeight)
            : opensOn;
        return guideRowsOnScreenFirst(rows, { start, end }, first);
    }

    /**
     * Call `callback` once, when the viewport first reports rows to render.
     * The CDK attaches its scroll strategy a microtask after init and renders
     * rows in a later pass, so a scroll issued on the guide's first render
     * finds neither content width nor height and is clamped to the top-left —
     * the guide then opened at midnight. The callback still has to wait for
     * that render (`afterNextRender`) before it scrolls.
     */
    whenRowsRendered(
        viewport: CdkVirtualScrollViewport,
        destroyRef: DestroyRef,
        callback: () => void
    ): void {
        viewport.renderedRangeStream
            .pipe(
                // Not `first(predicate)`: the CDK completes the stream on
                // destroy, and a guide closed without ever having rows would
                // then raise an `EmptyError`.
                filter((range) => range.end > range.start),
                take(1),
                takeUntilDestroyed(destroyRef)
            )
            .subscribe(() => callback());
    }

    /** Put the now-line into view, and the playing channel's row with it
     * (`withRows`; without, the rows shown stay). */
    scrollToNow(
        nowLeftPx: number | null,
        animate: boolean,
        withRows = true
    ): void {
        this.arriving = false;
        const viewport = this.host.viewport();
        if (!viewport || nowLeftPx === null) {
            return;
        }
        this.placed = true;
        const element = viewport.elementRef.nativeElement;
        this.slide.go(
            element,
            {
                left: guideNowScrollLeft(
                    element.clientWidth,
                    nowLeftPx,
                    this.host.channelColumnPx()
                ),
                top: withRows ? (this.activeRowTop() ?? undefined) : undefined,
            },
            animate
        );
    }

    /**
     * The guide shows another list (its scope switched): the offset kept from
     * the list before would land on an unrelated channel, so the playing
     * channel's row is shown as on opening, else the top; the time stays. Run
     * after the next render, where the CDK sizes the new list.
     */
    placeNewList(): void {
        this.openListAt(this.activeRowTop() ?? 0);
        this.host.afterRender(() => {
            const element = this.host.viewport()?.elementRef.nativeElement;
            if (!element) return;
            this.slide.go(
                element,
                { left: element.scrollLeft, top: this.activeRowTop() ?? 0 },
                false
            );
        });
    }

    /** Where the guide opens: on the playing channel, or on the programme
     * asked for when that leaves its row off screen. */
    private openingTop(): number {
        return this.topShowing(
            this.host.arrivalRow(),
            this.activeRowTop() ?? 0
        );
    }

    /** `top` when `row` is on screen there, else where the focus shows it. */
    private topShowing(row: number, top: number): number {
        const rowHeight = this.host.rowHeightPx();
        return row >= 0 &&
            guideRowNeedsReveal(row, rowHeight, top, this.screenHeight())
            ? Math.max(0, row - FOCUS_ROW_MARGIN) * rowHeight
            : top;
    }

    /**
     * The fixed-size strategy's `scrollToIndex` offset for the playing row,
     * applied in the same call as the horizontal one (see `scrollElementTo`);
     * null when the list does not hold it.
     */
    private activeRowTop(): number | null {
        const activeRow = this.host.activeRow();
        return activeRow >= 0
            ? Math.max(0, activeRow - ACTIVE_ROW_MARGIN) *
                  this.host.rowHeightPx()
            : null;
    }

    /**
     * Give the DOM focus to whichever grid cell currently carries the roving
     * `tabindex="0"`, so assistive technology follows the guide's keyboard
     * navigation. Scrolling is `revealFocus`'s job, hence `preventScroll`.
     * Call it after the render that moved the tabindex.
     */
    focusRovingTarget(): void {
        const element = this.host.viewport()?.elementRef.nativeElement;
        if (!this.canFocusGrid(element)) return;
        const target = this.host.rows().length
            ? element?.querySelector<HTMLElement>(
                  '[data-epg-guide-grid][tabindex="0"]'
              )
            : element;
        if (typeof target?.focus === 'function') {
            target.focus({ preventScroll: true });
        }
    }

    restoreFocus(focused: EpgGuideFocus | null, deferDomFocus = false): void {
        const element = this.host.viewport()?.elementRef.nativeElement;
        if (!this.canFocusGrid(element)) return;
        if (element?.clientHeight) this.revealFocus(focused);
        if (!deferDomFocus) this.focusRovingTargetOnRow(focused?.row ?? 0);
    }

    private canFocusGrid(viewport?: HTMLElement): boolean {
        const active = document.activeElement;
        return (
            !active ||
            active === document.body ||
            active === this.host.guideElement() ||
            !!viewport?.contains(active)
        );
    }

    /**
     * `focusRovingTarget` once `row` is rendered. A smooth jump renders a far
     * row only towards its end, and only a rendered cell can take the focus;
     * the CDK may recycle the previously focused one meanwhile. Before the
     * viewport has reported a range (jsdom), the next render is used.
     */
    focusRovingTargetOnRow(row: number): void {
        this.pendingFocus?.unsubscribe();
        this.pendingFocus = null;
        const viewport = this.host.viewport();
        const focus = () =>
            this.host.afterRender(() => this.focusRovingTarget());
        const rendered = (range: ListRange | null) =>
            range === null || (range.start <= row && row < range.end);
        if (
            !viewport ||
            !this.host.rows().length ||
            rendered(this.renderedRange)
        ) {
            focus();
            return;
        }
        this.pendingFocus = viewport.renderedRangeStream
            .pipe(filter(rendered), take(1))
            .subscribe(focus);
    }

    /** Keep the keyboard focus target inside the viewport, both axes. */
    revealFocus(focused: EpgGuideFocus | null): void {
        const viewport = this.host.viewport();
        if (!focused || !viewport) {
            return;
        }
        const element = viewport.elementRef.nativeElement;
        if (
            guideRowNeedsReveal(
                focused.row,
                this.host.rowHeightPx(),
                viewport.measureScrollOffset('top'),
                element.clientHeight
            )
        ) {
            viewport.scrollToIndex(Math.max(0, focused.row - FOCUS_ROW_MARGIN));
        }
        if (focused.block === null) {
            return;
        }
        const block = this.host.blocksFor(focused.row)[focused.block];
        const left =
            block &&
            guideBlockRevealScrollLeft(
                block,
                element.scrollLeft,
                element.clientWidth,
                this.host.channelColumnPx()
            );
        if (typeof left === 'number') {
            this.slide.go(element, { left }, true);
        }
    }
}
