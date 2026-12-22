import { TestBed } from '@angular/core/testing';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    SHEET_BAR_BAND,
    SHEET_UNDER_BAR_MEDIA,
    SheetUnderBarService,
} from './sheet-under-bar';

/**
 * The window's width query and its intersection observers, by hand: a test
 * says whether the window is wide and how much of the image is left.
 */
function stubWindow(wide: boolean) {
    const listeners = new Set<() => void>();
    const query = {
        matches: wide,
        media: '',
        // Only `change` is the query's own event: any other name would
        // never be heard, nor taken back.
        addEventListener: (type: string, listener: () => void) => {
            if (type === 'change') listeners.add(listener);
        },
        removeEventListener: (type: string, listener: () => void) => {
            if (type === 'change') listeners.delete(listener);
        },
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
    Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: (media: string) => {
            asked.push(media);
            return query;
        },
    });
    Object.defineProperty(window, 'IntersectionObserver', {
        configurable: true,
        writable: true,
        value: FakeObserver,
    });
    return {
        asked,
        observers,
        /** The mark (the top of the hero's text) is (or not) below the band. */
        imageLeft(left: boolean) {
            for (const observer of observers) {
                observer.callback(
                    [
                        { isIntersecting: left },
                    ] as unknown as IntersectionObserverEntry[],
                    {} as IntersectionObserver
                );
            }
        },
        resize(nowWide: boolean) {
            query.matches = nowWide;
            for (const listener of [...listeners]) listener();
        },
        listeners,
        restore() {
            Object.defineProperty(window, 'matchMedia', {
                configurable: true,
                writable: true,
                value: saved.matchMedia,
            });
            Object.defineProperty(window, 'IntersectionObserver', {
                configurable: true,
                writable: true,
                value: saved.observer,
            });
        },
    };
}

// 3R-TEL-ENTETE-2-F5: the phone's half of the query is the shell's own
// (`TOUCH_PHONE_MEDIA`), which this library cannot import (Nx boundaries).
describe('SHEET_UNDER_BAR_MEDIA', () => {
    it('ends with the shell’s TOUCH_PHONE_MEDIA, word for word', () => {
        const shell = readFileSync(
            resolve(
                process.cwd(),
                'libs/workspace/shell/util/src/lib/touch-phone.ts'
            ),
            'utf8'
        );
        const phone = /TOUCH_PHONE_MEDIA =\s*'([^']+)'/.exec(shell)?.[1];
        expect(phone).toBeTruthy();
        expect(SHEET_UNDER_BAR_MEDIA).toBe(`(min-width: 641px), ${phone}`);
    });
});

describe('SheetUnderBarService (C263 a)', () => {
    let service: SheetUnderBarService;
    let win: ReturnType<typeof stubWindow> | null = null;

    beforeEach(() => {
        TestBed.configureTestingModule({});
        service = TestBed.inject(SheetUnderBarService);
    });

    afterEach(() => {
        win?.restore();
        win = null;
    });

    it('reports a sheet on a wide window, only its image under the bar while the top of its text is below the band (3R-FICHE-DEFILE)', () => {
        win = stubWindow(true);
        // The mark sits in the hero, as in the sheet: the hero itself (taller,
        // its top under the bar at once) must not be what is watched.
        const hero = document.createElement('div');
        const mark = hero.appendChild(document.createElement('div'));
        const stop = service.watch({}, mark);

        expect(win.asked).toEqual([SHEET_UNDER_BAR_MEDIA]);
        // A wide window, or a phone held upright (3R-TEL-ENTETE-2-F5).
        expect(SHEET_UNDER_BAR_MEDIA).toBe(
            '(min-width: 641px), (hover: none) and (pointer: coarse) and (max-width: 699px)'
        );
        // The bar's own band, not the home page's 144px: the mark is the top
        // of the text, which must never run under a transparent bar.
        expect(SHEET_BAR_BAND).toBe(90);
        expect(win.observers).toHaveLength(1);
        expect(win.observers[0].margin).toBe('-90px 0px 0px 0px');
        expect(win.observers[0].watched).toEqual([mark]);
        // Wide: the sheet runs under the bar at once, before any answer.
        expect(service.active()).toBe(true);
        expect(service.imageUnderBar()).toBe(false);

        win.imageLeft(true);
        expect(service.imageUnderBar()).toBe(true);
        // Scrolled past: the bar gets its background back.
        win.imageLeft(false);
        expect(service.imageUnderBar()).toBe(false);
        expect(service.active()).toBe(true);

        win.imageLeft(true);
        stop();
        expect(service.active()).toBe(false);
        expect(service.imageUnderBar()).toBe(false);
        expect(win.observers[0].disconnected).toBe(true);
        expect(win.listeners.size).toBe(0);
    });

    it('stays below the bar where the query fails (a narrow window with a mouse), and follows the window when it widens or narrows', () => {
        win = stubWindow(false);
        const stop = service.watch({}, document.createElement('div'));
        win.imageLeft(true);
        expect(service.active()).toBe(false);
        expect(service.imageUnderBar()).toBe(false);

        win.resize(true);
        expect(service.active()).toBe(true);
        expect(service.imageUnderBar()).toBe(true);

        win.resize(false);
        expect(service.active()).toBe(false);
        expect(service.imageUnderBar()).toBe(false);
        stop();
    });

    it('keeps the bar clear while one of two sheets still holds it', () => {
        win = stubWindow(true);
        const stopWaiting = service.watch({}, document.createElement('div'));
        const stopLoaded = service.watch({}, document.createElement('div'));
        win.imageLeft(true);
        // The waiting sheet leaves its place to the loaded one.
        stopWaiting();
        expect(service.active()).toBe(true);
        expect(service.imageUnderBar()).toBe(true);
        stopLoaded();
        expect(service.active()).toBe(false);
        expect(service.imageUnderBar()).toBe(false);
    });

    it('stops counting a sheet kept aside (its mark out of the page) on recheck, and counts it again once back (T-TEL-MINI-LECTEUR)', () => {
        win = stubWindow(true);
        const page = document.body.appendChild(document.createElement('div'));
        const mark = page.appendChild(document.createElement('div'));
        const stop = service.watch({}, mark);
        win.imageLeft(true);
        expect(service.active()).toBe(true);
        expect(service.imageUnderBar()).toBe(true);

        // The route reuse strategy takes the sheet out of the page, alive.
        page.remove();
        service.recheck();
        expect(service.active()).toBe(false);
        expect(service.imageUnderBar()).toBe(false);

        // « Remettre en grand »: the same sheet back in the page.
        document.body.appendChild(page);
        service.recheck();
        expect(service.active()).toBe(true);
        expect(service.imageUnderBar()).toBe(true);

        // Destroyed while aside: nothing of it stays counted.
        page.remove();
        service.recheck();
        stop();
        document.body.appendChild(page);
        service.recheck();
        expect(service.active()).toBe(false);
        page.remove();
    });

    it('leaves a sheet whose mark was never in the page counted until a recheck', () => {
        win = stubWindow(true);
        const stop = service.watch({}, document.createElement('div'));
        expect(service.active()).toBe(true);
        service.recheck();
        expect(service.active()).toBe(false);
        stop();
    });

    it('does nothing where the window cannot tell (no width query, no observer)', () => {
        const saved = window.IntersectionObserver;
        Object.defineProperty(window, 'IntersectionObserver', {
            configurable: true,
            writable: true,
            value: undefined,
        });
        try {
            const stop = service.watch({}, document.createElement('div'));
            expect(service.active()).toBe(false);
            expect(() => stop()).not.toThrow();
        } finally {
            Object.defineProperty(window, 'IntersectionObserver', {
                configurable: true,
                writable: true,
                value: saved,
            });
        }
    });
});
