import { FocusMonitor } from '@angular/cdk/a11y';
import { ApplicationRef, EnvironmentInjector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import { SheetUnderBarService } from '@iptvnator/portal/shared/util';
import { TmdbRuntimeService } from '@iptvnator/services';
import { AgeRatingPresentationService } from '@iptvnator/services/age-rating';
import { TranslateModule } from '@ngx-translate/core';
import {
    rehearseSheet,
    SHEET_REHEARSAL_STEPS,
    SheetRehearsalComponent,
} from './sheet-rehearsal.component';

// 3R-VERROUS-VITESSE-APRES-G22-F4: the first film sheet of a session took
// twice the time of the next ones, its code prepared function by function
// after the click. It is drawn once at rest instead: nobody may see it, hear
// it, lose the focus to it or wait for it.

describe('the sheet drawn once before the first click', () => {
    const register = jest.fn(() => () => undefined);
    const watch = jest.fn(() => () => undefined);
    const realResizeObserver = globalThis.ResizeObserver;
    /** The observers made, and those still following something. */
    let observersMade = 0;
    const observersLeft = new Set<object>();

    class ResizeObserverStub {
        constructor() {
            observersMade += 1;
            observersLeft.add(this);
        }
        readonly observe = jest.fn();
        readonly unobserve = jest.fn();
        disconnect(): void {
            observersLeft.delete(this);
        }
    }

    beforeEach(() => {
        register.mockClear();
        watch.mockClear();
        observersMade = 0;
        observersLeft.clear();
        Object.defineProperty(globalThis, 'ResizeObserver', {
            configurable: true,
            writable: true,
            value: ResizeObserverStub,
        });
        TestBed.configureTestingModule({
            imports: [SheetRehearsalComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: WorkspaceBackNavigationService,
                    useValue: { register },
                },
                { provide: SheetUnderBarService, useValue: { watch } },
                {
                    provide: TmdbRuntimeService,
                    useValue: { isEnabled: () => true },
                },
                {
                    provide: AgeRatingPresentationService,
                    useValue: {
                        country: signal('FR'),
                        countryName: (code: string) => code,
                    },
                },
            ],
        });
    });

    afterEach(() => {
        jest.restoreAllMocks();
        Object.defineProperty(globalThis, 'ResizeObserver', {
            configurable: true,
            writable: true,
            value: realResizeObserver,
        });
    });

    /** The page's idle moments, handed out one at a time. */
    function rehearse() {
        const waiting: (() => void)[] = [];
        // Made with the app, not by a sheet: its own listeners stay.
        TestBed.inject(FocusMonitor);
        const made = jest.spyOn(document, 'createElement');
        const listen = jest.spyOn(document, 'addEventListener');
        const forget = jest.spyOn(document, 'removeEventListener');
        rehearseSheet(TestBed.inject(EnvironmentInjector), (run) =>
            waiting.push(run)
        );
        return {
            waiting,
            idle: () => {
                const run = waiting.shift();
                if (!run) throw new Error('nothing waits for an idle moment');
                run();
                // What a component leaves for after the render: its focus.
                TestBed.inject(ApplicationRef).tick();
            },
            sheet: () =>
                made.mock.results
                    .map(({ value }) => value as HTMLElement)
                    .find(
                        ({ localName }) => localName === 'app-sheet-rehearsal'
                    ),
            listenersMade: () => listen.mock.calls.map(([type]) => type),
            listenersLeft: () =>
                listen.mock.calls
                    .filter(
                        ([type, listener]) =>
                            !forget.mock.calls.some(
                                (call) =>
                                    call[0] === type && call[1] === listener
                            )
                    )
                    .map(([type]) => type),
        };
    }

    it('waits for the page to be idle, and again before each of its three parts', () => {
        const { waiting, idle, sheet } = rehearse();
        expect(sheet()).toBeUndefined();

        const shown = () => ({
            head: !!sheet()?.querySelector('app-content-hero'),
            buttons: !!sheet()?.querySelector('app-vod-more-menu'),
            rows: !!sheet()?.querySelector('app-similar-rail'),
        });
        expect(waiting).toHaveLength(1);
        idle();
        expect(shown()).toEqual({ head: true, buttons: false, rows: false });

        expect(waiting).toHaveLength(1);
        idle();
        expect(shown()).toEqual({ head: true, buttons: true, rows: false });

        expect(waiting).toHaveLength(1);
        idle();
        expect(SHEET_REHEARSAL_STEPS).toBe(3);
        expect(waiting).toHaveLength(0);
    });

    it('is never in the page, takes no focus and claims neither its Back nor its top', () => {
        const page = document.body.innerHTML;
        const focused = document.activeElement;
        const { idle, sheet } = rehearse();
        for (let step = 1; step <= SHEET_REHEARSAL_STEPS; step += 1) {
            idle();
            expect(sheet()?.isConnected).toBe(false);
            expect(document.body.innerHTML).toBe(page);
            expect(document.activeElement).toBe(focused);
        }
        expect(register).not.toHaveBeenCalled();
        expect(watch).not.toHaveBeenCalled();
    });

    it('is thrown away once drawn: no listener nor observer is left', () => {
        const { idle, listenersMade, listenersLeft } = rehearse();
        idle();
        expect(listenersMade()).toContain('keydown');
        expect(observersMade).toBeGreaterThan(0);
        idle();
        idle();
        expect(listenersLeft()).toEqual([]);
        expect(observersLeft.size).toBe(0);
    });

    it('drops a failure at its first part and asks for nothing more', () => {
        const waiting: (() => void)[] = [];
        const refusing = {
            get: () => {
                throw new Error('refused');
            },
        } as unknown as EnvironmentInjector;
        rehearseSheet(refusing, (run) => waiting.push(run));
        const first = waiting.shift();
        expect(first).toBeDefined();
        expect(() => first?.()).not.toThrow();
        expect(waiting).toHaveLength(0);
    });

    it('drops a failure half-way, and throws away what was drawn', () => {
        // The menu of the second part asks for it.
        TestBed.overrideProvider(TmdbRuntimeService, {
            useFactory: () => {
                throw new Error('refused');
            },
            deps: [],
        });
        const { waiting, idle, listenersLeft } = rehearse();
        idle();
        expect(waiting).toHaveLength(1);
        expect(observersLeft.size).toBeGreaterThan(0);

        expect(() => idle()).not.toThrow();
        expect(waiting).toHaveLength(0);
        expect(listenersLeft()).toEqual([]);
        expect(observersLeft.size).toBe(0);
    });

    it('asks the browser itself for its idle moments', () => {
        const asked = jest.fn();
        Object.defineProperty(globalThis, 'requestIdleCallback', {
            configurable: true,
            value: asked,
        });
        try {
            rehearseSheet(TestBed.inject(EnvironmentInjector));
            expect(asked).toHaveBeenCalledTimes(1);
            expect(asked).toHaveBeenCalledWith(expect.any(Function), {
                timeout: 5000,
            });
        } finally {
            Reflect.deleteProperty(globalThis, 'requestIdleCallback');
        }
    });

    it('draws every part of a film’s sheet, and fetches nothing', () => {
        const fixture = TestBed.createComponent(SheetRehearsalComponent);
        fixture.componentInstance.step.set(SHEET_REHEARSAL_STEPS);
        fixture.detectChanges();
        const sheet = fixture.nativeElement as HTMLElement;
        const count = (selector: string) =>
            sheet.querySelectorAll(selector).length;

        expect(count('app-content-hero')).toBe(1);
        // The language, the rating, and the one the age is drawn with.
        expect(count('app-meta-chip')).toBe(3);
        expect(count('app-age-rating-chip app-meta-chip')).toBe(1);
        expect(count('app-detail-credits')).toBe(1);
        expect(count('app-detail-action-button')).toBe(2);
        expect(count('app-vod-more-menu')).toBe(1);
        expect(count('app-similar-rail .similar-card')).toBe(2);
        expect(count('app-cast-crew-row .person')).toBe(2);

        const pictures = Array.from(sheet.querySelectorAll('img'));
        expect(pictures.length).toBeGreaterThan(2);
        for (const picture of pictures) {
            expect(picture.getAttribute('src')).toMatch(/^data:/u);
        }
        // Every icon carries SVG's own namespace, an address nobody asks for.
        const drawn = sheet.innerHTML.replace(/ xmlns="[^"]*"/gu, '');
        expect(drawn).toContain('<svg');
        expect(drawn).not.toMatch(/https?:/u);
    });
});
