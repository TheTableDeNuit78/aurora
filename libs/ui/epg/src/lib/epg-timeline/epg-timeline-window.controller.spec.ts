import { afterEveryRender, Injector } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { TranslateService } from '@ngx-translate/core';
import { NEVER, of } from 'rxjs';
import { EpgTimelineComponent } from './epg-timeline.component';
import {
    marksInRange,
    renderItemsInRange,
    TIMELINE_WINDOW_BUFFER_VIEWPORTS,
    timelineWindowRange,
    viewportFromScroller,
    viewportNeedsWindow,
} from './epg-timeline-window.controller';
import {
    TIMELINE_MINUTE_MS,
    TimelineRenderItem,
    TimelineTick,
} from './epg-timeline.utils';

const SLOT_MIN = 30;

function programAt(startOffsetMin: number, title: string): EpgProgram {
    const start = new Date(Date.now() + startOffsetMin * TIMELINE_MINUTE_MS);
    const stop = new Date(start.getTime() + SLOT_MIN * TIMELINE_MINUTE_MS);
    return {
        start: start.toISOString(),
        stop: stop.toISOString(),
        channel: 'ch',
        title,
        desc: null,
        category: null,
    };
}

/**
 * The Xtream mock's shape: 240 half-hour slots, two days back, three ahead.
 * Now falls in the middle of slot 96.
 */
function mockSchedule(): EpgProgram[] {
    const firstOffsetMin = -2 * 24 * 60 - SLOT_MIN / 2;
    return Array.from({ length: 240 }, (_, index) =>
        programAt(firstOffsetMin + index * SLOT_MIN, `Slot ${index}`)
    );
}

/** Half-hour slots from local midnight two days back: the axis start. */
function midnightSchedule(): EpgProgram[] {
    const midnight = new Date(Date.now() - 2 * 24 * 60 * TIMELINE_MINUTE_MS);
    midnight.setHours(0, 0, 0, 0);
    const startOffsetMin =
        (midnight.getTime() - Date.now()) / TIMELINE_MINUTE_MS;
    return Array.from({ length: 240 }, (_, index) =>
        programAt(startOffsetMin + index * SLOT_MIN, `Slot ${index}`)
    );
}

function item(key: string, leftPx: number, widthPx: number) {
    return { kind: 'group', key, leftPx, widthPx } as TimelineRenderItem;
}

describe('timeline window helpers', () => {
    const axis = { startMs: 0, endMs: 3 * 24 * 60 * TIMELINE_MINUTE_MS };

    it('spans the viewport plus the buffer on both sides of the centre', () => {
        const range = timelineWindowRange(
            { centreMs: 1000 * TIMELINE_MINUTE_MS, widthPx: 800 },
            axis,
            2
        );
        const half = 800 * (0.5 + TIMELINE_WINDOW_BUFFER_VIEWPORTS);
        expect(range).toEqual({ startPx: 2000 - half, endPx: 2000 + half });
    });

    it('keeps the items overlapping the range, in order', () => {
        const items = [
            item('before', 0, 90),
            item('touching', 50, 60),
            item('inside', 200, 50),
            item('straddling', 280, 100),
            item('after', 400, 50),
        ];
        const kept = renderItemsInRange(items, { startPx: 100, endPx: 300 });
        expect(kept.map((entry) => entry.key)).toEqual([
            'touching',
            'inside',
            'straddling',
        ]);
    });

    it('keeps a mark whose label can still reach into the range', () => {
        const marks: TimelineTick[] = [
            { ms: 1, offsetMin: 0 },
            { ms: 2, offsetMin: 400 },
            { ms: 3, offsetMin: 600 },
            { ms: 4, offsetMin: 1200 },
        ];
        const kept = marksInRange(marks, 1, { startPx: 500, endPx: 1000 });
        expect(kept.map((mark) => mark.ms)).toEqual([2, 3]);
    });

    it('measures the centre of the scrolled viewport in epoch time', () => {
        expect(viewportFromScroller(1000, 400, axis, 2)).toEqual({
            centreMs: 600 * TIMELINE_MINUTE_MS,
            widthPx: 400,
        });
    });

    it('re-windows after a quarter-viewport move or a wider ribbon only', () => {
        const current = { centreMs: 0, widthPx: 800 };
        const at = (px: number, widthPx = 800) => ({
            centreMs: px * TIMELINE_MINUTE_MS,
            widthPx,
        });
        expect(viewportNeedsWindow(current, at(199), 1)).toBe(false);
        expect(viewportNeedsWindow(current, at(-200), 1)).toBe(true);
        expect(viewportNeedsWindow(current, at(0, 600), 1)).toBe(false);
        expect(viewportNeedsWindow(current, at(0, 900), 1)).toBe(true);
    });
});

describe('EpgTimelineComponent ribbon windowing', () => {
    let fixture: ComponentFixture<EpgTimelineComponent>;
    let component: EpgTimelineComponent;
    let ribbonWidth: number;
    let frames: FrameRequestCallback[];

    function flushFrames(): void {
        while (frames.length > 0) {
            frames.splice(0).forEach((callback) => callback(0));
            fixture.detectChanges();
        }
    }

    beforeEach(() => {
        TestBed.configureTestingModule({
            imports: [EpgTimelineComponent],
            providers: [
                {
                    provide: MatDialog,
                    useValue: {
                        open: () => ({ afterClosed: () => of(undefined) }),
                    },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        currentLang: 'en',
                        defaultLang: 'en',
                        onLangChange: NEVER,
                        onTranslationChange: NEVER,
                        onDefaultLangChange: NEVER,
                        get: (key: string) => of(key),
                        instant: (key: string) => key,
                    },
                },
            ],
        });
        ribbonWidth = 800;
        jest.spyOn(
            HTMLElement.prototype,
            'clientWidth',
            'get'
        ).mockImplementation(() => ribbonWidth);
        // Queue frame callbacks; `flushFrames` runs them like a frame would.
        frames = [];
        jest.spyOn(window, 'requestAnimationFrame').mockImplementation(
            (callback) => frames.push(callback)
        );
        jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(
            () => undefined
        );
        HTMLElement.prototype.scrollTo = function (
            this: HTMLElement,
            options?: ScrollToOptions | number
        ) {
            if (typeof options === 'object' && options.left !== undefined) {
                this.scrollLeft = options.left;
            }
        } as HTMLElement['scrollTo'];

        fixture = TestBed.createComponent(EpgTimelineComponent);
        component = fixture.componentInstance;
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    function render(programs: EpgProgram[]): void {
        fixture.componentRef.setInput('programs', programs);
        fixture.detectChanges();
        flushFrames();
    }

    function ribbon(): HTMLElement {
        return fixture.nativeElement.querySelector('.epg-timeline__ribbon');
    }

    function renderedTitles(): string[] {
        return Array.from(
            fixture.nativeElement.querySelectorAll(
                '.epg-timeline__block-title'
            ) as NodeListOf<HTMLElement>
        ).map((title) => title.textContent?.trim() ?? '');
    }

    function scrollRibbonTo(left: number): void {
        ribbon().scrollLeft = left;
        ribbon().dispatchEvent(new Event('scroll'));
        flushFrames();
    }

    function blockLeftPx(title: string): number {
        const block = component
            .renderItems()
            .find(
                (entry) =>
                    entry.kind === 'block' &&
                    entry.block.program.title === title
            );
        if (!block) {
            throw new Error(`no render item for ${title}`);
        }
        return block.leftPx;
    }

    // 5-GUIDE-DIRECT-PLACE-1RE-IMAGE-F7: a frame later, the first image of a
    // channel opened could be its far left, where nothing is rendered.
    it('shows the programme on air before any frame runs', () => {
        // As the browser does: no further than the track rendered so far.
        jest.spyOn(HTMLElement.prototype, 'scrollTo').mockImplementation(
            function (this: HTMLElement, options?: ScrollToOptions | number) {
                const track = this.querySelector(
                    'app-epg-timeline-track'
                ) as HTMLElement;
                this.scrollLeft = Math.min(
                    (options as ScrollToOptions).left ?? 0,
                    parseFloat(track.style.width) - ribbonWidth
                );
            }
        );
        // A few hours of programmes, then five days: a far longer track.
        for (const [from, to] of [
            [90, 102],
            [0, 240],
        ]) {
            fixture.componentRef.setInput(
                'programs',
                mockSchedule().slice(from, to)
            );
            fixture.detectChanges();

            const left = ribbon().scrollLeft;
            expect(blockLeftPx('Slot 96')).toBeGreaterThan(left);
            expect(blockLeftPx('Slot 96')).toBeLessThan(left + ribbonWidth);
            ribbon().scrollLeft = 0;
        }
    });

    it('renders the programmes around now, not the whole schedule', () => {
        render(mockSchedule());

        const titles = renderedTitles();
        expect(component.renderItems()).toHaveLength(240);
        expect(titles.length).toBeGreaterThan(0);
        // Twice the ribbon width (800px) of 52.5px blocks, plus the edges.
        expect(titles.length).toBeLessThanOrEqual(34);
        expect(titles).toContain('Slot 96');
        expect(titles).not.toContain('Slot 0');
        expect(titles).not.toContain('Slot 239');
        // The track keeps the width of the whole schedule.
        const track = fixture.nativeElement.querySelector(
            'app-epg-timeline-track'
        ) as HTMLElement;
        expect(track.style.width).toBe(`${component.trackWidthPx()}px`);
    });

    it('keeps the on-now block, including its live state', () => {
        render(mockSchedule());

        const nowTitle = fixture.nativeElement.querySelector(
            '.epg-timeline__block.is-now .epg-timeline__block-title'
        ) as HTMLElement;
        expect(nowTitle.textContent?.trim()).toBe('Slot 96');
    });

    it('renders the blocks of a range the user scrolls to, and follows its day', () => {
        render(mockSchedule());
        const today = component.viewDayKey();

        scrollRibbonTo(blockLeftPx('Slot 230') - ribbonWidth / 2);

        expect(component.viewDayKey() > today).toBe(true);
        const titles = renderedTitles();
        expect(titles).toContain('Slot 230');
        expect(titles).toContain('Slot 239');
        expect(titles).not.toContain('Slot 96');
    });

    // 5-GUIDE-DEFILE-SANS-REVERIFIER-F7: heard in the template, each step of
    // the scroll, or of the wheel, checked every component above the ribbon.
    it('checks nothing while the ribbon scrolls inside its window', async () => {
        // The ribbon looks at the time each half-minute (`onWallClock`), and
        // that checks it too: the clock stands on one, the next 30 s away.
        const halfMinute = Date.now() - (Date.now() % 30_000);
        jest.spyOn(Date, 'now').mockReturnValue(halfMinute);
        render(mockSchedule());
        await fixture.whenStable();
        let checks = 0;
        afterEveryRender(() => checks++, {
            injector: TestBed.inject(Injector),
        });
        const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
        // The counter asks for a first check itself.
        await settle();
        checks = 0;

        ribbon().scrollLeft += 1;
        ribbon().dispatchEvent(new WheelEvent('wheel', { deltaY: 100 }));
        ribbon().dispatchEvent(new Event('scroll'));
        frames.splice(0).forEach((callback) => callback(0));
        await settle();
        expect(checks).toBe(0);

        ribbon().scrollLeft += ribbonWidth;
        ribbon().dispatchEvent(new Event('scroll'));
        frames.splice(0).forEach((callback) => callback(0));
        await settle();
        expect(checks).toBeGreaterThan(0);
    });

    /** Render items overlapping the ribbon's px range at the current scale. */
    function itemsIn(leftPx: number, widthPx: number): string[] {
        return component
            .renderItems()
            .filter(
                (entry) =>
                    entry.leftPx + entry.widthPx >= leftPx &&
                    entry.leftPx <= leftPx + widthPx
            )
            .map((entry) => entry.key);
    }

    // The anchored scroll lands on a later frame; the window must already
    // cover what the ribbon will show at the new scale.
    it('windows the anchored range in the same pass as a wheel zoom', () => {
        render(mockSchedule());
        const prevScale = component.scale();
        const left = ribbon().scrollLeft;
        // Zoom in to the maximum around the right edge of the ribbon.
        const anchorPx = ribbonWidth - 20;
        ribbon().dispatchEvent(
            new WheelEvent('wheel', {
                ctrlKey: true,
                clientX: anchorPx,
                deltaY: -1000,
            })
        );
        fixture.detectChanges();

        const nextScale = component.scale();
        expect(nextScale).toBeGreaterThan(prevScale);
        const anchoredLeft =
            ((left + anchorPx) / prevScale) * nextScale - anchorPx;
        const windowed = component.ribbonWindow.items().map((e) => e.key);
        expect(windowed).toEqual(
            expect.arrayContaining(itemsIn(anchoredLeft, ribbonWidth))
        );
    });

    // At the ribbon's start the anchored position is negative; the browser
    // keeps scrollLeft at 0 and fires no scroll event to re-window.
    it('windows the attainable range for a zoom-out at the ribbon start', () => {
        render(midnightSchedule());
        // From the deepest zoom, so the unclamped centre would be far off.
        component['zoom'].zoomTo(6);
        flushFrames();
        scrollRibbonTo(0);
        ribbon().dispatchEvent(
            new WheelEvent('wheel', {
                ctrlKey: true,
                clientX: ribbonWidth - 20,
                // 6 → about 1.4: above the grouping zoom, so blocks stay
                // separate and a missing one shows.
                deltaY: 727,
            })
        );
        fixture.detectChanges();
        expect(component.scale()).toBeGreaterThan(1.3);
        const visible = itemsIn(0, ribbonWidth);
        expect(visible.length).toBeGreaterThan(0);

        const windowed = component.ribbonWindow.items().map((e) => e.key);
        expect(windowed).toEqual(expect.arrayContaining(visible));
    });

    it('re-windows on the scroll position the browser applied', () => {
        render(mockSchedule());
        const end = blockLeftPx('Slot 239');
        component['zoom'].zoomTo(component.scale() * 2);
        // The browser clamps the anchored position to the end of the track.
        const scroller = ribbon();
        let applied = scroller.scrollLeft;
        Object.defineProperty(scroller, 'scrollLeft', {
            configurable: true,
            get: () => applied,
            set: () => (applied = end * 2),
        });
        flushFrames();

        expect(renderedTitles()).toContain('Slot 239');
    });

    // A time offset can carry the first programme across midnight: the axis
    // origin and every track position move under an unchanged scrollLeft,
    // and no scroll event follows.
    it('re-measures the ribbon when the axis origin moves', () => {
        render(midnightSchedule());
        const startBefore = component.axis().startMs;
        const left = ribbon().scrollLeft;

        fixture.componentRef.setInput('offsetMinutes', -720);
        fixture.detectChanges();

        expect(component.axis().startMs).not.toBe(startBefore);
        expect(ribbon().scrollLeft).toBe(left);
        const visible = itemsIn(left, ribbonWidth);
        expect(visible.length).toBeGreaterThan(0);
        expect(component.ribbonWindow.items().map((e) => e.key)).toEqual(
            expect.arrayContaining(visible)
        );
    });

    it('windows an expanded group before the ribbon scrolls to it', () => {
        render(mockSchedule());
        const first = component
            .blocks()
            .find((block) => block.program.title === 'Slot 200');
        const last = component
            .blocks()
            .find((block) => block.program.title === 'Slot 203');
        if (!first || !last) throw new Error('missing slots');
        jest.spyOn(HTMLElement.prototype, 'scrollTo').mockImplementation(
            () => undefined
        );

        component.onGroupExpand({
            startMs: first.startMs,
            stopMs: last.stopMs,
        } as Parameters<EpgTimelineComponent['onGroupExpand']>[0]);
        fixture.detectChanges();

        expect(renderedTitles()).toEqual(
            expect.arrayContaining(['Slot 200', 'Slot 203'])
        );
        expect(renderedTitles()).not.toContain('Slot 96');
    });

    it('does not re-render for a scroll within a quarter viewport', () => {
        render(mockSchedule());
        const before = component.ribbonWindow.items();

        scrollRibbonTo(ribbon().scrollLeft + ribbonWidth / 8);

        expect(component.ribbonWindow.items()).toBe(before);
    });

    it('keeps the selected programme highlighted after scrolling away and back', () => {
        render(mockSchedule());
        const selectedTitle = 'Slot 97';
        const selected = Array.from(
            fixture.nativeElement.querySelectorAll(
                '.epg-timeline__block'
            ) as NodeListOf<HTMLElement>
        ).find(
            (block) =>
                block
                    .querySelector('.epg-timeline__block-title')
                    ?.textContent?.trim() === selectedTitle
        ) as HTMLElement;
        selected.click();
        fixture.detectChanges();
        const start = ribbon().scrollLeft;

        scrollRibbonTo(blockLeftPx('Slot 230'));
        expect(renderedTitles()).not.toContain(selectedTitle);
        scrollRibbonTo(start);

        const highlighted = fixture.nativeElement.querySelector(
            '.epg-timeline__block.is-selected .epg-timeline__block-title'
        ) as HTMLElement;
        expect(highlighted.textContent?.trim()).toBe(selectedTitle);
    });

    it('marks a far-away catch-up programme as playing once it is in view', () => {
        const schedule = mockSchedule();
        render(schedule);
        fixture.componentRef.setInput('activeProgram', schedule[2]);
        fixture.detectChanges();
        expect(renderedTitles()).not.toContain('Slot 2');

        scrollRibbonTo(blockLeftPx('Slot 2'));

        const playing = fixture.nativeElement.querySelector(
            '.epg-timeline__block.is-playing .epg-timeline__block-title'
        ) as HTMLElement;
        expect(playing.textContent?.trim()).toBe('Slot 2');
    });

    it('widens the window when the ribbon grows', () => {
        render(mockSchedule());
        const before = renderedTitles().length;

        ribbonWidth = 2400;
        component.ribbonWindow.measureWidth();
        fixture.detectChanges();

        expect(renderedTitles().length).toBeGreaterThan(before);
        expect(renderedTitles()).toContain('Slot 96');
    });

    it('keeps the window on now when a resize reports a ribbon at its left edge', () => {
        // Back with its page, the ribbon has lost its scroll, and its size is
        // reported before it is centred again: the window must not move to
        // the start of the schedule.
        fixture.componentRef.setInput('programs', mockSchedule());
        fixture.detectChanges();
        ribbon().scrollLeft = 0;

        ribbonWidth = 1200;
        component.ribbonWindow.measureWidth();
        fixture.detectChanges();

        expect(renderedTitles()).toContain('Slot 96');
        expect(renderedTitles()).not.toContain('Slot 0');
    });

    it('keeps the window where the ribbon is when a small scroll commits another day', () => {
        // A scroll under the re-window step can still cross midnight; the
        // committed day must not re-centre the window on its noon.
        render(mockSchedule());
        const tomorrow = new Date(Date.now() + 24 * 60 * TIMELINE_MINUTE_MS);
        const pad = (n: number) => String(n).padStart(2, '0');
        component.viewDayKey.set(
            `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}`
        );
        fixture.detectChanges();

        expect(renderedTitles()).toContain('Slot 96');
    });

    it('does not follow the now tick away from an unscrolled ribbon', () => {
        render(mockSchedule());

        component.nowMs.set(Date.now() + 12 * 60 * TIMELINE_MINUTE_MS);
        fixture.detectChanges();

        expect(renderedTitles()).toContain('Slot 96');
    });

    it('stays on today when the programme on air ends tomorrow', () => {
        jest.useFakeTimers({
            now: new Date(2026, 5, 28, 23, 48),
            doNotFake: [
                'setTimeout',
                'clearTimeout',
                'setInterval',
                'clearInterval',
                'requestAnimationFrame',
                'cancelAnimationFrame',
                'queueMicrotask',
                'performance',
            ],
        });
        try {
            fixture = TestBed.createComponent(EpgTimelineComponent);
            component = fixture.componentInstance;
            render([
                { ...programAt(-15, 'Late news'), stop: at(0, 33) },
                { ...programAt(45, 'Night film'), stop: at(23, 0) },
            ]);
            // The focus scroll, as the browser reports it.
            scrollRibbonTo(ribbon().scrollLeft);

            expect(component.viewDayKey()).toBe('2026-06-28');
            expect(renderedTitles()).toContain('Late news');
        } finally {
            jest.useRealTimers();
        }

        function at(hour: number, minute: number): string {
            return new Date(2026, 5, 29, hour, minute).toISOString();
        }
    });

    // DEFAUT-GUIDE-RESTE-SUR-LA-VEILLE-F8: left open past midnight, the ribbon
    // still said « today » over the day before, and folded then unfolded, it
    // came back on the noon of that day.
    it('goes on to the new day at midnight when left on now, and stays where it was moved', () => {
        jest.useFakeTimers({
            doNotFake: [
                'requestAnimationFrame',
                'cancelAnimationFrame',
                'queueMicrotask',
                'performance',
            ],
        });
        ribbonWidth = 400;
        const at = (hour: number, minute = 0) =>
            new Date(2026, 5, 28, hour, minute).toISOString();
        const programme = (title: string, start: string, stop: string) => ({
            ...programAt(0, title),
            start,
            stop,
        });
        /** From 20:00 to midnight: the day shown, and now's place from the centre. */
        const untilMidnight = (left?: number) => {
            jest.setSystemTime(new Date(2026, 5, 28, 20, 0));
            fixture.destroy();
            fixture = TestBed.createComponent(EpgTimelineComponent);
            component = fixture.componentInstance;
            render([
                programme('Film', at(19), at(21)),
                programme('Show', at(21), at(23, 50)),
                // On air at midnight, its middle the day before: now is centred.
                programme('Late', at(23, 50), at(24, 6)),
                programme('Night', at(24, 6), at(47)),
            ]);
            // As the browser reports the focus scroll, or the user's.
            scrollRibbonTo(left ?? ribbon().scrollLeft);
            jest.advanceTimersByTime(4 * 60 * TIMELINE_MINUTE_MS);
            fixture.detectChanges();
            flushFrames();
            const centre = ribbon().scrollLeft + ribbonWidth / 2;
            // The browser rounds a scroll: here, just before midnight.
            scrollRibbonTo(ribbon().scrollLeft - 0.5);
            return [
                component.viewDayKey(),
                component.isViewToday(),
                Math.round(component.playheadLeftPx() - centre),
            ];
        };
        try {
            // Left on now, whose programme went off screen by itself.
            expect(untilMidnight()).toEqual(['2026-06-29', true, 0]);
            // Moved ahead of now, which came there by itself.
            expect(untilMidnight(2300)).toEqual(['2026-06-29', true, 0]);
            // Moved to the start of the day.
            expect(untilMidnight(0)).toEqual(['2026-06-28', false, 2320]);
        } finally {
            fixture.destroy();
            jest.useRealTimers();
        }
    });

    // 5-CHAINE-OUVERTE-PROGRAMME-DU-PC-F5: this PC's guide, then the provider's.
    it('stays on the hour it shows when another guide comes for the same channel', () => {
        fixture.componentRef.setInput('archiveContextKey', 'one');
        // One in the morning tomorrow: neither the window around now nor the
        // one around the noon of that day reaches it, whatever the time.
        const night = new Date();
        night.setHours(25, 0, 0, 0);
        const slot =
            96 +
            Math.round(
                (night.getTime() - Date.now()) / TIMELINE_MINUTE_MS / SLOT_MIN
            );
        const watched = `Slot ${slot}`;
        const onThisPc = mockSchedule().slice(90, slot + 14);
        render(onThisPc);
        // As the browser does: no further than the track drawn.
        const scroller = ribbon();
        const track = fixture.nativeElement.querySelector(
            'app-epg-timeline-track'
        ) as HTMLElement;
        let applied = scroller.scrollLeft;
        Object.defineProperty(scroller, 'scrollLeft', {
            configurable: true,
            get: () =>
                Math.min(applied, parseFloat(track.style.width) - ribbonWidth),
            set: (left: number) => (applied = left),
        });
        scrollRibbonTo(blockLeftPx(watched) - 100);
        const day = component.viewDayKey();

        // Two days earlier on a longer track, then the shorter one again.
        for (const programs of [mockSchedule(), onThisPc]) {
            const start = component.axis().startMs;
            fixture.componentRef.setInput('programs', programs);
            fixture.detectChanges();

            expect(ribbon()).toBe(scroller);
            expect(component.axis().startMs).not.toBe(start);
            expect(blockLeftPx(watched) - scroller.scrollLeft).toBeCloseTo(
                100,
                0
            );
            expect(renderedTitles()).toContain(watched);
            expect(component.viewDayKey()).toBe(day);
        }
    });

    it('starts over around now when another channel loads', () => {
        render(mockSchedule());
        scrollRibbonTo(blockLeftPx('Slot 230'));
        expect(renderedTitles()).not.toContain('Slot 96');
        // Its width has not changed with the channel: asked for again, the page
        // is laid out once more (5-DIRECT-PROGRAMME-AUTRE-CHAINE-DEUX-IMAGES-F8).
        const asked: HTMLElement[] = [];
        jest.spyOn(
            HTMLElement.prototype,
            'clientWidth',
            'get'
        ).mockImplementation(function (this: HTMLElement) {
            asked.push(this);
            return ribbonWidth;
        });

        render(
            mockSchedule().map((program) => ({ ...program, channel: 'other' }))
        );

        expect(renderedTitles()).toContain('Slot 96');
        expect(asked).not.toContain(fixture.nativeElement);
    });
});
