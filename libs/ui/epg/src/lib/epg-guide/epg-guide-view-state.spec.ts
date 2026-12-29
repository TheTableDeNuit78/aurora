import { TestBed } from '@angular/core/testing';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { getTodayEpgDateKey } from '../epg-date';
import {
    EPG_GUIDE_DENSITY_KEY,
    EPG_GUIDE_ONLY_WITH_EPG_KEY,
    EPG_GUIDE_SPAN_KEY,
    EPG_GUIDE_ZOOM_KEY,
} from './epg-guide-preferences';
import { EpgGuideChannel } from './epg-guide-source';
import { EpgGuideViewState } from './epg-guide-view-state';

const MINUTE_MS = 60_000;

function channel(id: string, name = `Channel ${id}`): EpgGuideChannel {
    return { id, number: 1, name, logoUrl: null, epgKey: id };
}

function create(): EpgGuideViewState {
    return TestBed.runInInjectionContext(() => new EpgGuideViewState());
}

describe('EpgGuideViewState', () => {
    let state: EpgGuideViewState;

    beforeEach(() => {
        localStorage.clear();
        TestBed.configureTestingModule({});
    });

    afterEach(() => {
        state?.destroy();
    });

    it('starts from the persisted preferences and writes changes back', () => {
        localStorage.setItem(EPG_GUIDE_DENSITY_KEY, 'compact');
        localStorage.setItem(EPG_GUIDE_SPAN_KEY, '1');
        localStorage.setItem(EPG_GUIDE_ONLY_WITH_EPG_KEY, '1');

        state = create();
        expect(state.density()).toBe('compact');
        expect(state.spanHours()).toBe(1);
        expect(state.onlyWithEpg()).toBe(true);
        expect(state.rowHeightPx()).toBe(44);

        state.spanHours.set(5);
        state.density.set('comfortable');
        TestBed.tick();

        expect(localStorage.getItem(EPG_GUIDE_SPAN_KEY)).toBe('5');
        expect(localStorage.getItem(EPG_GUIDE_DENSITY_KEY)).toBe('comfortable');
    });

    // C65 A (1): the span sets the zoom, and IPTVnator's stored slider zoom is
    // kept — written back as read, never replaced by the zoom the span makes.
    it("keeps the slider's stored zoom while the span sets the zoom", () => {
        localStorage.setItem(EPG_GUIDE_ZOOM_KEY, '300');

        state = create();
        TestBed.tick();
        expect(state.zoom()).toBe(240);
        expect(localStorage.getItem(EPG_GUIDE_ZOOM_KEY)).toBe('300');

        state.laneWidthPx.set(1046);
        state.spanHours.set(1);
        TestBed.tick();
        expect(state.zoom()).toBe(1046);
        expect(localStorage.getItem(EPG_GUIDE_SPAN_KEY)).toBe('1');
        expect(localStorage.getItem(EPG_GUIDE_ZOOM_KEY)).toBe('300');
    });

    // C65 A (1): the chosen span fills the measured lane; before the viewport
    // has measured itself, 2 h 30 reads the old default 240px/h.
    it('derives the zoom from the chosen span and the measured lane', () => {
        state = create();
        expect(state.spanHours()).toBe(2.5);
        expect(state.laneWidthPx()).toBe(0);
        expect(state.zoom()).toBe(240);

        state.laneWidthPx.set(1046);
        expect(state.zoom()).toBeCloseTo(418.4, 5);
        state.spanHours.set(1);
        expect(state.zoom()).toBe(1046);
        state.spanHours.set(5);
        expect(state.zoom()).toBeCloseTo(209.2, 5);
        // The ruler, the track and the rows follow it.
        expect(state.trackWidthPx()).toBeCloseTo(24 * 209.2, 5);
        expect(state.ticks()[1].leftPx).toBeCloseTo(209.2 / 2, 5);

        // A lane too narrow for 5 h keeps the slider's narrowest hour.
        state.laneWidthPx.set(400);
        expect(state.zoom()).toBe(120);
    });

    it('filters rows by name and by EPG coverage', () => {
        state = create();
        const rows = [channel('a', 'News HD'), channel('b', 'Sports')];
        const covered = new Set(['b']);
        const isCovered = (id: string) => covered.has(id);

        expect(state.filterRows(rows, isCovered)).toEqual(rows);

        state.filter.set('  NEWS ');
        expect(state.filterRows(rows, isCovered).map((row) => row.id)).toEqual([
            'a',
        ]);

        state.filter.set('');
        state.onlyWithEpg.set(true);
        expect(state.filterRows(rows, isCovered).map((row) => row.id)).toEqual([
            'b',
        ]);
    });

    // The lock of the cause (5-GUIDE-CHERCHER-REPLIE-TOUT-F6): each letter
    // typed read and folded the name of every channel again.
    it('reads each name once, ahead of the first letter, however many are typed', () => {
        state = create();
        let reads = 0;
        const rows = ['Arte', 'Téva', 'TF1'].map((name) =>
            Object.defineProperty(channel(name), 'name', {
                get: () => {
                    reads += 1;
                    return name;
                },
            })
        );
        const type = (letters: string) => {
            state.filter.set(letters);
            return state.filterRows(rows, () => true).map((row) => row.id);
        };
        const page = globalThis as { requestIdleCallback?: unknown };
        const before = page.requestIdleCallback;
        page.requestIdleCallback = (
            run: (deadline: { timeRemaining(): number }) => void
        ) => run({ timeRemaining: () => 50 });
        try {
            expect(type('')).toEqual(['Arte', 'Téva', 'TF1']);
            expect(reads).toBe(3);

            expect(type('t')).toEqual(['Arte', 'Téva', 'TF1']);
            expect(type('te')).toEqual(['Arte', 'Téva']);
            expect(type('tev')).toEqual(['Téva']);
            expect(reads).toBe(3);
        } finally {
            page.requestIdleCallback = before;
        }
    });

    it('steps the day and returns to today', () => {
        state = create();
        const today = state.dayKey();

        state.stepDay('next');
        expect(state.dayKey()).not.toBe(today);
        expect(state.axis().dayKey).toBe(state.dayKey());

        state.goToToday();
        expect(state.dayKey()).toBe(getTodayEpgDateKey());
    });

    // 5-GUIDE-ROUVRIR-PLEIN-F5: a guide kept built opens as a new one would.
    it('opens anew on today and every channel, and shows the same minute as it was', () => {
        jest.useFakeTimers({ now: new Date(2026, 8, 6, 12, 0, 10) });
        const perStream = TestBed.runInInjectionContext(
            () => new EpgGuideViewState(false)
        );
        try {
            state = create();
            const opened = state.nowMs();
            for (const view of [state, perStream]) {
                view.stepDay('next');
                view.filter.set('tf1');
                view.onlyWithEpg.set(true);
                jest.setSystemTime(opened + 40_000);
                view.openAnew();
                expect(view.isToday()).toBe(true);
                expect(view.filter()).toBe('');
                expect(view.nowMs()).toBe(opened);
            }
            expect([state.onlyWithEpg(), perStream.onlyWithEpg()]).toEqual([
                true,
                false,
            ]);
            jest.setSystemTime(opened + 50_000);
            state.goToToday();
            expect(state.nowMs()).toBe(opened + 50_000);
        } finally {
            perStream.destroy();
            jest.useRealTimers();
        }
    });

    // DEFAUT-GUIDE-RESTE-SUR-LA-VEILLE-F8: left open past midnight, the guide
    // kept the day before, where nothing is on air any more.
    it('says midnight once to a lane left on now, and never to one moved elsewhere', () => {
        jest.useFakeTimers();
        const midnightsSaid = (place: () => void) => {
            jest.setSystemTime(new Date(2026, 8, 6, 21, 0));
            state?.destroy();
            state = create();
            // 400 px an hour: now is at 8400, and at 9600 at midnight.
            state.laneWidthPx.set(1000);
            const said = jest.fn();
            state.atMidnight = said;
            place();
            jest.advanceTimersByTime(4 * 60 * MINUTE_MS);
            expect(state.nowMs()).toBe(new Date(2026, 8, 7, 1, 0).getTime());
            return said.mock.calls.length;
        };
        try {
            // Left on now, which has gone past its end by itself since.
            expect(midnightsSaid(() => state.putLane(8000))).toBe(1);
            // Ahead of now, which came onto it by itself.
            expect(midnightsSaid(() => state.putLane(8600))).toBe(1);
            // The afternoon.
            expect(midnightsSaid(() => state.putLane(6000))).toBe(0);
            // Tomorrow, chosen before it came.
            expect(
                midnightsSaid(() => {
                    state.putLane(8000);
                    state.stepDay('next');
                })
            ).toBe(0);
        } finally {
            state.destroy();
            jest.useRealTimers();
        }
    });

    // Idea 57: the guide opened on a programme found on « À la télé ».
    it('goes to a programme’s day and says where it starts, at the guide’s offset', () => {
        state = create();
        state.stepDay('next');
        const tomorrow = state.dayKey();
        const midnight = state.axis().startMs;
        const program: EpgProgram = {
            start: new Date(midnight - 30 * MINUTE_MS).toISOString(),
            stop: new Date(midnight + 30 * MINUTE_MS).toISOString(),
            channel: 'a',
            title: 'Koh-Lanta',
            desc: null,
            category: null,
        };
        state.goToToday();

        // Half past eleven tonight, one hour later: tomorrow, at 0:30.
        expect(state.goToProgramme(program, 60)).toBeCloseTo(120, 5);
        expect(state.dayKey()).toBe(tomorrow);
        expect(state.goToProgramme(program, 0)).toBeGreaterThan(5000);
        expect(state.dayKey()).toBe(getTodayEpgDateKey());
    });

    it('hides the now-line once it scrolls behind the channel column', () => {
        state = create();
        const nowX = state.nowLeftPx();
        expect(nowX).not.toBeNull();

        state.scrollLeft.set(Number(nowX) - 10);
        expect(state.nowLineLeftPx()).toBe(10);

        state.scrollLeft.set(Number(nowX) + 10);
        expect(state.nowLineLeftPx()).toBeNull();
    });

    // T11, Idée 2: the hour under the now badge hides its words.
    it('names the hours the now badge lies over, and none off today', () => {
        state = create();
        const startMs = state.axis().startMs;
        state.nowMs.set(startMs + (11 * 60 + 12) * MINUTE_MS);
        expect([...state.coveredTicks()]).toEqual([
            startMs + 11 * 60 * MINUTE_MS,
        ]);

        state.nowMs.set(startMs + (11 * 60 + 20) * MINUTE_MS);
        expect([...state.coveredTicks()]).toEqual([]);

        state.stepDay('next');
        expect(state.nowLeftPx()).toBeNull();
        expect(state.coveredTicks().size).toBe(0);
    });

    // C65 A (5): just after midnight the badge no longer goes under the
    // channel column; the hours it lies over follow where it is drawn.
    it('draws the now badge whole in the lane, and hides the hours under it there', () => {
        state = create();
        state.laneWidthPx.set(1092);
        state.spanHours.set(5);
        const startMs = state.axis().startMs;
        state.nowMs.set(startMs + 3 * MINUTE_MS);
        expect(state.nowLeftPx()).toBeCloseTo(10.92, 5);
        expect(state.nowBadgeLeftPx()).toBe(24);
        expect([...state.coveredTicks()]).toEqual([startMs]);

        // At 00:16 the line is past the badge's half: centred again, as before.
        state.nowMs.set(startMs + 16 * MINUTE_MS);
        expect(state.nowBadgeLeftPx()).toBe(state.nowLeftPx());

        // 23:58, the lane at the day's end: whole on the right too.
        state.nowMs.set(startMs + (23 * 60 + 58) * MINUTE_MS);
        state.scrollLeft.set(state.trackWidthPx() - 1092);
        expect(state.nowBadgeLeftPx()).toBeCloseTo(
            state.trackWidthPx() - 24,
            5
        );

        // 11:22 scrolled 2px from the column: centred, the badge would lie
        // over no hour; kept whole, it lies over 11:30, whose words hide.
        state.nowMs.set(startMs + (11 * 60 + 22) * MINUTE_MS);
        state.scrollLeft.set(Number(state.nowLeftPx()) - 2);
        expect(state.nowBadgeLeftPx()).toBeCloseTo(state.scrollLeft() + 24, 5);
        expect([...state.coveredTicks()]).toEqual([
            startMs + (11 * 60 + 30) * MINUTE_MS,
        ]);

        state.stepDay('next');
        expect(state.nowBadgeLeftPx()).toBeNull();
    });

    it('lays out a row against the current day, zoom and clock', () => {
        state = create();
        const startMs = state.axis().startMs + 10 * 60 * MINUTE_MS;
        state.nowMs.set(startMs + 5 * MINUTE_MS);
        const program: EpgProgram = {
            start: new Date(startMs).toISOString(),
            stop: new Date(startMs + 30 * MINUTE_MS).toISOString(),
            channel: 'a',
            title: 'On now',
            desc: null,
            category: null,
        };

        const blocks = state.blocksFor([program], 0);

        expect(blocks).toHaveLength(1);
        expect(blocks[0].block.when).toBe('now');
        // 10 hours into the day at the default 240px/hour zoom, 2px in.
        expect(blocks[0].leftPx).toBeCloseTo(2402, 0);
    });

    // 5-GUIDE-FLECHE-DROITE-MINUIT-F2: → went to the day's first programme,
    // and the lane slid back to midnight.
    it('enters a row on what the lane shows, the programme on air first', () => {
        state = create();
        const { startMs } = state.axis();
        const at = (hours: number) =>
            new Date(startMs + hours * 60 * MINUTE_MS).toISOString();
        const program = (from: number, to: number): EpgProgram => ({
            start: at(from),
            stop: at(to),
            channel: 'a',
            title: `${from} h`,
            desc: null,
            category: null,
        });
        state.nowMs.set(startMs + 9.4 * 60 * MINUTE_MS);
        // 400 px an hour: the lane shows 2 h 30.
        state.laneWidthPx.set(1000);
        // One an hour from midnight to 20 h, and nothing after.
        const hours = state.blocksFor(
            Array.from({ length: 20 }, (_, hour) => program(hour, hour + 1)),
            0
        );
        const entered = (fromHour: number) => {
            state.putLane(fromHour * state.zoom());
            return state.entryBlock(hours);
        };
        // On air, whole on the lane, then begun before it.
        expect(entered(8.5)).toBe(9);
        expect(entered(9.2)).toBe(9);
        // Off the lane: the first programme shown whole.
        expect(entered(14.5)).toBe(15);
        // None whole: the one across the lane.
        expect(state.entryBlock(state.blocksFor([program(13, 19)], 0))).toBe(0);
        // Past the last one: the last one.
        expect(entered(21)).toBe(19);
        expect(state.entryBlock([])).toBe(-1);
    });

    it('knows where the visible lane ends, and nothing until it is measured', () => {
        const state = create();
        state.scrollLeft.set(500);
        expect(state.visibleEndPx()).toBe(0);
        state.laneWidthPx.set(1092);
        expect(state.visibleEndPx()).toBe(1592);
    });

    // 5-GUIDE-MOLETTE-PAS-MESUREE-F4: the rows hold their words where it is.
    it('keeps where the lane last rested while it slides', () => {
        const state = create();
        const lane = () => [
            state.scrollLeft(),
            state.restLeft(),
            state.restEndPx(),
            state.sliding(),
        ];
        // Its end too, once the lane is measured.
        state.putLane(500);
        expect(lane()).toEqual([500, 500, 0, false]);
        state.laneWidthPx.set(1000);
        expect(lane()).toEqual([500, 500, 1500, false]);
        state.putLane(540, true);
        expect(lane()).toEqual([540, 500, 1500, true]);
        state.putLane(620);
        expect(lane()).toEqual([620, 620, 1620, false]);
    });

    it('stops its clock when destroyed', () => {
        jest.useFakeTimers();
        try {
            state = create();
            const first = state.nowMs();

            jest.advanceTimersByTime(60_000);
            expect(state.nowMs()).toBeGreaterThan(first);

            const last = state.nowMs();
            state.destroy();
            jest.advanceTimersByTime(120_000);
            expect(state.nowMs()).toBe(last);
        } finally {
            jest.useRealTimers();
        }
    });
});
