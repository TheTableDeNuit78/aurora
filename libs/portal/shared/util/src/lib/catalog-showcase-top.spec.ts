import { effect } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CatalogShowcaseLayoutService } from './catalog-showcase';
import { SHEET_BAR_BAND, SHEET_UNDER_BAR_MEDIA } from './sheet-under-bar';

/**
 * The window's width query and its intersection observers, by hand: a test
 * says whether the window is wide and whether the title's top is below the
 * bar's band.
 */
function stubWindow(wide: boolean) {
    const listeners = new Set<() => void>();
    const query = {
        matches: wide,
        addEventListener: (_: string, listener: () => void) =>
            listeners.add(listener),
        removeEventListener: (_: string, listener: () => void) =>
            listeners.delete(listener),
    };
    const observers: {
        callback: IntersectionObserverCallback;
        margin: string | undefined;
        watched: Element[];
        disconnected: boolean;
    }[] = [];
    class FakeObserver {
        private readonly entry;
        constructor(
            callback: IntersectionObserverCallback,
            options?: IntersectionObserverInit
        ) {
            this.entry = {
                callback,
                margin: options?.rootMargin,
                watched: [] as Element[],
                disconnected: false,
            };
            observers.push(this.entry);
        }
        observe(target: Element) {
            this.entry.watched.push(target);
        }
        disconnect() {
            this.entry.disconnected = true;
        }
    }
    const saved = {
        matchMedia: window.matchMedia,
        observer: window.IntersectionObserver,
    };
    const asked: string[] = [];
    const define = (name: string, value: unknown) =>
        Object.defineProperty(window, name, {
            configurable: true,
            writable: true,
            value,
        });
    define('matchMedia', (media: string) => {
        asked.push(media);
        return query;
    });
    define('IntersectionObserver', FakeObserver);
    return {
        asked,
        observers,
        /** The observer at `index` sees its mark below the band, or not. */
        below(index: number, isIntersecting: boolean) {
            observers[index].callback(
                [{ isIntersecting }] as unknown as IntersectionObserverEntry[],
                {} as IntersectionObserver
            );
        },
        resize(nowWide: boolean) {
            query.matches = nowWide;
            for (const listener of [...listeners]) listener();
        },
        listeners,
        restore() {
            define('matchMedia', saved.matchMedia);
            define('IntersectionObserver', saved.observer);
        },
    };
}

describe('CatalogShowcaseLayoutService.watchTop (C276 a)', () => {
    let layout: CatalogShowcaseLayoutService;
    let win: ReturnType<typeof stubWindow> | null = null;

    beforeEach(() => {
        TestBed.configureTestingModule({});
        layout = TestBed.inject(CatalogShowcaseLayoutService);
    });

    afterEach(() => {
        win?.restore();
        win = null;
    });

    it('reports the top clear while the title is below the bar’s band, on a wide window', () => {
        win = stubWindow(true);
        const mark = document.createElement('div');
        const stop = layout.watchTop({}, mark);

        // The sheet's measure: the same width, the bar's own band.
        expect(win.asked).toEqual([SHEET_UNDER_BAR_MEDIA]);
        expect(win.observers).toHaveLength(1);
        expect(win.observers[0].margin).toBe(
            `-${SHEET_BAR_BAND}px 0px 0px 0px`
        );
        expect(SHEET_BAR_BAND).toBe(90);
        expect(win.observers[0].watched).toEqual([mark]);
        // Nothing said yet: not clear, the bar keeps what it had.
        expect(layout.topClear()).toBe(false);

        win.below(0, true);
        expect(layout.topClear()).toBe(true);
        // The page scrolled: the title goes under the bar.
        win.below(0, false);
        expect(layout.topClear()).toBe(false);
        win.below(0, true);
        expect(layout.topClear()).toBe(true);

        stop();
        expect(win.observers[0].disconnected).toBe(true);
        expect(win.listeners.size).toBe(0);
        expect(layout.topClear()).toBe(false);
    });

    it('never reports it on a narrow window, where the bar wraps above the page', () => {
        win = stubWindow(false);
        const stop = layout.watchTop({}, document.createElement('div'));
        win.below(0, true);
        expect(layout.topClear()).toBe(false);

        win.resize(true);
        expect(layout.topClear()).toBe(true);
        win.resize(false);
        expect(layout.topClear()).toBe(false);
        stop();
    });

    it('keeps one page’s report when another stops (Films left for Series)', () => {
        win = stubWindow(true);
        const stopFilms = layout.watchTop({}, document.createElement('div'));
        const stopSeries = layout.watchTop({}, document.createElement('div'));
        win.below(0, true);
        win.below(1, true);

        stopFilms();
        expect(layout.topClear()).toBe(true);
        stopSeries();
        expect(layout.topClear()).toBe(false);
    });

    it('lets a page report from its effect without that effect following the report', () => {
        const owner = {};
        const other = {};
        let runs = 0;
        TestBed.runInInjectionContext(() =>
            effect(() => {
                runs += 1;
                layout.setTopClear(owner, true);
            })
        );
        TestBed.flushEffects();
        expect(runs).toBe(1);
        expect(layout.topClear()).toBe(true);

        // Another page reports: the first page's effect does not run again
        // (reading the report there made the page's effect loop, 18:03).
        layout.setTopClear(other, true);
        layout.setTopClear(owner, false);
        TestBed.flushEffects();
        expect(runs).toBe(1);
        expect(layout.topClear()).toBe(true);
    });

    it('does nothing where the window has no intersection observer', () => {
        win = stubWindow(true);
        Object.defineProperty(window, 'IntersectionObserver', {
            configurable: true,
            writable: true,
            value: undefined,
        });
        const stop = layout.watchTop({}, document.createElement('div'));
        expect(layout.topClear()).toBe(false);
        expect(() => stop()).not.toThrow();
    });
});
