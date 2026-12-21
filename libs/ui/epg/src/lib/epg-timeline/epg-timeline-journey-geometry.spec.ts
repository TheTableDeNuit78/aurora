import { EpgProgram } from '@iptvnator/shared/interfaces';
import {
    buildTimelineRenderItems,
    TIMELINE_BLOCK_GAP_PX,
    timelineTickStepForScale,
} from './epg-timeline-render.util';
import { nowCentreMs } from './epg-timeline-scroll.controller';
import {
    marksInRange,
    renderItemsInRange,
    timelineWindowRange,
} from './epg-timeline-window.controller';
import {
    buildTimelineDayDividers,
    buildTimelineTicks,
    TIMELINE_DEFAULT_SCALE,
    TIMELINE_MINUTE_MS,
    TimelineBlock,
    TimelineTick,
} from './epg-timeline.utils';

/**
 * The playback journey's guide (the journey-live account of the Xtream mock,
 * apps/xtream-mock-server/src/app/generators/live.generator.ts) is laid out so
 * that its ribbon renders the same ticks and blocks at any time of day, for
 * the geometry below; apps/xtream-mock-server/src/app/clock-aligned-epg.spec.ts
 * models it with these figures. If one of them changes here, the J3 counter
 * (docs/architecture/performance-journeys.md) may again depend on the hour:
 * recompute that guide's shape and its spec with the new figure.
 */
describe('the ribbon geometry the playback journey guide is laid out for', () => {
    const SCALE = TIMELINE_DEFAULT_SCALE;
    const JOURNEY_WIDTH_PX = 581;
    const day = new Date(2026, 10, 28).getTime();
    const axis = { startMs: day, endMs: day + 24 * 60 * TIMELINE_MINUTE_MS };

    it('opens at 1.75 px a minute, with a tick every two hours', () => {
        expect(SCALE).toBe(1.75);
        expect(timelineTickStepForScale(SCALE)).toBe(120);
    });

    it('renders one viewport width each side of the centre', () => {
        const centreMs = day + 600 * TIMELINE_MINUTE_MS;
        expect(
            timelineWindowRange(
                { centreMs, widthPx: JOURNEY_WIDTH_PX },
                axis,
                SCALE
            )
        ).toEqual({
            startPx: 600 * SCALE - JOURNEY_WIDTH_PX,
            endPx: 600 * SCALE + JOURNEY_WIDTH_PX,
        });
    });

    it('takes the ticks from 160 px left of that range to its right edge', () => {
        const range = { startPx: 1000, endPx: 2000 };
        const tickAtPx = (px: number): TimelineTick => ({
            ms: 0,
            offsetMin: px / SCALE,
        });
        const ticks = [839.9, 840, 2000, 2000.1].map(tickAtPx);
        expect(marksInRange(ticks, SCALE, range)).toEqual([ticks[1], ticks[2]]);
    });

    it('draws a block 4 px short of its programme, and renders it while that reaches the range', () => {
        expect(TIMELINE_BLOCK_GAP_PX).toBe(4);
        const block = (startMin: number, lengthMin: number): TimelineBlock => ({
            program: { title: 'programme' } as EpgProgram,
            key: `b${startMin}`,
            startMs: day + startMin * TIMELINE_MINUTE_MS,
            stopMs: day + (startMin + lengthMin) * TIMELINE_MINUTE_MS,
            when: 'future',
            offsetMin: startMin,
            durationMin: lengthMin,
        });
        // Half-hour and 25-minute programmes stay above the 40 px floor.
        const items = buildTimelineRenderItems(
            [block(0, 30), block(30, 25)],
            SCALE,
            { nowMs: day }
        );
        expect(items.map((item) => item.widthPx)).toEqual([
            30 * SCALE - 4,
            25 * SCALE - 4,
        ]);
        const [first] = items;
        const drawnEnd = first.leftPx + first.widthPx;
        expect(
            renderItemsInRange([first], { startPx: drawnEnd, endPx: 5000 })
        ).toEqual([first]);
        expect(
            renderItemsInRange([first], {
                startPx: drawnEnd + 0.01,
                endPx: 5000,
            })
        ).toEqual([]);
        expect(
            renderItemsInRange([first], { startPx: -5000, endPx: first.leftPx })
        ).toEqual([first]);
    });

    it('centres on the middle of the programme on air, the same day', () => {
        const nowMs = day + 8 * 60 * TIMELINE_MINUTE_MS;
        const onAir: TimelineBlock = {
            program: { title: 'on air' } as EpgProgram,
            key: 'now',
            startMs: day + (6 * 60 - 5) * TIMELINE_MINUTE_MS,
            stopMs: day + (9 * 60 + 35) * TIMELINE_MINUTE_MS,
            when: 'now',
            offsetMin: 6 * 60 - 5,
            durationMin: 220,
        };
        expect(nowCentreMs([onAir], nowMs)).toBe(
            day + (7 * 60 + 45) * TIMELINE_MINUTE_MS
        );
    });

    it('puts the ticks on the even local hours and a divider at local midnight', () => {
        const hours = (marks: readonly TimelineTick[]) =>
            marks.map((mark) => new Date(mark.ms).getHours());
        expect(hours(buildTimelineTicks(axis))).toEqual([
            2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22,
        ]);
        expect(buildTimelineDayDividers(axis).map((mark) => mark.ms)).toEqual([
            day,
        ]);
    });
});
