import {
    createEnvironmentInjector,
    DestroyRef,
    EnvironmentInjector,
    NgZone,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { watchPhonePageScroll } from './phone-page-scroll';
import { markScrollingBoxes, SCROLL_REST_MS } from './scrolling-boxes';

/** A box that scrolls `height` px of content in `client` px. */
function box(parent: HTMLElement, height: number, client: number) {
    const element = document.createElement('div');
    parent.append(element);
    Object.defineProperty(element, 'scrollHeight', { value: height });
    Object.defineProperty(element, 'clientHeight', { value: client });
    return element;
}

/** Scrolls `element` to `top`, as the browser tells it: no bubbling. */
function scrollTo(element: HTMLElement, top: number): void {
    Object.defineProperty(element, 'scrollTop', {
        configurable: true,
        value: top,
    });
    element.dispatchEvent(new Event('scroll'));
}

function setUp(onPhone = true) {
    const host = document.createElement('div');
    const bar = document.createElement('aside');
    const page = document.createElement('main');
    host.append(bar, page);
    document.body.append(host);
    const injector = createEnvironmentInjector(
        [],
        TestBed.inject(EnvironmentInjector)
    );
    const zone = TestBed.inject(NgZone);
    const run = jest.spyOn(zone, 'run');
    const outside = jest.spyOn(zone, 'runOutsideAngular');
    const phone = signal(onPhone);
    const scrolled = signal(false);
    watchPhonePageScroll({
        host,
        page: () => page,
        phone,
        scrolled,
        zone,
        destroyRef: injector.get(DestroyRef),
    });
    return { host, bar, page, injector, run, outside, phone, scrolled };
}

describe('watchPhonePageScroll', () => {
    afterEach(() => {
        jest.restoreAllMocks();
        document.body.replaceChildren();
    });

    it('listens outside Angular, and says « scrolled » once a page scroller leaves its top, then « at the top » again', () => {
        const { page, outside, scrolled } = setUp();
        expect(outside).toHaveBeenCalledTimes(1);
        const grid = box(page, 2000, 600);

        scrollTo(grid, 200);
        expect(scrolled()).toBe(true);
        scrollTo(grid, 0);
        expect(scrolled()).toBe(false);
    });

    it('counts the page’s own box (the home page scrolls in it)', () => {
        const { page, scrolled } = setUp();
        Object.defineProperty(page, 'scrollHeight', { value: 3000 });
        Object.defineProperty(page, 'clientHeight', { value: 800 });

        scrollTo(page, 40);
        expect(scrolled()).toBe(true);
    });

    it('comes back into Angular only when the state changes', () => {
        const { page, run } = setUp();
        const grid = box(page, 2000, 600);

        scrollTo(grid, 100);
        scrollTo(grid, 300);
        scrollTo(grid, 500);
        expect(run).toHaveBeenCalledTimes(1);
        scrollTo(grid, 0);
        scrollTo(grid, 0);
        expect(run).toHaveBeenCalledTimes(2);
    });

    it('ignores a row slid sideways, and anything outside the page', () => {
        const { bar, page, scrolled } = setUp();
        const grid = box(page, 2000, 600);
        const rail = box(page, 120, 120);
        const barList = box(bar, 900, 300);

        scrollTo(grid, 200);
        scrollTo(rail, 0);
        expect(scrolled()).toBe(true);

        scrollTo(grid, 0);
        scrollTo(barList, 150);
        expect(scrolled()).toBe(false);
    });

    it('does nothing off a phone (the PC keeps its bar as before)', () => {
        const { page, run, scrolled } = setUp(false);
        scrollTo(box(page, 2000, 600), 300);
        expect(scrolled()).toBe(false);
        expect(run).not.toHaveBeenCalled();
    });

    it('stops listening when its owner goes', () => {
        const { page, injector, scrolled } = setUp();
        const grid = box(page, 2000, 600);
        injector.destroy();

        scrollTo(grid, 300);
        expect(scrolled()).toBe(false);
    });
});

// 5-MOLETTE-SANS-MOUVEMENT-DE-SURVOL-F8: the cards that pass under a mouse that
// stays where it is move only once their list rests.
describe('markScrollingBoxes', () => {
    const asked = globalThis.matchMedia;

    function onTheMove(hovers = true) {
        jest.useFakeTimers();
        globalThis.matchMedia = ((media: string) => ({
            matches: hovers && media === '(any-hover: hover)',
        })) as typeof globalThis.matchMedia;
        const host = document.createElement('div');
        const page = document.createElement('main');
        host.append(page);
        document.body.append(host);
        const injector = createEnvironmentInjector(
            [],
            TestBed.inject(EnvironmentInjector)
        );
        const zone = TestBed.inject(NgZone);
        const run = jest.spyOn(zone, 'run');
        const outside = jest.spyOn(zone, 'runOutsideAngular');
        markScrollingBoxes({
            host,
            page: () => page,
            zone,
            destroyRef: injector.get(DestroyRef),
        });
        const marked = () =>
            Array.from(document.querySelectorAll('.is-scrolling'));
        const moved = () =>
            Array.from(document.querySelectorAll('.has-scrolled'));
        return { host, page, injector, run, outside, marked, moved };
    }

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
        globalThis.matchMedia = asked;
        document.body.replaceChildren();
    });

    it('marks the box that scrolls, and it alone, until it rests; that it has scrolled, for good', () => {
        const { host, page, marked, moved, run, outside } = onTheMove();
        const grid = box(page, 2000, 600);
        const column = box(host, 900, 600);
        expect(marked()).toEqual([]);
        expect(moved()).toEqual([]);

        scrollTo(grid, 40);
        expect(marked()).toEqual([grid]);
        expect(moved()).toEqual([grid]);
        // Still on its way: each `scroll` puts the rest off.
        jest.advanceTimersByTime(SCROLL_REST_MS - 10);
        scrollTo(grid, 90);
        jest.advanceTimersByTime(SCROLL_REST_MS - 10);
        expect(marked()).toEqual([grid]);
        scrollTo(column, 20);
        expect(marked()).toEqual([grid, column]);

        // Each box rests in its own time.
        jest.advanceTimersByTime(10);
        expect(marked()).toEqual([column]);
        jest.advanceTimersByTime(SCROLL_REST_MS);
        expect(marked()).toEqual([]);
        expect(moved()).toEqual([grid, column]);
        // And starts again.
        scrollTo(grid, 0);
        expect(marked()).toEqual([grid]);

        // The shell's own box, which the next page gets too, keeps no trace
        // of it (5-POINTS-ROUGES-ETEINTS-APRES-UN-DEFILEMENT-F3).
        scrollTo(page, 300);
        expect(marked()).toEqual([page, grid]);
        expect(moved()).toEqual([grid, column]);

        expect(outside).toHaveBeenCalledTimes(1);
        expect(run).not.toHaveBeenCalled();
    });

    it('marks nothing where nothing hovers (a phone), nor once its owner is gone', () => {
        const phone = onTheMove(false);
        scrollTo(box(phone.host, 2000, 600), 40);
        expect(phone.marked()).toEqual([]);

        const { host, injector, marked } = onTheMove();
        injector.destroy();
        scrollTo(box(host, 2000, 600), 40);
        expect(marked()).toEqual([]);
    });
});
