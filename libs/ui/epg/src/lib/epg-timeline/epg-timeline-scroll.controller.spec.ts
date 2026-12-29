import { EpgProgram } from '@iptvnator/shared/interfaces';
import {
    programsFocusKey,
    TimelineScrollController,
} from './epg-timeline-scroll.controller';
import {
    buildTimelineAxis,
    buildTimelineBlocks,
    hasProgramsForDateKey,
    TIMELINE_MINUTE_MS,
    TimelineBlock,
} from './epg-timeline.utils';
import { getTodayEpgDateKey } from '../epg-date';

function programAt(
    startOffsetMin: number,
    durationMin: number,
    title = 'P'
): EpgProgram {
    const start = new Date(Date.now() + startOffsetMin * 60_000);
    const stop = new Date(start.getTime() + durationMin * 60_000);
    return {
        start: start.toISOString(),
        stop: stop.toISOString(),
        channel: 'ch',
        title,
        desc: null,
        category: null,
    };
}

describe('TimelineScrollController', () => {
    describe('programsFocusKey (channel-change auto-focus identity)', () => {
        const programFor = (channel: string): EpgProgram => ({
            ...programAt(0, 60),
            channel,
        });

        it('is empty for an empty programme set so no focus is attempted', () => {
            expect(programsFocusKey([])).toBe('');
        });

        it('is stable for the same programme set (no re-jump on re-render)', () => {
            const programs = [programFor('a'), programFor('a')];
            expect(programsFocusKey(programs)).toBe(
                programsFocusKey([...programs])
            );
        });

        it('differs when the channel changes (re-focus on channel switch)', () => {
            expect(programsFocusKey([programFor('alpha')])).not.toBe(
                programsFocusKey([programFor('beta')])
            );
        });
    });

    describe('focusCurrentProgram (target selection)', () => {
        const axisStartMs = Date.UTC(2026, 0, 1);
        const nowMs = axisStartMs + 3 * TIMELINE_MINUTE_MS;
        const currentBlock: TimelineBlock = {
            program: programAt(0, 2),
            key: 'current',
            startMs: axisStartMs + TIMELINE_MINUTE_MS,
            stopMs: axisStartMs + 3 * TIMELINE_MINUTE_MS,
            when: 'now',
            offsetMin: 1,
            durationMin: 2,
        };

        function controllerWith(
            blocks: readonly TimelineBlock[]
        ): TimelineScrollController {
            return new TimelineScrollController({
                ribbon: () => undefined,
                scale: () => 1,
                axis: () => ({
                    startMs: axisStartMs,
                    endMs: axisStartMs + 24 * 60 * TIMELINE_MINUTE_MS,
                }),
                blocks: () => blocks,
                nowMs: () => nowMs,
                viewDayKey: () => '2026-01-01',
                commitDay: () => undefined,
                hasProgramsForDay: () => true,
                afterRender: (run) => run(),
            });
        }

        it('centres the midpoint of the current programme', () => {
            const controller = controllerWith([currentBlock]);
            const scrollSpy = jest
                .spyOn(controller, 'scrollToOffset')
                .mockImplementation(() => undefined);

            controller.focusCurrentProgram(false);

            expect(scrollSpy).toHaveBeenCalledWith(2, 0.5, false);
        });

        it('centres now when no programme is currently airing', () => {
            const controller = controllerWith([
                { ...currentBlock, when: 'future' },
            ]);
            const scrollSpy = jest
                .spyOn(controller, 'scrollToOffset')
                .mockImplementation(() => undefined);

            controller.focusCurrentProgram(false);

            expect(scrollSpy).toHaveBeenCalledWith(3, 0.5, false);
        });
    });

    describe('focusCurrentProgram near midnight', () => {
        /** Scrolls to now at `now`, the given programme on air. */
        function centredAt(now: Date, start: Date, stop: Date): number {
            const axisStart = new Date(2026, 5, 27);
            const controller = new TimelineScrollController({
                ribbon: () => undefined,
                scale: () => 1,
                axis: () => ({
                    startMs: axisStart.getTime(),
                    endMs: new Date(2026, 5, 30).getTime(),
                }),
                blocks: () => [
                    {
                        program: programAt(0, 60),
                        key: 'current',
                        startMs: start.getTime(),
                        stopMs: stop.getTime(),
                        when: 'now',
                        offsetMin: 0,
                        durationMin: 60,
                    },
                ],
                nowMs: () => now.getTime(),
                viewDayKey: () => '2026-06-28',
                commitDay: () => undefined,
                hasProgramsForDay: () => true,
                afterRender: (run) => run(),
            });
            const scrollSpy = jest
                .spyOn(controller, 'scrollToOffset')
                .mockImplementation(() => undefined);
            controller.focusCurrentProgram(false);
            return (
                axisStart.getTime() +
                scrollSpy.mock.calls[0][0] * TIMELINE_MINUTE_MS
            );
        }

        it('centres now when the middle of the programme is tomorrow', () => {
            const now = new Date(2026, 5, 28, 23, 48);
            expect(
                centredAt(
                    now,
                    new Date(2026, 5, 28, 23, 33),
                    new Date(2026, 5, 29, 0, 33)
                )
            ).toBe(now.getTime());
        });

        it('centres now when the middle of the programme is yesterday', () => {
            const now = new Date(2026, 5, 28, 0, 10);
            expect(
                centredAt(
                    now,
                    new Date(2026, 5, 27, 22, 0),
                    new Date(2026, 5, 28, 0, 30)
                )
            ).toBe(now.getTime());
        });

        it('keeps the middle of a programme past midnight that lies today', () => {
            expect(
                centredAt(
                    new Date(2026, 5, 28, 0, 10),
                    new Date(2026, 5, 27, 23, 10),
                    new Date(2026, 5, 28, 2, 14)
                )
            ).toBe(new Date(2026, 5, 28, 0, 42).getTime());
        });
    });

    describe('maybeAutoFocus (channel-select centring)', () => {
        let programs: EpgProgram[];
        let controller: TimelineScrollController;
        let scrollSpy: jest.SpyInstance;
        let commitDaySpy: jest.Mock;
        let dateNowSpy: jest.SpyInstance;
        let channelKey: string | null;
        let viewDay: string;

        beforeEach(() => {
            channelKey = null;
            viewDay = 'today';
            programs = [];
            const nowMs = Date.now();
            dateNowSpy = jest.spyOn(Date, 'now').mockReturnValue(nowMs);
            commitDaySpy = jest.fn();
            controller = new TimelineScrollController({
                ribbon: () => undefined,
                scale: () => 1,
                axis: () => buildTimelineAxis(programs, nowMs),
                blocks: () =>
                    buildTimelineBlocks(
                        programs,
                        buildTimelineAxis(programs, nowMs),
                        nowMs
                    ),
                nowMs: () => nowMs,
                viewDayKey: () => viewDay,
                commitDay: commitDaySpy,
                channelKey: () => channelKey,
                hasProgramsForDay: (dayKey) =>
                    hasProgramsForDateKey(programs, dayKey),
                afterRender: (run) => run(),
            });
            scrollSpy = jest
                .spyOn(controller, 'scrollToOffset')
                .mockImplementation(() => undefined);
        });

        afterEach(() => dateNowSpy.mockRestore());

        function focus(
            scroller: HTMLElement | undefined,
            next: EpgProgram[] = programs
        ): void {
            programs = next; // keep axis/blocks accessors in sync with the arg
            controller.maybeAutoFocus(scroller, next);
        }

        it('centres the current programme instantly (no scroll animation)', () => {
            focus({} as HTMLElement, [programAt(0, 120, 'Now')]);

            expect(scrollSpy).toHaveBeenCalledTimes(1);
            const [, frac, smooth] = scrollSpy.mock.calls[0];
            expect(frac).toBe(0.5); // centred in the viewport
            expect(smooth).toBe(false); // instant, no animation
        });

        it('does not re-focus while the same channel stays loaded', () => {
            const p = [programAt(0, 120, 'Now')];
            const scroller = {} as HTMLElement;
            focus(scroller, p);
            focus(scroller, p); // host re-emits same data / now-tick
            expect(scrollSpy).toHaveBeenCalledTimes(1);
        });

        it('restores position when the same channel ribbon remounts (collapse then expand)', () => {
            // Collapse → expand recreates the ribbon as a *new* element at
            // scrollLeft 0, so re-centre the viewed programme — but WITHOUT
            // committing a day, so a user parked on another day is not snapped.
            const p = [programAt(0, 120, 'Now')];
            focus({} as HTMLElement, p); // initial mount → focus #1
            focus(undefined, p); // collapse: ribbon unmounts
            focus({} as HTMLElement, p); // expand: new element → restore
            expect(scrollSpy).toHaveBeenCalledTimes(2);
            expect(commitDaySpy).toHaveBeenCalledTimes(1); // only the initial focus
        });

        it('re-focuses when the channel changes', () => {
            const scroller = {} as HTMLElement;
            focus(scroller, [{ ...programAt(0, 120, 'A'), channel: 'a' }]);
            focus(scroller, [{ ...programAt(0, 120, 'B'), channel: 'b' }]);
            expect(scrollSpy).toHaveBeenCalledTimes(2);
        });

        // 5-CHAINE-OUVERTE-PROGRAMME-DU-PC-F5: the guide of this PC first, then
        // the provider's, in the same ribbon.
        describe('another guide for the same channel', () => {
            const onThisPc = () => [programAt(0, 120, 'Now')];
            const atProvider = () => [
                programAt(-2 * 1440, 60),
                programAt(0, 120, 'Now'),
            ];
            const startOf = (p: EpgProgram[]) =>
                buildTimelineAxis(p, Date.now()).startMs / TIMELINE_MINUTE_MS;

            it('keeps the hour in view, wherever its track starts', () => {
                const scrollTo = jest.fn();
                const scroller = {
                    scrollLeft: 500,
                    scrollTo,
                } as unknown as HTMLElement;
                channelKey = 'one';
                focus(scroller, onThisPc());
                viewDay = 'tomorrow';

                focus(scroller, atProvider());
                expect(scrollTo).toHaveBeenCalledTimes(1);
                expect(scrollTo).toHaveBeenCalledWith({
                    left: 500 + startOf(onThisPc()) - startOf(atProvider()),
                    behavior: 'auto',
                });
                // The same start: nothing to follow.
                focus(scroller, [...atProvider(), programAt(120, 60)]);
                expect(scrollTo).toHaveBeenCalledTimes(1);
                expect(scrollSpy).toHaveBeenCalledTimes(1);
                expect(commitDaySpy).toHaveBeenCalledTimes(1);

                channelKey = 'two';
                focus(scroller, onThisPc());
                expect(scrollSpy).toHaveBeenCalledTimes(2);
                expect(commitDaySpy).toHaveBeenCalledTimes(2);
            });

            it('keeps the day chosen when its guide is read again', () => {
                channelKey = 'one';
                focus({} as HTMLElement, atProvider());
                viewDay = '2099-01-02';
                focus({} as HTMLElement, onThisPc());
                expect(scrollSpy).toHaveBeenCalledTimes(2);
                expect(commitDaySpy).toHaveBeenCalledTimes(1);

                // Left on the day it opened on: today again, now again.
                viewDay = getTodayEpgDateKey();
                focus({} as HTMLElement, atProvider());
                expect(commitDaySpy).toHaveBeenCalledTimes(2);
            });

            it('knows a copy of the channel by its own name, its programmes the same', () => {
                channelKey = 'HD';
                focus({} as HTMLElement, onThisPc());
                channelKey = '4K';
                const scroller = {
                    scrollLeft: 0,
                    scrollTo: jest.fn(),
                } as unknown as HTMLElement;
                focus(scroller, onThisPc());
                expect(scrollSpy).toHaveBeenCalledTimes(2);

                focus(scroller, atProvider());
                expect(scrollSpy).toHaveBeenCalledTimes(2);
                expect(scroller.scrollTo).toHaveBeenCalledTimes(1);
            });
        });

        it('does not focus or snap to today when today has no programmes', () => {
            // Programmes only three days out → today is empty; auto-focus must
            // leave the user's day navigation alone instead of forcing today —
            // even across a collapse/expand remount (a new scroller element).
            const p = [programAt(3 * 1440, 60)];
            focus({} as HTMLElement, p);
            focus({} as HTMLElement, p); // remount → still no focus/snap
            expect(scrollSpy).not.toHaveBeenCalled();
            expect(commitDaySpy).not.toHaveBeenCalled();
        });

        it('asks the host whether today has programmes, so the display offset counts', () => {
            // Raw dates sit three days out, but the host's predicate applies
            // the EPG display offset and says today is covered: the controller
            // must trust it rather than re-checking the raw dates itself.
            const nowMs = Date.now();
            const p = [programAt(3 * 1440, 60)];
            const commitDay = jest.fn();
            const offsetAware = new TimelineScrollController({
                ribbon: () => undefined,
                scale: () => 1,
                axis: () => buildTimelineAxis(p, nowMs),
                blocks: () =>
                    buildTimelineBlocks(p, buildTimelineAxis(p, nowMs), nowMs),
                nowMs: () => nowMs,
                viewDayKey: () => 'today',
                commitDay,
                hasProgramsForDay: () => true,
                afterRender: (run) => run(),
            });
            const scroll = jest
                .spyOn(offsetAware, 'scrollToOffset')
                .mockImplementation(() => undefined);

            offsetAware.maybeAutoFocus({} as HTMLElement, p);

            expect(commitDay).toHaveBeenCalledWith(getTodayEpgDateKey());
            expect(scroll).toHaveBeenCalledTimes(1);
        });

        it('skips focus entirely when the ribbon is not mounted', () => {
            focus(undefined, [programAt(0, 120, 'Now')]);
            expect(scrollSpy).not.toHaveBeenCalled();
        });
    });

    describe('onRibbonScroll (gap-day handling)', () => {
        let rafSpy: jest.SpyInstance;
        let nowMs: number;
        let programs: EpgProgram[];
        let scroller: { scrollLeft: number; clientWidth: number };

        beforeEach(() => {
            rafSpy = jest
                .spyOn(window, 'requestAnimationFrame')
                .mockImplementation((cb: FrameRequestCallback) => {
                    cb(0);
                    return 1;
                });
            nowMs = Date.now();
            programs = [programAt(0, 120, 'Now')];
            // Centre the viewport on "now" (today) — a real, in-axis day-key.
            const axis = buildTimelineAxis(programs, nowMs);
            scroller = {
                scrollLeft: (nowMs - axis.startMs) / TIMELINE_MINUTE_MS,
                clientWidth: 0,
            };
        });

        afterEach(() => rafSpy.mockRestore());

        function controllerWith(
            hasProgramsForDay: (dayKey: string) => boolean,
            commitDay: jest.Mock
        ): TimelineScrollController {
            return new TimelineScrollController({
                ribbon: () => scroller as unknown as HTMLElement,
                scale: () => 1,
                axis: () => buildTimelineAxis(programs, nowMs),
                blocks: () =>
                    buildTimelineBlocks(
                        programs,
                        buildTimelineAxis(programs, nowMs),
                        nowMs
                    ),
                nowMs: () => nowMs,
                viewDayKey: () => 'today',
                commitDay,
                hasProgramsForDay,
                afterRender: (run) => run(),
            });
        }

        it('commits the centred day when it has programmes', () => {
            const commitDay = jest.fn();
            controllerWith(() => true, commitDay).onRibbonScroll();
            expect(commitDay).toHaveBeenCalledTimes(1);
        });

        it('does not commit a gap day (keeps the ribbon mounted mid-scroll)', () => {
            const commitDay = jest.fn();
            controllerWith(() => false, commitDay).onRibbonScroll();
            expect(commitDay).not.toHaveBeenCalled();
        });
    });
});
