import { ListRange } from '@angular/cdk/collections';
import { CdkVirtualScrollViewport } from '@angular/cdk/scrolling';
import { DestroyRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { config, Subject } from 'rxjs';
import { TimelineRenderBlock } from '../epg-timeline/epg-timeline-render.util';
import { EPG_GUIDE_ROW_BUFFER } from './epg-guide-layout.util';
import { EpgGuideChannel } from './epg-guide-source';
import {
    EpgGuideViewportController,
    EpgGuideViewportHost,
} from './epg-guide-viewport.controller';

const CHANNEL_COLUMN_PX = 200;

function channels(count: number): EpgGuideChannel[] {
    return Array.from({ length: count }, (_unused, index) => ({
        id: `c${index}`,
        number: index + 1,
        name: `Channel ${index}`,
        logoUrl: null,
        epgKey: `c${index}`,
    }));
}

function block(leftPx: number, widthPx: number): TimelineRenderBlock {
    return {
        kind: 'block',
        key: `b${leftPx}`,
        block: {
            program: {
                start: '',
                stop: '',
                channel: 'c0',
                title: 't',
                desc: null,
                category: null,
            },
            key: `b${leftPx}`,
            startMs: 0,
            stopMs: 1,
            when: 'now',
            offsetMin: 0,
            durationMin: 1,
        },
        leftPx,
        widthPx,
        tier: 'wide',
        nowFillPercent: 0,
        canCatchUp: false,
    };
}

interface Harness {
    controller: EpgGuideViewportController;
    host: EpgGuideViewportHost;
    viewport: CdkVirtualScrollViewport;
    element: HTMLElement;
    renderedRange$: Subject<ListRange>;
    scrolled$: Subject<Event>;
    destroy: () => void;
    destroyRef: DestroyRef;
    ensureLoaded: jest.Mock;
    moved: jest.Mock;
    placed: jest.Mock;
    setScrollLeft: jest.Mock;
    setLaneWidth: jest.Mock;
    drawNearRows: jest.Mock;
    scrollToIndex: jest.Mock;
    setRenderedRange: jest.Mock;
    spacer: HTMLElement;
    checkViewportSize: jest.Mock;
    scrollTo: jest.Mock;
}

function harness(rowCount = 100): Harness {
    const renderedRange$ = new Subject<ListRange>();
    const scrolled$ = new Subject<Event>();
    const destroyHandlers: Array<() => void> = [];
    const destroyRef = {
        onDestroy: (handler: () => void) => {
            destroyHandlers.push(handler);
            return () => undefined;
        },
    } as unknown as DestroyRef;
    const scrollTo = jest.fn();
    // A real element (a ResizeObserver, where one exists, only accepts one),
    // with the layout properties jsdom always reports as 0 shadowed.
    const element = document.createElement('div');
    Object.defineProperty(element, 'clientWidth', {
        value: 1000,
        configurable: true,
    });
    Object.defineProperty(element, 'clientHeight', { value: 400 });
    Object.defineProperty(element, 'scrollLeft', { value: 0, writable: true });
    element.scrollTo = scrollTo as unknown as HTMLElement['scrollTo'];
    const spacer = document.createElement('div');
    spacer.className = 'cdk-virtual-scroll-spacer';
    element.append(spacer);
    const scrollToIndex = jest.fn();
    const setRenderedRange = jest.fn();
    const checkViewportSize = jest.fn();
    const viewport = {
        elementRef: { nativeElement: element },
        renderedRangeStream: renderedRange$.asObservable(),
        elementScrolled: () => scrolled$.asObservable(),
        measureScrollOffset: jest.fn(() => 0),
        getViewportSize: () => element.clientHeight,
        scrollToIndex,
        setRenderedRange,
        setRenderedContentOffset: jest.fn(),
        checkViewportSize,
    } as unknown as CdkVirtualScrollViewport;
    const ensureLoaded = jest.fn();
    const moved = jest.fn(({ clientHeight, scrollTop }) => [
        scrollTop,
        clientHeight,
    ]);
    const placed = jest.fn(({ scrollTop }) => scrollTop);
    const setScrollLeft = jest.fn();
    const setLaneWidth = jest.fn();
    const drawNearRows = jest.fn();
    const rows = channels(rowCount);
    const guide = document.createElement('div');
    const host: EpgGuideViewportHost = {
        guideElement: () => guide,
        viewport: () => viewport,
        rows: () => rows,
        rowHeightPx: () => 60,
        channelColumnPx: () => CHANNEL_COLUMN_PX,
        blocksFor: () => [block(0, 100), block(2000, 300)],
        activeRow: () => 40,
        arrivalRow: () => -1,
        openingLeftPx: () => null,
        programs: {
            ensureLoaded,
            rest: jest.fn(),
            showAtRest: jest.fn(),
            knownReading: { moved, placed },
        },
        setScrollLeft,
        setLaneWidth,
        drawNearRows,
        afterRender: (callback) => callback(),
    };
    return {
        controller: new EpgGuideViewportController(host),
        host,
        viewport,
        element,
        renderedRange$,
        scrolled$,
        destroy: () => destroyHandlers.forEach((handler) => handler()),
        destroyRef,
        ensureLoaded,
        moved,
        placed,
        setScrollLeft,
        setLaneWidth,
        drawNearRows,
        scrollToIndex,
        setRenderedRange,
        spacer,
        checkViewportSize,
        scrollTo,
    };
}

// C65 A (1): the span buttons fit their hours into the lane, so the lane's
// width is measured as soon as the viewport is watched, then on every resize.
describe('EpgGuideViewportController lane width', () => {
    const realResizeObserver = globalThis.ResizeObserver;
    let resized: (() => void) | null = null;

    beforeEach(() => {
        resized = null;
        globalThis.ResizeObserver = class {
            constructor(callback: () => void) {
                resized = callback;
            }
            observe(): void {
                // The callback is driven by the test.
            }
            disconnect(): void {
                resized = null;
            }
        } as unknown as typeof ResizeObserver;
    });

    afterEach(() => {
        globalThis.ResizeObserver = realResizeObserver;
    });

    it('reports the visible lane at once and again when the viewport resizes', () => {
        const test = harness();
        let width = 1000;
        Object.defineProperty(test.element, 'clientWidth', {
            get: () => width,
        });
        test.controller.watch(test.viewport, test.destroyRef);
        // 1000 - the 200px channel column.
        expect(test.setLaneWidth.mock.calls).toEqual([[800]]);

        width = 1400;
        resized?.();
        expect(test.setLaneWidth.mock.calls).toEqual([[800], [1200]]);
        expect(test.checkViewportSize).toHaveBeenCalledTimes(1);

        // A hidden guide measures nothing: its last lane is kept.
        width = 150;
        resized?.();
        expect(test.setLaneWidth.mock.calls).toEqual([[800], [1200]]);
        expect(test.checkViewportSize).toHaveBeenCalledTimes(2);

        test.destroy();
        expect(resized).toBeNull();
    });

    // The first lane is measured before the guide jumps to now: a time read
    // then is midnight, and restoring it after the jump would undo the jump.
    it('keeps no time before the guide has been put on one', () => {
        const test = harness();
        test.element.scrollLeft = 0;
        test.controller.watch(test.viewport, test.destroyRef);

        test.controller.keepTimeAcrossZoom(
            { zoom: 240, lanePx: 0 },
            { zoom: 418.4, lanePx: 1046 }
        );
        expect(test.scrollTo).not.toHaveBeenCalled();

        test.controller.scrollToNow(4200, false);
        test.scrollTo.mockClear();
        test.element.scrollLeft = 4000;
        test.controller.keepTimeAcrossZoom(
            { zoom: 240, lanePx: 600 },
            { zoom: 600, lanePx: 600 }
        );
        // The lane's middle, 4300px at 240px/h, kept in the middle.
        expect(test.scrollTo).toHaveBeenCalledWith({
            left: 10_450,
            behavior: 'auto',
        });
        test.destroy();
    });

    it('scrolls so the middle of the lane stays there across a zoom change', () => {
        const test = harness();
        test.controller.watch(test.viewport, test.destroyRef);
        // The user scrolled the lane: the guide now shows a time.
        test.element.scrollLeft = 4000;
        test.scrolled$.next(new Event('scroll'));
        test.scrollTo.mockImplementation(({ left }: { left: number }) => {
            test.element.scrollLeft = left;
        });

        test.controller.keepTimeAcrossZoom(
            { zoom: 240, lanePx: 600 },
            { zoom: 600, lanePx: 600 }
        );

        expect(test.scrollTo).toHaveBeenCalledWith({
            left: 10_450,
            behavior: 'auto',
        });
        expect(test.setScrollLeft).toHaveBeenCalledWith(10_450);

        test.scrollTo.mockClear();
        test.controller.keepTimeAcrossZoom(
            { zoom: 600, lanePx: 600 },
            { zoom: 600, lanePx: 600 }
        );
        expect(test.scrollTo).not.toHaveBeenCalled();
        test.destroy();
    });

    it('reads the offset before the new zoom renders, and scrolls after', () => {
        const test = harness();
        const rendered: Array<() => void> = [];
        test.host.afterRender = (callback) => rendered.push(callback);
        test.controller.watch(test.viewport, test.destroyRef);
        test.element.scrollLeft = 4000;
        test.scrolled$.next(new Event('scroll'));

        test.controller.keepTimeAcrossZoom(
            { zoom: 240, lanePx: 600 },
            { zoom: 120, lanePx: 600 }
        );
        // The narrower track clamps the old offset while it renders.
        test.element.scrollLeft = 1500;
        expect(test.scrollTo).not.toHaveBeenCalled();
        rendered.forEach((callback) => callback());

        expect(test.scrollTo).toHaveBeenCalledWith({
            left: 4300 / 2 - 300,
            behavior: 'auto',
        });
        test.destroy();
    });
});

describe('EpgGuideViewportController', () => {
    it('reveals the moved grid focus and leaves a toolbar control focused', () => {
        const test = harness();
        test.controller.watch(test.viewport, test.destroyRef);
        test.renderedRange$.next({ start: 30, end: 40 });
        jest.mocked(test.viewport.measureScrollOffset).mockReturnValue(1800);
        const old = document.createElement('button');
        const next = document.createElement('button');
        next.setAttribute('data-epg-guide-grid', '');
        next.tabIndex = 0;
        const toolbar = document.createElement('button');
        test.element.append(old);
        document.body.append(test.element, toolbar);
        try {
            old.focus();
            test.controller.restoreFocus({ row: 5, block: null });
            expect(test.scrollToIndex).toHaveBeenCalledTimes(1);
            test.element.replaceChildren(next);
            test.renderedRange$.next({ start: 0, end: 10 });
            expect(document.activeElement).toBe(next);

            toolbar.focus();
            test.controller.restoreFocus({ row: 50, block: null });
            expect(test.scrollToIndex).toHaveBeenCalledTimes(1);
            expect(document.activeElement).toBe(toolbar);
        } finally {
            test.destroy();
            test.element.remove();
            toolbar.remove();
        }
    });

    it('requests the screenful it opens on before the viewport reports a range', () => {
        const { controller, ensureLoaded, host } = harness();
        controller.loadRenderedRange();
        // 30 rows from the playing one (40, three above it), with the buffer
        // on both sides; those about to be on screen first.
        const asked = ensureLoaded.mock.calls[0][0];
        expect(asked).toHaveLength(30 + 2 * EPG_GUIDE_ROW_BUFFER);
        expect(asked[0].id).toBe('c37');

        // Nothing plays: the top of the list, clamped.
        host.activeRow = () => -1;
        controller.loadRenderedRange();
        expect(ensureLoaded.mock.calls[1][0]).toHaveLength(
            30 + EPG_GUIDE_ROW_BUFFER
        );
        expect(ensureLoaded.mock.calls[1][0][0].id).toBe('c0');
    });

    it('buffers the rendered range on both sides and clamps at the ends', () => {
        const test = harness(100);
        test.controller.watch(test.viewport, test.destroyRef);

        test.renderedRange$.next({ start: 50, end: 60 });
        const middle = test.ensureLoaded.mock.calls.at(-1)?.[0];
        expect(middle[0].id).toBe(`c${50 - EPG_GUIDE_ROW_BUFFER}`);
        expect(middle).toHaveLength(10 + 2 * EPG_GUIDE_ROW_BUFFER);

        test.renderedRange$.next({ start: 0, end: 95 });
        const edges = test.ensureLoaded.mock.calls.at(-1)?.[0];
        expect(edges[0].id).toBe('c0');
        expect(edges).toHaveLength(100);
    });

    it('asks for the rows on screen before those drawn or buffered around them', () => {
        const test = harness(100);
        test.controller.watch(test.viewport, test.destroyRef);
        // 60 px rows in 400 px, 3000 px down: rows 50 to 56 are on screen.
        jest.mocked(test.viewport.measureScrollOffset).mockReturnValue(3000);

        test.renderedRange$.next({ start: 44, end: 63 });
        const asked: string[] = test.ensureLoaded.mock.calls
            .at(-1)?.[0]
            .map((row: { id: string }) => row.id);

        expect(asked.slice(0, 8)).toEqual([
            'c50',
            'c51',
            'c52',
            'c53',
            'c54',
            'c55',
            'c56',
            'c57',
        ]);
        // The hidden rows above come last, and none is lost.
        expect(asked.at(-1)).toBe('c49');
        expect(new Set(asked).size).toBe(19 + 2 * EPG_GUIDE_ROW_BUFFER);
        expect(asked).toHaveLength(19 + 2 * EPG_GUIDE_ROW_BUFFER);

        // 5-GUIDE-ARRET-LIGNES-CACHEES-D-ABORD-F5: five rows further, drawn
        // already: nothing is asked again. Once the list is still, the same
        // rows are wanted, those on screen then first.
        test.scrolled$.next(new Event('scroll'));
        jest.mocked(test.viewport.measureScrollOffset).mockReturnValue(3300);
        const wanted: string[] = test.moved.mock.lastCall?.[1]().map(
            (row: { id: string }) => row.id
        );
        expect([wanted[0], wanted.at(-1)]).toEqual(['c55', 'c54']);
        expect([...wanted].sort()).toEqual([...asked].sort());
        expect(test.ensureLoaded).toHaveBeenCalledTimes(1);
    });

    it('mirrors the viewport scroll offset to the host', () => {
        const test = harness();
        test.controller.watch(test.viewport, test.destroyRef);

        test.element.scrollLeft = 640;
        test.element.scrollTop = 120;
        test.scrolled$.next(new Event('scroll'));

        expect(test.setScrollLeft).toHaveBeenCalledWith(640, true);
        // 5-GUIDE-DEFILE-LIGNES-DU-PC-ATTENDENT-F5: what this PC has of its
        // rows is read at once after a jump, once it is still for the wheel.
        expect(test.moved).toHaveReturnedWith([120, 400]);
    });

    // 5-GUIDE-MOLETTE-PAS-MESUREE-F4: said to slide, the lane leaves the words
    // of each programme to the browser, which took most of the wheel's frames.
    it('says the lane slides from its first step sideways until the rows move, and never for the wheel', () => {
        const test = harness();
        test.controller.watch(test.viewport, test.destroyRef);
        const scrollTo = (left: number) => {
            test.element.scrollLeft = left;
            test.scrolled$.next(new Event('scroll'));
        };
        const said = () => {
            const { calls } = test.setScrollLeft.mock;
            return calls.splice(0);
        };
        // The wheel: the lane stays where it is.
        scrollTo(0);
        scrollTo(0);
        expect(said()).toEqual([[0], [0]]);

        // Notch after notch, the words stay with the browser.
        scrollTo(40);
        scrollTo(90);
        expect(said()).toEqual([
            [40, true],
            [90, true],
        ]);
        // A jump both ways may leave the lane there for one frame.
        scrollTo(90);
        scrollTo(91);
        expect(said()).toEqual([[91, true]]);
        // The rows alone move: the guide takes them back, once.
        scrollTo(91);
        scrollTo(91);
        expect(said()).toEqual([[91]]);

        // Off the page an element measures nothing.
        test.controller.rest();
        scrollTo(0);
        expect(said()).toEqual([]);
        test.destroy();
    });

    it('says it from the press on the lane scrollbar, before it moves; not from one on a programme', () => {
        const test = harness();
        test.controller.watch(test.viewport, test.destroyRef);
        const press = (target: HTMLElement, offsetY: number) =>
            target.dispatchEvent(
                Object.assign(new Event('pointerdown', { bubbles: true }), {
                    offsetY,
                })
            );
        // The list is 400px high, its scrollbar under it.
        press(test.spacer, 405);
        press(test.element, 200);
        expect(test.setScrollLeft).not.toHaveBeenCalled();
        press(test.element, 405);
        expect(test.setScrollLeft.mock.calls).toEqual([[0, true]]);

        test.destroy();
        press(test.element, 405);
        expect(test.setScrollLeft).toHaveBeenCalledTimes(1);
    });

    it('stops mirroring and loading once the host is destroyed', () => {
        const test = harness();
        test.controller.watch(test.viewport, test.destroyRef);
        test.destroy();
        test.ensureLoaded.mockClear();

        test.scrolled$.next(new Event('scroll'));
        test.renderedRange$.next({ start: 10, end: 20 });

        expect(test.setScrollLeft).not.toHaveBeenCalled();
        expect(test.ensureLoaded).not.toHaveBeenCalled();
    });

    it('scrolls the lane and the playing row to now in one call, and does nothing off-day', () => {
        const test = harness();
        test.controller.scrollToNow(900, true);
        // 1000 - 200 visible, a third of it kept to the left of the line; the
        // playing row 40 keeps three rows above it. A second, vertical smooth
        // scroll would cancel the horizontal one in Chromium (#1733).
        expect(test.scrollTo).toHaveBeenCalledTimes(1);
        expect(test.scrollTo).toHaveBeenCalledWith({
            left: 900 - 800 / 3,
            top: 37 * 60,
            behavior: 'smooth',
        });
        expect(test.scrollToIndex).not.toHaveBeenCalled();
        // A smooth scroll reports its own way there: said to slide first.
        expect(test.setScrollLeft.mock.calls).toEqual([[0, true]]);

        // The lane already there: only the rows move.
        test.setScrollLeft.mockClear();
        test.element.scrollLeft = 900 - 800 / 3;
        test.controller.scrollToNow(900, true);
        expect(test.setScrollLeft).not.toHaveBeenCalled();
        expect(test.placed).not.toHaveBeenCalled();

        test.scrollTo.mockClear();
        test.controller.scrollToNow(null, false);
        expect(test.scrollTo).not.toHaveBeenCalled();
    });

    it('scrolls only the lane to now when no channel is playing, or when the rows are to stay', () => {
        const test = harness();
        const { activeRow } = test.host;
        test.host.activeRow = () => -1;
        test.scrollTo.mockImplementation(({ left }: { left: number }) => {
            test.element.scrollLeft = left;
        });
        test.controller.scrollToNow(900, false);
        expect(test.scrollTo).toHaveBeenCalledWith({
            left: 900 - 800 / 3,
            behavior: 'auto',
        });
        // Said at once: the scroll event comes an image later, and the rows
        // draw only what is near the lane.
        expect(test.setScrollLeft.mock.calls).toEqual([[900 - 800 / 3]]);
        expect(test.placed).not.toHaveBeenCalled();

        // DEFAUT-GUIDE-RESTE-SUR-LA-VEILLE-F8: at midnight, a channel plays.
        test.host.activeRow = activeRow;
        test.element.scrollLeft = 0;
        test.scrollTo.mockClear();
        test.controller.scrollToNow(900, false, false);
        expect(test.scrollTo.mock.calls).toEqual([
            [{ left: 900 - 800 / 3, behavior: 'auto' }],
        ]);
    });

    it('waits for the first rendered rows before the initial jump, once, and has them drawn where it lands', () => {
        const test = harness();
        test.host.openingLeftPx = () => 900;
        const renders: Array<() => void> = [];
        const render = () => renders.splice(0).forEach((done) => done());
        test.host.afterRender = (callback) => renders.push(callback);
        const callback = jest.fn(() => test.controller.scrollToNow(900, false));
        TestBed.runInInjectionContext(() =>
            test.controller.follow(test.destroyRef, callback)
        );
        TestBed.tick();
        const left = 900 - 800 / 3;
        expect(test.setScrollLeft.mock.calls).toEqual([[left]]);

        // The rows too: row 40, three above it. Not before the CDK's first
        // render, which empties the height its spacer is given.
        expect(test.element.scrollTop).toBe(0);
        render();
        expect(test.spacer.style.height).toBe('6000px');
        expect(test.element.scrollTop).toBe(37 * 60);
        // Its event says nothing of the lane, still at midnight.
        test.scrolled$.next(new Event('scroll'));
        expect(test.setScrollLeft.mock.calls).toEqual([[left]]);
        // 5-GUIDE-DEFILE-LIGNES-DU-PC-ATTENDENT-F5: put there by the guide,
        // the first notch of the wheel is a step from there, no jump.
        expect(test.placed).toHaveReturnedWith(37 * 60);

        // The CDK reports an empty range before it has measured itself.
        test.renderedRange$.next({ start: 0, end: 0 });
        render();
        expect(callback).not.toHaveBeenCalled();

        test.renderedRange$.next({ start: 37, end: 44 });
        test.renderedRange$.next({ start: 38, end: 45 });
        render();
        expect(callback).toHaveBeenCalledTimes(1);
        // Told again: the playing channel may have come after the opening.
        expect(test.placed).toHaveBeenCalledTimes(2);
        test.element.scrollLeft = 640;
        test.scrolled$.next(new Event('scroll'));
        expect(test.setScrollLeft).toHaveBeenLastCalledWith(640, true);
        // The rows around come after the image (epg-guide.component.spec.ts).
        expect(test.drawNearRows.mock.calls).toEqual([[false]]);
        test.destroy();
    });

    it('closes cleanly when the viewport completes without ever rendering rows', async () => {
        const test = harness();
        const callback = jest.fn();
        const onUnhandledError = jest.fn();
        const previous = config.onUnhandledError;
        config.onUnhandledError = onUnhandledError;
        try {
            test.controller.whenRowsRendered(
                test.viewport,
                test.destroyRef,
                callback
            );
            // An empty scope: the CDK only ever reports an empty range, then
            // completes the stream when the guide closes.
            test.renderedRange$.next({ start: 0, end: 0 });
            test.renderedRange$.complete();
            // RxJS reports unhandled errors from a timeout.
            await new Promise((resolve) => setTimeout(resolve, 0));
        } finally {
            config.onUnhandledError = previous;
        }

        expect(onUnhandledError).not.toHaveBeenCalled();
        expect(callback).not.toHaveBeenCalled();
    });

    it('drops the initial jump when the host is destroyed first', () => {
        const test = harness();
        const callback = jest.fn();
        test.controller.whenRowsRendered(
            test.viewport,
            test.destroyRef,
            callback
        );
        test.destroy();

        test.renderedRange$.next({ start: 0, end: 12 });
        expect(callback).not.toHaveBeenCalled();
    });

    it('gives the DOM focus to the cell holding the roving tabindex', () => {
        const test = harness();
        const passive = document.createElement('div');
        passive.setAttribute('data-epg-guide-grid', '');
        passive.tabIndex = -1;
        const roving = document.createElement('div');
        roving.setAttribute('data-epg-guide-grid', '');
        roving.tabIndex = 0;
        test.element.append(passive, roving);
        const guide = test.host.guideElement();
        guide.tabIndex = -1;
        guide.append(test.element);
        document.body.append(guide);
        guide.focus();

        test.controller.focusRovingTarget();
        expect(document.activeElement).toBe(roving);

        // Nothing tabbable (a row scrolled out of the rendered range): the
        // current focus is left alone rather than reset.
        roving.remove();
        const outside = document.createElement('button');
        document.body.append(outside);
        outside.focus();
        test.controller.focusRovingTarget();
        expect(document.activeElement).toBe(outside);

        outside.remove();
        guide.remove();
    });

    it('focuses the roving target only once its row is rendered', () => {
        const test = harness();
        test.controller.watch(test.viewport, test.destroyRef);
        test.renderedRange$.next({ start: 0, end: 20 });
        const cell = document.createElement('button');
        cell.setAttribute('data-epg-guide-grid', '');
        cell.tabIndex = 0;
        const focus = jest.spyOn(cell, 'focus');

        // A smooth jump to row 40: the row is not rendered yet.
        test.controller.focusRovingTargetOnRow(40);
        expect(focus).not.toHaveBeenCalled();
        test.renderedRange$.next({ start: 20, end: 35 });
        expect(focus).not.toHaveBeenCalled();
        test.element.appendChild(cell);
        test.renderedRange$.next({ start: 30, end: 50 });
        expect(focus).toHaveBeenCalledWith({ preventScroll: true });

        // Already rendered: focused after the next render, and only once.
        focus.mockClear();
        test.controller.focusRovingTargetOnRow(35);
        expect(focus).toHaveBeenCalledTimes(1);
        test.renderedRange$.next({ start: 30, end: 60 });
        expect(focus).toHaveBeenCalledTimes(1);
    });

    it('drops a pending roving focus when a newer one is requested', () => {
        const test = harness();
        test.controller.watch(test.viewport, test.destroyRef);
        test.renderedRange$.next({ start: 0, end: 20 });
        const cell = document.createElement('button');
        cell.setAttribute('data-epg-guide-grid', '');
        cell.tabIndex = 0;
        test.element.appendChild(cell);
        const focus = jest.spyOn(cell, 'focus');

        test.controller.focusRovingTargetOnRow(40);
        test.controller.focusRovingTargetOnRow(60);
        focus.mockClear();
        test.renderedRange$.next({ start: 30, end: 50 });
        expect(focus).not.toHaveBeenCalled();
        test.renderedRange$.next({ start: 50, end: 70 });
        expect(focus).toHaveBeenCalledTimes(1);
    });

    it('does not take the focus from a control outside the grid', () => {
        const test = harness();
        const cell = document.createElement('button');
        cell.setAttribute('data-epg-guide-grid', '');
        cell.tabIndex = 0;
        test.element.appendChild(cell);
        const focus = jest.spyOn(cell, 'focus');
        const field = document.createElement('input');
        document.body.appendChild(field);
        field.focus();
        try {
            test.controller.focusRovingTarget();
            expect(focus).not.toHaveBeenCalled();
            expect(document.activeElement).toBe(field);
        } finally {
            field.remove();
        }
    });

    it('reveals the focused row and block, and ignores a null focus', () => {
        const test = harness();
        test.controller.revealFocus({ row: 40, block: 1 });
        expect(test.scrollToIndex).toHaveBeenCalledWith(38);
        expect(test.scrollTo).toHaveBeenCalledWith({
            left: 2000 - 40,
            behavior: 'smooth',
        });

        test.scrollTo.mockClear();
        test.controller.revealFocus({ row: 40, block: 0 });
        expect(test.scrollTo).not.toHaveBeenCalled();

        test.scrollToIndex.mockClear();
        test.controller.revealFocus(null);
        expect(test.scrollToIndex).not.toHaveBeenCalled();
    });
});

// Found on 19 Nov 2026 checking C87 A: switching the guide from a category to
// « All channels » kept the category's offset, an unrelated channel shown.
describe('EpgGuideViewportController after a scope switch', () => {
    it("shows the playing channel's row once the new list renders, the time kept", () => {
        const test = harness();
        const renders: Array<() => void> = [];
        test.host.afterRender = (callback) => renders.push(callback);
        test.element.scrollLeft = 1234;

        test.controller.watch(test.viewport, test.destroyRef);
        test.controller.placeNewList();
        expect(test.scrollTo).not.toHaveBeenCalled();
        // Drawn there at once, and only what is on screen (400px).
        expect(test.spacer.style.height).toBe('6000px');
        expect(test.element.scrollTop).toBe(2220);
        expect(test.placed).toHaveReturnedWith(2220);
        expect(test.setRenderedRange.mock.calls).toEqual([
            [{ start: 37, end: 44 }],
        ]);
        // On its way there the CDK draws nothing for a while: those rows'
        // programmes are asked for once, when they are there.
        test.renderedRange$.next({ start: 0, end: 0 });
        test.renderedRange$.next({ start: 37, end: 44 });
        expect(test.ensureLoaded).not.toHaveBeenCalled();

        renders.forEach((render) => render());
        expect(test.ensureLoaded).toHaveBeenCalledTimes(1);
        expect(test.ensureLoaded.mock.calls[0][0]).toHaveLength(
            7 + 2 * EPG_GUIDE_ROW_BUFFER
        );
        // Its rows may have changed since: told where it is put again.
        expect(test.placed).toHaveBeenCalledTimes(2);
        // Row 40, three rows of margin, 60px rows, as on opening.
        expect(test.scrollTo).toHaveBeenCalledWith({
            left: 1234,
            top: 2220,
            behavior: 'auto',
        });
    });

    it('shows the top when the new list does not hold the playing channel', () => {
        const test = harness();
        test.host.activeRow = () => -1;

        test.controller.placeNewList();
        expect(test.scrollTo).toHaveBeenCalledWith({
            left: 0,
            top: 0,
            behavior: 'auto',
        });
    });
});
