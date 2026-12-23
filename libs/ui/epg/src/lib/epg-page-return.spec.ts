import { EpgListScrollController } from './epg-list-view/epg-list-scroll.controller';
import { getTodayEpgDateKey } from './epg-date';
import { observeEpgPageReturn } from './epg-page-return';
import { TimelineScrollController } from './epg-timeline/epg-timeline-scroll.controller';
import { TIMELINE_MINUTE_MS } from './epg-timeline/epg-timeline.utils';

/**
 * 3R-DIRECT-RETOUR-BANDE-GUIDE-VIDE-F4 — the page the mini-player keeps aside
 * is taken out of the document, then put back: the same elements, their
 * scroll lost. The browser reports both moves to a `ResizeObserver`.
 */
let report: (() => void)[];

class FakeResizeObserver {
    constructor(private readonly callback: () => void) {}
    observe(): void {
        report.push(this.callback);
    }
    disconnect(): void {
        report = report.filter((callback) => callback !== this.callback);
    }
    unobserve(): void {
        this.disconnect();
    }
}

let page: HTMLElement;
let scroller: HTMLElement;

/** What the browser does: out, or back with its scroll at 0, then told. */
function movePage(where: 'aside' | 'back'): void {
    if (where === 'aside') {
        page.remove();
    } else {
        document.body.append(page);
    }
    scroller.scrollLeft = 0;
    scroller.scrollTop = 0;
    report.forEach((callback) => callback());
}

beforeEach(() => {
    report = [];
    Reflect.set(globalThis, 'ResizeObserver', FakeResizeObserver);
    page = document.createElement('section');
    scroller = document.createElement('div');
    scroller.scrollTo = ((options: ScrollToOptions) => {
        scroller.scrollLeft = options.left ?? scroller.scrollLeft;
        scroller.scrollTop = options.top ?? scroller.scrollTop;
    }) as HTMLElement['scrollTo'];
    page.append(scroller);
    document.body.append(page);
});

afterEach(() => {
    page.remove();
    Reflect.deleteProperty(globalThis, 'ResizeObserver');
    jest.useRealTimers();
    jest.restoreAllMocks();
});

describe('observeEpgPageReturn', () => {
    it('tells the leaving and the return, never a resize in the page', () => {
        const left = jest.fn();
        const returned = jest.fn();
        const stop = observeEpgPageReturn(scroller, { left, returned });

        report.forEach((callback) => callback());
        expect([left, returned].map((fn) => fn.mock.calls.length)).toEqual([
            0, 0,
        ]);

        movePage('aside');
        expect([left, returned].map((fn) => fn.mock.calls.length)).toEqual([
            1, 0,
        ]);
        movePage('back');
        report.forEach((callback) => callback());
        expect([left, returned].map((fn) => fn.mock.calls.length)).toEqual([
            1, 1,
        ]);

        stop();
        expect(report).toHaveLength(0);
    });
});

describe('the timeline back with its page', () => {
    let viewDayKey: string;
    let axisStart: Date;
    let controller: TimelineScrollController;
    const commitDay = jest.fn((dayKey: string) => {
        viewDayKey = dayKey;
    });

    const minutesSinceAxis = (date: Date): number =>
        (date.getTime() - axisStart.getTime()) / TIMELINE_MINUTE_MS;

    beforeEach(() => {
        jest.useFakeTimers({ now: new Date(2026, 11, 20, 21, 0) });
        commitDay.mockClear();
        axisStart = new Date(2026, 11, 19);
        viewDayKey = getTodayEpgDateKey();
        controller = new TimelineScrollController({
            ribbon: () => scroller,
            scale: () => 1,
            axis: () => ({
                startMs: axisStart.getTime(),
                endMs: new Date(2026, 11, 23).getTime(),
            }),
            blocks: () => [],
            nowMs: () => Date.now(),
            viewDayKey: () => viewDayKey,
            commitDay,
            hasProgramsForDay: () => true,
            afterRender: (run) => run(),
        });
        controller.observeReturn(scroller);
    });

    it('is on the programme on air at once, before the paint', () => {
        const frame = jest.spyOn(window, 'requestAnimationFrame');
        movePage('aside');
        jest.setSystemTime(new Date(2026, 11, 20, 22, 10));
        movePage('back');

        expect(scroller.scrollLeft).toBe(minutesSinceAxis(new Date()));
        expect(frame).not.toHaveBeenCalled();
        expect(viewDayKey).toBe('2026-12-20');
    });

    it('keeps another day chosen before', () => {
        viewDayKey = '2026-12-22';
        movePage('aside');
        movePage('back');

        expect(scroller.scrollLeft).toBe(
            minutesSinceAxis(new Date(2026, 11, 22, 12))
        );
        expect(commitDay).not.toHaveBeenCalled();
    });

    it('is on today when midnight passed meanwhile', () => {
        movePage('aside');
        jest.setSystemTime(new Date(2026, 11, 21, 0, 20));
        movePage('back');

        expect(viewDayKey).toBe('2026-12-21');
        expect(scroller.scrollLeft).toBe(minutesSinceAxis(new Date()));
    });

    it('never reads a day from a ribbon out of the document', () => {
        jest.spyOn(window, 'requestAnimationFrame').mockImplementation(
            (callback) => {
                callback(0);
                return 1;
            }
        );
        movePage('aside');
        controller.onRibbonScroll();

        expect(commitDay).not.toHaveBeenCalled();
    });
});

describe('the list back with its page', () => {
    let today: boolean;
    const commitToday = jest.fn(() => {
        today = true;
    });

    beforeEach(() => {
        today = true;
        commitToday.mockClear();
        const row = document.createElement('div');
        row.className = 'g-row';
        row.dataset['when'] = 'now';
        row.getBoundingClientRect = () =>
            ({
                top: 600 - scroller.scrollTop,
                bottom: 640,
                height: 40,
            }) as DOMRect;
        scroller.append(row);
        new EpgListScrollController({
            list: () => scroller,
            isViewToday: () => today,
            setNowStripVisible: () => undefined,
            hasProgramsToday: () => true,
            commitToday,
            afterRender: (run) => run(),
        }).observeReturn(scroller);
    });

    it('is on the programme on air at once', () => {
        movePage('aside');
        movePage('back');

        expect(scroller.scrollTop).toBe(592);
        expect(commitToday).not.toHaveBeenCalled();
    });

    it('keeps another day chosen before', () => {
        today = false;
        movePage('aside');
        movePage('back');

        expect(scroller.scrollTop).toBe(0);
        expect(commitToday).not.toHaveBeenCalled();
    });

    it('is on today when midnight passed meanwhile', () => {
        movePage('aside');
        today = false;
        movePage('back');

        expect(commitToday).toHaveBeenCalledTimes(1);
    });
});
