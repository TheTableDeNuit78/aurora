import { computed, effect, signal, type WritableSignal } from '@angular/core';
import {
    createFoldedTextFilter,
    EpgProgram,
} from '@iptvnator/shared/interfaces';
import { onWallClock } from '@iptvnator/shared/epg';
import {
    EpgDateNavigationDirection,
    getTodayEpgDateKey,
    shiftEpgDateKey,
} from '../epg-date';
import { midnightPasses } from '../epg-midnight';
import { getProgramDateKey, getProgramTimeMs } from '../epg-program.utils';
import { TimelineRenderBlock } from '../epg-timeline/epg-timeline-render.util';
import {
    buildGuideDayAxis,
    buildGuideRowBlocks,
    buildGuideTicks,
    EPG_GUIDE_ROW_HEIGHT_PX,
    EpgGuideDensity,
    EpgGuideSpan,
    guideEntryBlock,
    guideNowBadgeCentrePx,
    guideNowBadgeCoversTick,
    guideNowLeftPx,
    guideTrackWidthPx,
    guideZoomForSpan,
} from './epg-guide-layout.util';
import {
    persistEpgGuidePreferences,
    restoreEpgGuidePreferences,
} from './epg-guide-preferences';
import type { GuideZoomFrame } from './epg-guide-scroll.util';
import { EpgGuideChannel } from './epg-guide-source';

/** How often the guide re-reads the clock; drives "on now" and the now-line. */
const CLOCK_TICK_MS = 60_000;
const minuteOf = (ms: number) => Math.floor(ms / CLOCK_TICK_MS);

/**
 * 5-GUIDE-CHERCHER-REPLIE-TOUT-F6 — the field's channel filter, through
 * `foldSearchText` on both sides, each list folded once instead of at each
 * letter, as Direct's (`live-channel-search.ts`): `channels` is a source's
 * `computed`, the same array from one letter to the next.
 */
const guideRowsByName = createFoldedTextFilter<EpgGuideChannel>(
    (channel) => channel.name
);

/**
 * Everything the guide renders itself from: the selected day, the persisted
 * view preferences (span, density, "only with EPG"), the channel filter, the
 * clock and the derived day geometry. It owns its own minute timer and the
 * preference-persisting effect, so it must be constructed inside an injection
 * context and released with `destroy()`.
 *
 * Split out of the shell component, which keeps ownership of the data source,
 * keyboard focus and the viewport.
 */
export class EpgGuideViewState {
    private readonly preferences = restoreEpgGuidePreferences();

    readonly dayKey = signal(getTodayEpgDateKey());
    /** C65 A (1): the hours the lane shows, from the bar's three spans. */
    readonly spanHours = signal<EpgGuideSpan>(this.preferences.span);
    /** The visible lane right of the channel column; 0 until measured. */
    readonly laneWidthPx = signal(0);
    /** Pixels per hour: the chosen span fills the lane. */
    readonly zoom = computed(() =>
        guideZoomForSpan(this.spanHours(), this.laneWidthPx())
    );
    readonly density = signal<EpgGuideDensity>(this.preferences.density);
    readonly onlyWithEpg: WritableSignal<boolean>;
    readonly filter = signal('');
    readonly nowMs = signal(Date.now());
    /** The viewport's horizontal offset; the ruler and now-line follow it. */
    readonly scrollLeft = signal(0);
    /** That offset when the rows last moved: they hold their words there. */
    readonly restLeft = signal(0);
    /** The lane slid sideways since: the browser holds them (`EpgGuideSlide`). */
    readonly sliding = signal(false);
    /** Now was on the lane when it last moved: left there, it still counts as on it. */
    private leftOnNow = false;
    /** Midnight took now off the day of a lane left on it (`keepEpgGuide`). */
    atMidnight: () => void = () => undefined;

    readonly axis = computed(() => buildGuideDayAxis(this.dayKey()));
    readonly isToday = computed(() => {
        this.nowMs();
        return this.dayKey() === getTodayEpgDateKey();
    });
    readonly ticks = computed(() => buildGuideTicks(this.axis(), this.zoom()));
    readonly trackWidthPx = computed(() =>
        guideTrackWidthPx(this.axis(), this.zoom())
    );
    readonly nowLeftPx = computed(() =>
        guideNowLeftPx(this.axis(), this.nowMs(), this.zoom())
    );

    /** Where the lane is, at rest there or sliding. */
    putLane(left: number, sliding = false): void {
        this.scrollLeft.set(left);
        this.sliding.set(sliding);
        if (!sliding) this.restLeft.set(left);
        this.leftOnNow = this.isNowOnLane();
    }

    /** What a span or lane change keeps a time across, read now. */
    zoomFrame(): GuideZoomFrame {
        return {
            zoom: this.zoom(),
            lanePx: this.laneWidthPx(),
            nowPx: this.nowLeftPx(),
        };
    }

    /**
     * C65 A (5): the now badge's centre in the ruler — on the line, kept whole
     * inside the visible lane while the line is in it (after midnight, it no
     * longer goes half under the channel column).
     */
    readonly nowBadgeLeftPx = computed(() => {
        const nowX = this.nowLeftPx();
        return nowX === null
            ? null
            : guideNowBadgeCentrePx(
                  nowX,
                  this.scrollLeft(),
                  this.laneWidthPx()
              );
    });
    /** The hours the now badge lies over: their words hide, their line stays. */
    readonly coveredTicks = computed(() => {
        const covered = new Set<number>();
        const nowX = this.nowBadgeLeftPx();
        if (nowX === null) {
            return covered;
        }
        for (const tick of this.ticks()) {
            if (guideNowBadgeCoversTick(nowX, tick.leftPx)) {
                covered.add(tick.ms);
            }
        }
        return covered;
    });
    /**
     * The now-line's x inside the scrolling lane, or `null` when it is not on
     * the selected day or has scrolled behind the sticky channel column — the
     * clip layer starts at the column's right edge, so a negative offset would
     * otherwise be painted under it.
     */
    readonly nowLineLeftPx = computed(() => {
        const nowX = this.nowLeftPx();
        if (nowX === null) {
            return null;
        }
        const left = nowX - this.scrollLeft();
        return left >= 0 ? left : null;
    });
    /** Where the visible lane ends on the track; 0 until it is measured. */
    readonly visibleEndPx = computed(() =>
        this.laneWidthPx() > 0 ? this.scrollLeft() + this.laneWidthPx() : 0
    );
    /** Where it ended when it last rested (`restLeft`). */
    readonly restEndPx = computed(() =>
        this.laneWidthPx() > 0 ? this.restLeft() + this.laneWidthPx() : 0
    );
    readonly rowHeightPx = computed(
        () => EPG_GUIDE_ROW_HEIGHT_PX[this.density()]
    );

    private readonly stopClock = onWallClock(CLOCK_TICK_MS, () => this.tick());

    constructor(private readonly rememberCoverageFilter = true) {
        this.onlyWithEpg = signal(
            rememberCoverageFilter && this.preferences.onlyWithEpg
        );
        effect(() =>
            persistEpgGuidePreferences({
                density: this.density(),
                // The span sets the zoom now: the slider's stored value is
                // written back unchanged, not the zoom the span computes.
                zoom: this.preferences.zoom,
                span: this.spanHours(),
                onlyWithEpg: rememberCoverageFilter
                    ? this.onlyWithEpg()
                    : this.preferences.onlyWithEpg,
            })
        );
    }

    /**
     * Apply the channel filter and the "only with EPG" toggle. `isCovered` is
     * called synchronously, so a signal it reads is tracked by the caller's
     * own computed. `filterText` (the field's words by default) lets C65 A (2)
     * ask which rows other words would show.
     */
    filterRows(
        channels: readonly EpgGuideChannel[],
        isCovered: (channelId: string) => boolean,
        numberByDisplayedOrder = false,
        filterText = this.filter()
    ): EpgGuideChannel[] {
        if (!filterText.trim()) {
            guideRowsByName.prepare(channels);
        }
        const named = guideRowsByName(channels, filterText);
        const visible = this.onlyWithEpg()
            ? named.filter((channel) => isCovered(channel.id))
            : [...named];
        return numberByDisplayedOrder
            ? visible.map((row, index) =>
                  row.number === index + 1 ? row : { ...row, number: index + 1 }
              )
            : visible;
    }

    /** The field's words; says whether they are just gone. */
    putWords(words: string): boolean {
        const before = this.filter();
        this.filter.set(words);
        return !words.trim() && before.trim() !== '';
    }

    /** C65 A (2): whether that row is there without the field's words. */
    showsWithoutWords(
        channels: readonly EpgGuideChannel[],
        isCovered: (channelId: string) => boolean,
        isIt: (channel: EpgGuideChannel) => boolean
    ): boolean {
        return (
            this.filter().trim() !== '' &&
            this.filterRows(channels, isCovered, false, '').some(isIt)
        );
    }

    stepDay(direction: EpgDateNavigationDirection): void {
        this.dayKey.set(shiftEpgDateKey(this.dayKey(), direction));
    }

    /**
     * Select today and re-read the clock; the caller does the scrolling. Says
     * whether another day was shown.
     */
    goToToday(): boolean {
        const before = this.dayKey();
        this.dayKey.set(getTodayEpgDateKey());
        const now = Date.now();
        // The same minute shows the same hours, and would draw each row again.
        if (minuteOf(now) !== minuteOf(this.nowMs())) this.nowMs.set(now);
        return this.dayKey() !== before;
    }

    /** What a new guide opens on: today, every channel. */
    openAnew(): void {
        this.goToToday();
        this.filter.set('');
        if (!this.rememberCoverageFilter) this.onlyWithEpg.set(false);
    }

    /** Idea 57: select a programme's day; says where it starts on the lane. */
    goToProgramme(program: EpgProgram, offsetMinutes: number): number | null {
        const { start, startTimestamp } = program;
        this.dayKey.set(
            getProgramDateKey(start, startTimestamp, offsetMinutes)
        );
        return guideNowLeftPx(
            this.axis(),
            getProgramTimeMs(start, startTimestamp, offsetMinutes),
            this.zoom()
        );
    }

    /**
     * Row-block geometry for the current day, zoom and clock — the same layout
     * the row component renders, needed by keyboard focus and scroll reveal.
     */
    blocksFor(
        programs: readonly EpgProgram[],
        offsetMinutes: number,
        canWatch?: (program: EpgProgram) => boolean
    ): TimelineRenderBlock[] {
        return buildGuideRowBlocks(programs, {
            axis: this.axis(),
            hourWidthPx: this.zoom(),
            nowMs: this.nowMs(),
            offsetMinutes,
            canWatch,
        });
    }

    /** Where ← or → enters a row of these blocks (`guideEntryBlock`). */
    entryBlock(blocks: readonly TimelineRenderBlock[]): number {
        return guideEntryBlock(blocks, this.scrollLeft(), this.visibleEndPx());
    }

    destroy(): void {
        this.stopClock();
    }

    private isNowOnLane(): boolean {
        const left = this.nowLineLeftPx();
        return left !== null && left <= this.laneWidthPx();
    }

    private tick(): void {
        // Asked first: past midnight, now is on no lane of the day shown.
        const onNow = this.leftOnNow || this.isNowOnLane();
        if (midnightPasses(this.nowMs, this.isToday) && onNow) {
            this.atMidnight();
        }
    }
}
