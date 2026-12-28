import { EpgProgram } from '@iptvnator/shared/interfaces';
import { addDays } from 'date-fns';
export {
    buildGuideTicks,
    guideNowLeftPx,
    guideTrackWidthPx,
    guideXForMs,
} from '@iptvnator/shared/epg';
import { parseEpgDateKey } from '../epg-date';
import {
    buildTimelineBlocks,
    TimelineAxis,
} from '../epg-timeline/epg-timeline.utils';
import {
    buildTimelineRenderItems,
    TimelineRenderBlock,
} from '../epg-timeline/epg-timeline-render.util';

/**
 * Pixels per hour. The narrowest hour keeps the half-hour marks 60px apart,
 * room for « 11:00 » 8px right of its line; the default is 2 h 30 in the
 * unmeasured lane below.
 */
export const EPG_GUIDE_ZOOM_MIN = 120;
/** The widest hour a saved zoom may ask for (`epg-guide-preferences.ts`). */
export const EPG_GUIDE_ZOOM_MAX = 480;
export const EPG_GUIDE_ZOOM_DEFAULT = 240;

/**
 * C65 A (1) (Hugo, 18 Nov 2026 at 12:55): the span shown, in hours, in place
 * of the zoom slider — the maquette's « 1 h · 2 h 30 · 5 h », 2 h 30 chosen
 * (`notes/maquettes-validees/guide-tv.html:273`, its ruler 20:30 → 23:00).
 */
export const EPG_GUIDE_SPANS = [1, 2.5, 5] as const;
export type EpgGuideSpan = (typeof EPG_GUIDE_SPANS)[number];
export const EPG_GUIDE_SPAN_DEFAULT: EpgGuideSpan = 2.5;
/** The lane assumed until the viewport has measured itself: 2 h 30 → 240px/h. */
export const EPG_GUIDE_UNMEASURED_LANE_PX = 600;

export function isGuideSpan(value: unknown): value is EpgGuideSpan {
    return EPG_GUIDE_SPANS.some((hours) => hours === value);
}

/** The zoom that fits the chosen span into the visible lane. */
export function guideZoomForSpan(spanHours: number, lanePx: number): number {
    const lane = lanePx > 0 ? lanePx : EPG_GUIDE_UNMEASURED_LANE_PX;
    return Math.max(EPG_GUIDE_ZOOM_MIN, lane / spanHours);
}

export type EpgGuideDensity = 'comfortable' | 'compact';
// Idée 2 (`notes/maquettes-validees/guide-tv.html`, `.i2-ligne`, `.ch`): a
// 51px row (50 + its 1px line) and a 186px channel column, the channel
// number left out.
export const EPG_GUIDE_ROW_HEIGHT_PX: Record<EpgGuideDensity, number> = {
    comfortable: 51,
    compact: 44,
};
export const EPG_GUIDE_CHANNEL_COLUMN_PX = 186;
/** Rows loaded ahead of the rendered range, in each direction. */
export const EPG_GUIDE_ROW_BUFFER = 10;

export function findGuideProgramme(
    blocks: readonly TimelineRenderBlock[],
    programme: TimelineRenderBlock['block'] | undefined
): number {
    return programme
        ? blocks.findIndex(
              ({ block }) =>
                  block.startMs === programme.startMs &&
                  block.stopMs === programme.stopMs &&
                  block.program.title === programme.program.title
          )
        : -1;
}

/**
 * Guide rows are shorter (44–60px) than the timeline ribbon, so the shared
 * `TIMELINE_MIN_BLOCK_WIDTH_PX`/`TIMELINE_BLOCK_GAP_PX` floor (40px/4px) is
 * too generous here — it would make `tierFor`'s micro branch unreachable at
 * common zoom levels. The guide uses its own, tighter floor and gap.
 */
export const EPG_GUIDE_MIN_BLOCK_WIDTH_PX = 14;
/** Idée 2 (`guide-tv.html:289`): 4px between two chips, 2px on each side of the time they share. */
export const EPG_GUIDE_BLOCK_GAP_PX = 4;

// Idée 2 (`.i2-heures .piste span`, `.h-now`): an hour reads 8px right of its
// line in 12px (« 11:00 » is about 34px wide); the now badge, about 48px
// wide, is centred on now.
const GUIDE_TICK_LABEL_START_PX = 8;
const GUIDE_TICK_LABEL_WIDTH_PX = 34;
const GUIDE_NOW_BADGE_HALF_WIDTH_PX = 24;

/**
 * Whether the now badge centred at `nowPx` lies over the hour drawn at
 * `tickPx`: that hour's words step aside instead of peeking out half hidden.
 */
export function guideNowBadgeCoversTick(
    nowPx: number,
    tickPx: number
): boolean {
    const labelStart = tickPx + GUIDE_TICK_LABEL_START_PX;
    const labelEnd = labelStart + GUIDE_TICK_LABEL_WIDTH_PX;
    return (
        nowPx - GUIDE_NOW_BADGE_HALF_WIDTH_PX < labelEnd &&
        nowPx + GUIDE_NOW_BADGE_HALF_WIDTH_PX > labelStart
    );
}

/**
 * C65 A (5): where the now badge is centred. On the line, but kept whole
 * inside the visible lane (`scrollLeft` to `scrollLeft + lanePx`) while the
 * line is in it: just after midnight the view cannot scroll before 00:00, and
 * a centred badge lost its left half under the channel column — likewise at
 * the day's end, or when the line is scrolled against an edge. A line out of
 * the lane takes its badge with it; an unmeasured lane changes nothing.
 */
export function guideNowBadgeCentrePx(
    nowPx: number,
    scrollLeft: number,
    lanePx: number
): number {
    const laneEnd = scrollLeft + lanePx;
    if (
        lanePx < 2 * GUIDE_NOW_BADGE_HALF_WIDTH_PX ||
        nowPx < scrollLeft ||
        nowPx > laneEnd
    ) {
        return nowPx;
    }
    return Math.min(
        Math.max(nowPx, scrollLeft + GUIDE_NOW_BADGE_HALF_WIDTH_PX),
        laneEnd - GUIDE_NOW_BADGE_HALF_WIDTH_PX
    );
}

/** One selected day in DISPLAY time (local midnight to local midnight). */
export interface EpgGuideDayAxis extends TimelineAxis {
    readonly dayKey: string;
}

export interface EpgGuideRowLayoutOptions {
    readonly axis: EpgGuideDayAxis;
    readonly hourWidthPx: number;
    readonly nowMs: number;
    readonly offsetMinutes: number;
    readonly canWatch?: (program: EpgProgram) => boolean;
}

/**
 * A DST transition day is 23 or 25 hours, not 24 — `addDays` walks the
 * calendar (local midnight to local midnight), so `endMs - startMs` is not a
 * fixed constant. `guideTrackWidthPx` and `buildGuideTicks` below derive their
 * geometry from that span instead of assuming a 24-hour day.
 */
export function buildGuideDayAxis(dayKey: string): EpgGuideDayAxis {
    const start = parseEpgDateKey(dayKey);
    return {
        dayKey,
        startMs: start.getTime(),
        endMs: addDays(start, 1).getTime(),
    };
}

/**
 * Positioned blocks for one channel row, sharing the timeline's block maths
 * (`buildTimelineBlocks` → `buildTimelineRenderItems`) so both guides agree
 * on tiers and the on-now fill, though the guide applies its own tighter
 * minimum width and gap (`EPG_GUIDE_MIN_BLOCK_WIDTH_PX`/
 * `EPG_GUIDE_BLOCK_GAP_PX`) sized for its shorter rows. Programmes are shifted
 * into display time by `offsetMinutes` and compared with the wall-clock
 * `nowMs` (the display form of the EPG offset contract). Short-run grouping
 * is off: a grid row has no room for group chips.
 *
 * A programme that started the previous day and is still airing keeps a
 * negative `leftPx` (it is not re-clamped to the axis start) — the caller's
 * lane must clip with `overflow: hidden` rather than relying on layout to
 * hide the offscreen portion.
 */
export function buildGuideRowBlocks(
    programs: readonly EpgProgram[],
    options: EpgGuideRowLayoutOptions
): TimelineRenderBlock[] {
    const { axis, hourWidthPx, nowMs, offsetMinutes, canWatch } = options;
    const blocks = buildTimelineBlocks(
        programs,
        axis,
        nowMs,
        offsetMinutes
    ).filter(
        (block) => block.stopMs > axis.startMs && block.startMs < axis.endMs
    );
    const items = buildTimelineRenderItems(blocks, hourWidthPx / 60, {
        minWidthPx: EPG_GUIDE_MIN_BLOCK_WIDTH_PX,
        gapPx: EPG_GUIDE_BLOCK_GAP_PX,
        allowGroup: false,
        nowMs,
        archivePlaybackAvailable: canWatch !== undefined,
    });
    return items
        .filter((item): item is TimelineRenderBlock => item.kind === 'block')
        .map((item) => ({
            ...item,
            leftPx: item.leftPx + EPG_GUIDE_BLOCK_GAP_PX / 2,
            canCatchUp: item.canCatchUp && !!canWatch?.(item.block.program),
        }));
}

/** A programme drawn, and its place among those of the row's day. */
export interface GuideDrawnBlock {
    readonly item: TimelineRenderBlock;
    readonly index: number;
}

/**
 * 5-GUIDE-ROUVERT-LIGNES-VIDES-F5 — the programmes worth drawing: those of the
 * visible lane and of half a lane on each side, so that a scroll finds them
 * there, and the one that holds the keyboard. A whole day is five times as
 * many at 2 h 30, on every row, in the one image that opens the guide. All of
 * them while the lane is not measured (`endPx` 0).
 */
export function guideBlocksNear(
    blocks: readonly TimelineRenderBlock[],
    startPx: number,
    endPx: number,
    focusedIndex: number | null
): readonly GuideDrawnBlock[] {
    const day = blocks.map((item, index) => ({ item, index }));
    if (endPx <= 0) return day;
    const reach = (endPx - startPx) / 2;
    return day.filter(
        ({ item: { leftPx, widthPx }, index }) =>
            index === focusedIndex ||
            (leftPx < endPx + reach && leftPx + widthPx > startPx - reach)
    );
}

/**
 * 5-GUIDE-FLECHE-DROITE-MINUIT-F2 — the programme ← or → enters a row on: the
 * one on air while the lane shows it, else the first the lane shows whole,
 * else the first not over before it (the last one, when all are). It was the
 * day's first or last: in the morning the lane slid all the way back to
 * midnight, 740 ms, away from the hour looked at. -1 for an empty row.
 */
export function guideEntryBlock(
    blocks: readonly TimelineRenderBlock[],
    startPx: number,
    endPx: number
): number {
    const endOf = ({ leftPx, widthPx }: TimelineRenderBlock) =>
        leftPx + widthPx;
    const onAir = blocks.findIndex(
        (item) =>
            item.block.when === 'now' &&
            item.leftPx < endPx &&
            endOf(item) > startPx
    );
    if (onAir >= 0) return onAir;
    const whole = blocks.findIndex(
        (item) => item.leftPx >= startPx && endOf(item) <= endPx
    );
    if (whole >= 0) return whole;
    const next = blocks.findIndex((item) => endOf(item) > startPx);
    return next >= 0 ? next : blocks.length - 1;
}

/**
 * The maquette's « ‹ 20:00 – 20:45 » (`guide-tv.html:289`): the programmes
 * begun before the visible lane and still on it, by key. None while the lane is
 * not measured (`visibleEndPx` 0).
 */
export function guideBlocksCutLeft(
    blocks: readonly Pick<TimelineRenderBlock, 'key' | 'leftPx' | 'widthPx'>[],
    visibleStartPx: number,
    visibleEndPx: number
): readonly string[] {
    if (visibleEndPx <= 0) return [];
    return blocks
        .filter(
            ({ leftPx, widthPx }) =>
                leftPx < visibleStartPx && leftPx + widthPx > visibleStartPx
        )
        .map(({ key }) => key);
}

/** The words held at an edge of the visible lane: 12px in it. */
const GUIDE_HELD_WORDS_PX = 12;
/** What a compact chip leaves on each side of its words (the row's sheet). */
const GUIDE_COMPACT_CHIP_PAD_PX = 9;

/** How far the words of a chip across an edge go, from their own place. */
export interface GuideHeldWords {
    /** Beside the channel column. */
    readonly start: number;
    /** Before the lane's end: compact rows, once the lane is measured. */
    readonly end?: number;
}

/**
 * 5-GUIDE-MOLETTE-PAS-MESUREE-F4 — how far those words go to stay beside the
 * channel column, by key: from their chip's start, or from its middle in
 * compact rows, which centre them. The row's sheet takes the chip's padding
 * or half the words off, and never moves them back (below 0).
 *
 * 5-GUIDE-COMPACTES-TITRE-HORS-DE-VUE-F8 — centred, the words of a long
 * programme could lie past the lane's end, and its chip showed none: compact
 * rows hold them before that end too, never past their chip's start.
 */
export function guideWordsHeld(
    blocks: readonly Pick<TimelineRenderBlock, 'key' | 'leftPx' | 'widthPx'>[],
    laneStartPx: number,
    laneEndPx: number,
    density: EpgGuideDensity
): ReadonlyMap<string, GuideHeldWords> {
    const from = laneStartPx + GUIDE_HELD_WORDS_PX;
    const compact = density === 'compact';
    const to =
        compact && laneEndPx > 0 ? laneEndPx - GUIDE_HELD_WORDS_PX : null;
    return new Map(
        blocks
            .filter(({ leftPx, widthPx }) => {
                const rightPx = leftPx + widthPx;
                return (
                    rightPx > laneStartPx &&
                    (leftPx < from ||
                        (to !== null && rightPx > to && leftPx < laneEndPx))
                );
            })
            .map(({ key, leftPx, widthPx }): [string, GuideHeldWords] => {
                if (!compact) return [key, { start: from - leftPx }];
                const middle = leftPx + widthPx / 2;
                const start =
                    Math.max(from, leftPx + GUIDE_COMPACT_CHIP_PAD_PX) - middle;
                return [
                    key,
                    to === null ? { start } : { start, end: to - middle },
                ];
            })
    );
}

/**
 * The maquette's « 22:40 – 23:05 › » (`guide-tv.html:292`): the programmes
 * drawn across the visible lane's right edge, by key. None while the lane is
 * not measured (`visibleEndPx` 0).
 */
export function guideBlocksCutRight(
    blocks: readonly Pick<TimelineRenderBlock, 'key' | 'leftPx' | 'widthPx'>[],
    visibleEndPx: number
): readonly string[] {
    return blocks
        .filter(
            ({ leftPx, widthPx }) =>
                leftPx < visibleEndPx && leftPx + widthPx > visibleEndPx
        )
        .map(({ key }) => key);
}
