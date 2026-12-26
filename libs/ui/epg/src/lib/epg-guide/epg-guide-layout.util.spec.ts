import { EpgProgram } from '@iptvnator/shared/interfaces';
import {
    buildGuideDayAxis,
    buildGuideRowBlocks,
    buildGuideTicks,
    EPG_GUIDE_UNMEASURED_LANE_PX,
    EPG_GUIDE_SPAN_DEFAULT,
    EPG_GUIDE_SPANS,
    EPG_GUIDE_ZOOM_DEFAULT,
    EPG_GUIDE_ZOOM_MIN,
    guideBlocksCutLeft,
    guideBlocksCutRight,
    guideNowBadgeCentrePx,
    guideNowBadgeCoversTick,
    guideNowLeftPx,
    guideTrackWidthPx,
    guideWordsHeld,
    guideXForMs,
    guideZoomForSpan,
} from './epg-guide-layout.util';

const HOUR = 3_600_000;

function program(startMs: number, stopMs: number, title = 'P'): EpgProgram {
    return {
        start: new Date(startMs).toISOString(),
        stop: new Date(stopMs).toISOString(),
        channel: 'ch',
        title,
        desc: null,
        category: null,
    };
}

describe('epg-guide-layout.util', () => {
    let axis: ReturnType<typeof buildGuideDayAxis>;
    beforeEach(() => {
        axis = buildGuideDayAxis('2026-09-06');
    });

    // T11, Idée 2: at 240 px/h, « 11:12 » sat 48px right of the 11:00 line and
    // left « 11:( » peeking out (notes/ecrans-1322/guide-1057/g3.png).
    it('says when the now badge lies over an hour, so its words step aside', () => {
        const at = (minutes: number) => (minutes / 60) * EPG_GUIDE_ZOOM_DEFAULT;

        expect(guideNowBadgeCoversTick(at(12), 0)).toBe(true);
        expect(guideNowBadgeCoversTick(at(0), 0)).toBe(true);
        expect(guideNowBadgeCoversTick(at(16), 0)).toBe(true);
        expect(guideNowBadgeCoversTick(at(17), 0)).toBe(false);
        expect(guideNowBadgeCoversTick(at(-4), 0)).toBe(false);
        expect(guideNowBadgeCoversTick(at(27), at(30))).toBe(true);
        expect(guideNowBadgeCoversTick(at(26), at(30))).toBe(false);
    });

    // C65 A (5): just after midnight the view cannot scroll before 00:00, and
    // the badge centred on the line lost its left half under the channel
    // column (notes/rapports/2026-11-19-0042.md:100).
    it('keeps the now badge whole inside the visible lane while the line is in it', () => {
        // 00:03 at 218.4 px/h: the line 10.92px in, the badge's edge at 0.
        expect(guideNowBadgeCentrePx(10.92, 0, 1092)).toBe(24);
        expect(guideNowBadgeCentrePx(0, 0, 1092)).toBe(24);
        // Anywhere else it stays centred on the line.
        expect(guideNowBadgeCentrePx(24, 0, 1092)).toBe(24);
        expect(guideNowBadgeCentrePx(600, 400, 1092)).toBe(600);
        // 23:58, the lane scrolled to the day's end: whole on the right too.
        expect(guideNowBadgeCentrePx(5234, 4149.6, 1092)).toBeCloseTo(
            4149.6 + 1092 - 24,
            5
        );
        // A line out of the lane takes its badge with it, as before.
        expect(guideNowBadgeCentrePx(390, 400, 1092)).toBe(390);
        expect(guideNowBadgeCentrePx(1500, 400, 1092)).toBe(1500);
        // An unmeasured (or too narrow) lane changes nothing.
        expect(guideNowBadgeCentrePx(10.92, 0, 0)).toBe(10.92);
        expect(guideNowBadgeCentrePx(10.92, 0, 40)).toBe(10.92);
    });

    it('builds a local-midnight day axis of exactly 24 hours', () => {
        expect(axis.dayKey).toBe('2026-09-06');
        expect(axis.endMs - axis.startMs).toBe(24 * HOUR);
        expect(new Date(axis.startMs).getHours()).toBe(0);
    });

    it('places a tick every 30 minutes, hours emphasised', () => {
        const ticks = buildGuideTicks(axis, 240);
        expect(ticks).toHaveLength(48);
        expect(ticks[0]).toEqual({ ms: axis.startMs, leftPx: 0, kind: 'hour' });
        expect(ticks[1]).toEqual({
            ms: axis.startMs + HOUR / 2,
            leftPx: 120,
            kind: 'half',
        });
        expect(guideTrackWidthPx(axis, 240)).toBe(5760);
    });

    it('maps instants to x by the hour width and hides "now" outside the day', () => {
        expect(guideXForMs(axis, axis.startMs + 2 * HOUR, 240)).toBe(480);
        expect(guideNowLeftPx(axis, axis.startMs + HOUR, 240)).toBe(240);
        expect(guideNowLeftPx(axis, axis.startMs, 240)).toBe(0);
        expect(guideNowLeftPx(axis, axis.startMs - 1, 240)).toBeNull();
        expect(guideNowLeftPx(axis, axis.endMs, 240)).toBeNull();
    });

    // A DST transition day is 23 or 25 hours, so `endMs - startMs` is not a
    // fixed 24h — track width and tick count must scale with the axis span
    // rather than assuming a fixed day length. `TZ` cannot be pinned per test
    // in a running Node process, so these assert relative invariants that
    // hold in every timezone, and actually exercise the 23h/25h cases when
    // the test machine is in a European zone (2026-10-25 falls back,
    // 2026-03-29 springs forward).
    it('derives track width and tick count from the axis span, not a fixed 24h day', () => {
        for (const dayKey of ['2026-10-25', '2026-03-29']) {
            const dstAxis = buildGuideDayAxis(dayKey);
            const spanHours = (dstAxis.endMs - dstAxis.startMs) / HOUR;
            expect(guideTrackWidthPx(dstAxis, 240)).toBe(spanHours * 240);
            expect(buildGuideTicks(dstAxis, 240)).toHaveLength(spanHours * 2);
        }
    });

    it('lays out programmes overlapping the day, including boundary crossers, with tiers', () => {
        const nowMs = axis.startMs + 16 * HOUR + 4 * 60_000;
        const blocks = buildGuideRowBlocks(
            [
                program(axis.startMs - HOUR, axis.startMs + HOUR, 'Crosser'),
                program(
                    axis.startMs + 16 * HOUR,
                    axis.startMs + 16.75 * HOUR,
                    'Now'
                ),
                program(
                    axis.startMs + 17 * HOUR,
                    axis.startMs + 17 * HOUR + 5 * 60_000,
                    'Micro'
                ),
                program(axis.endMs + HOUR, axis.endMs + 2 * HOUR, 'Tomorrow'),
            ],
            {
                axis,
                hourWidthPx: EPG_GUIDE_ZOOM_DEFAULT,
                nowMs,
                offsetMinutes: 0,
            }
        );
        expect(blocks.map((block) => block.block.program.title)).toEqual([
            'Crosser',
            'Now',
            'Micro',
        ]);
        // The chip stands 2px after its start (`guide-tv.html:289`).
        expect(blocks[0].leftPx).toBe(-238);
        expect(blocks[1].block.when).toBe('now');
        expect(blocks[1].nowFillPercent).toBeCloseTo((4 / 45) * 100, 3);
        // 5 min at 240px/h = 20px raw, below the guide's 30px "micro" cutoff
        // now that the guide floor (14px) no longer bumps it up to 40px.
        expect(blocks[2].tier).toBe('micro');
        expect(blocks[2].widthPx).toBe(16);
    });

    it('reports "narrow" just above the micro cutoff', () => {
        // 15 min at 240px/h = 60px raw, in the [30, 70) "narrow" band.
        const blocks = buildGuideRowBlocks(
            [program(axis.startMs, axis.startMs + 15 * 60_000, 'Narrow')],
            {
                axis,
                hourWidthPx: EPG_GUIDE_ZOOM_DEFAULT,
                nowMs: axis.startMs,
                offsetMinutes: 0,
            }
        );
        expect(blocks[0].tier).toBe('narrow');
        expect(blocks[0].widthPx).toBe(56);
    });

    it('excludes programmes touching the axis only at its boundaries', () => {
        const blocks = buildGuideRowBlocks(
            [
                program(axis.startMs - HOUR, axis.startMs, 'EndsAtStart'),
                program(axis.endMs, axis.endMs + HOUR, 'StartsAtEnd'),
            ],
            {
                axis,
                hourWidthPx: EPG_GUIDE_ZOOM_DEFAULT,
                nowMs: axis.startMs,
                offsetMinutes: 0,
            }
        );
        expect(blocks).toEqual([]);
    });

    it('returns an empty layout for no programmes', () => {
        expect(
            buildGuideRowBlocks([], {
                axis,
                hourWidthPx: EPG_GUIDE_ZOOM_DEFAULT,
                nowMs: axis.startMs,
                offsetMinutes: 0,
            })
        ).toEqual([]);
    });

    it('shifts programme times by the display offset before layout', () => {
        const blocks = buildGuideRowBlocks(
            [program(axis.startMs + 10 * HOUR, axis.startMs + 11 * HOUR)],
            { axis, hourWidthPx: 240, nowMs: axis.startMs, offsetMinutes: 60 }
        );
        expect(blocks[0].leftPx).toBe(11 * 240 + 2);
    });

    // guide-tv.html:289: `left: calc(X + 2px); width: calc(W - 4px)`, so two
    // chips stand 4px apart, centred on the time they share — 3px, all on the
    // left one's end, until 23 Nov 2026.
    it('leaves the maquette’s 4px between two programmes, 2px on each side of the time they share', () => {
        const [first, second] = buildGuideRowBlocks(
            [
                program(axis.startMs + HOUR, axis.startMs + 2 * HOUR, 'First'),
                program(
                    axis.startMs + 2 * HOUR,
                    axis.startMs + 3 * HOUR,
                    'Second'
                ),
            ],
            { axis, hourWidthPx: 240, nowMs: axis.startMs, offsetMinutes: 0 }
        );
        expect(first.leftPx).toBe(242);
        expect(first.leftPx + first.widthPx).toBe(478);
        expect(second.leftPx).toBe(482);
        expect(second.widthPx).toBe(236);
    });
});

// guide-tv.html:292: « 22:40 – 23:05 › » — the programme goes on past the
// visible lane's right edge.
describe('guideBlocksCutRight', () => {
    const block = (key: string, leftPx: number, widthPx: number) => ({
        key,
        leftPx,
        widthPx,
    });
    const row = [
        block('before', 2, 96),
        block('cut', 102, 196),
        block('after', 302, 96),
    ];

    it('names the programme drawn across the visible edge, and no other', () => {
        expect(guideBlocksCutRight(row, 200)).toEqual(['cut']);
    });

    it('names none when a programme ends at the edge, or the next one starts past it', () => {
        expect(guideBlocksCutRight(row, 298)).toEqual([]);
        expect(guideBlocksCutRight(row, 300)).toEqual([]);
    });

    it('names none while the lane is not measured', () => {
        expect(guideBlocksCutRight(row, 0)).toEqual([]);
    });

    // guide-tv.html:289, « ‹ 20:00 – 20:45 »: the same on the left.
    it('at the left edge: the one begun before it, never one that starts there or is over', () => {
        expect(guideBlocksCutLeft(row, 200, 900)).toEqual(['cut']);
        expect(guideBlocksCutLeft(row, 102, 900)).toEqual([]);
        expect(guideBlocksCutLeft(row, 298, 900)).toEqual([]);
        expect(guideBlocksCutLeft(row, 200, 0)).toEqual([]);
    });

    // Its words: 12px in the lane, from the chip's start (102) or, centred,
    // from its middle (200).
    it('holds the words of that one 12px in the lane, and of no other', () => {
        const held = (start: number, density: 'comfortable' | 'compact') => [
            ...guideWordsHeld(row, start, 0, density),
        ];
        expect(held(200, 'comfortable')).toEqual([['cut', { start: 110 }]]);
        expect(held(200, 'compact')).toEqual([['cut', { start: 12 }]]);
        // Barely begun: its words start at 112, and go 8px further.
        expect(held(108, 'comfortable')).toEqual([['cut', { start: 18 }]]);
        expect(held(298, 'comfortable')).toEqual([['after', { start: 8 }]]);
        expect(held(90, 'comfortable')).toEqual([['before', { start: 100 }]]);
    });

    // 5-GUIDE-COMPACTES-TITRE-HORS-DE-VUE-F8 (seen in the app on 25 Dec 2026
    // at 13:07, 6TER): a long programme whose middle is out of the lane showed
    // no title in compact rows, which centre it.
    it('holds the words of compact rows before the lane end too, never past their chip start', () => {
        const held = (
            start: number,
            end: number,
            density: 'comfortable' | 'compact' = 'compact',
            blocks = row
        ) => [...guideWordsHeld(blocks, start, end, density)];
        // The lane ends at 140: from its middle (200), « cut » goes back to
        // 128, but no further than its first letter (102 + 9).
        expect(held(0, 140)).toEqual([
            ['before', { start: -38, end: 78 }],
            ['cut', { start: -89, end: -72 }],
        ]);
        // Across both edges: its middle (1500) past the end, then before the
        // start.
        const long = [block('long', -1000, 5000)];
        expect(held(0, 1000, 'compact', long)).toEqual([
            ['long', { start: -1488, end: -512 }],
        ]);
        expect(held(2000, 3000, 'compact', long)).toEqual([
            ['long', { start: 512, end: 1488 }],
        ]);
        // « after » (302) from the moment it shows, not before.
        expect(held(110, 302).map(([key]) => key)).toEqual(['cut']);
        expect(held(110, 310)).toEqual([
            ['cut', { start: -78, end: 98 }],
            ['after', { start: -39, end: -52 }],
        ]);
        // Comfortable rows start their words at the chip's: always in view,
        // nothing to hold at the end (« cut » crosses it).
        expect(held(0, 140, 'comfortable')).toEqual([
            ['before', { start: 10 }],
        ]);
    });
});

// C65 A (1) (Hugo, 18 Nov 2026 at 12:55): « 1 h », « 2 h 30 » and « 5 h » in
// place of the zoom slider (`notes/maquettes-validees/guide-tv.html:273`): the
// chosen span fills the visible lane, as the maquette's 20:30 → 23:00.
describe('guideZoomForSpan', () => {
    it('offers the maquette spans, 2 h 30 chosen', () => {
        expect(EPG_GUIDE_SPANS).toEqual([1, 2.5, 5]);
        expect(EPG_GUIDE_SPAN_DEFAULT).toBe(2.5);
    });

    it('fits the chosen span into the visible lane', () => {
        // The maquette's 1280px frame: a 1046px lane right of the 186px column.
        expect(guideZoomForSpan(2.5, 1046)).toBeCloseTo(418.4, 5);
        expect(guideZoomForSpan(1, 1046)).toBe(1046);
        expect(guideZoomForSpan(5, 1046)).toBeCloseTo(209.2, 5);
    });

    it('keeps the old 240px/h at 2 h 30 until the lane is measured', () => {
        expect(EPG_GUIDE_UNMEASURED_LANE_PX).toBe(600);
        expect(guideZoomForSpan(2.5, 0)).toBe(EPG_GUIDE_ZOOM_DEFAULT);
        expect(guideZoomForSpan(1, 0)).toBe(600);
        expect(guideZoomForSpan(5, -40)).toBe(120);
    });

    it('never makes an hour narrower than the slider allowed, so its words still fit', () => {
        // 400 / 5 = 80px/h would put the half-hours 40px apart, under the 42px
        // an « 11:00 » takes 8px right of its line.
        expect(guideZoomForSpan(5, 400)).toBe(EPG_GUIDE_ZOOM_MIN);
        expect(EPG_GUIDE_ZOOM_MIN).toBe(120);
    });
});
