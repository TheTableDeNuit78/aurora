import { EpgProgram } from '@iptvnator/shared/interfaces';
import { isSameDay } from 'date-fns';
import { getTodayEpgDateKey, parseEpgDateKey } from '../epg-date';
import { observeEpgPageReturn } from '../epg-page-return';
import {
    dayKeyAtOffset,
    TIMELINE_MINUTE_MS,
    TimelineAxis,
    TimelineBlock,
} from './epg-timeline.utils';

/** Accessors the controller reads from the host timeline component's signals. */
export interface TimelineScrollContext {
    readonly ribbon: () => HTMLElement | undefined;
    readonly scale: () => number;
    readonly axis: () => TimelineAxis;
    readonly blocks: () => readonly TimelineBlock[];
    readonly nowMs: () => number;
    readonly viewDayKey: () => string;
    readonly commitDay: (dayKey: string) => void;
    /** Whether the given day-key has any programme in the loaded window. */
    readonly hasProgramsForDay: (dayKey: string) => boolean;
    /** Run once the render under way is done, before its paint. */
    readonly afterRender: (run: () => void) => void;
}

/** Stable identity of a channel's programme set (changes when the channel does). */
export function programsFocusKey(programs: readonly EpgProgram[]): string {
    if (programs.length === 0) {
        return '';
    }
    const first = programs[0];
    const last = programs[programs.length - 1];
    return `${first.channel ?? ''}|${programs.length}|${first.start}|${last.stop}`;
}

/**
 * The moment the ribbon centres to show « now »: the middle of the programme
 * on air, or now itself when that middle lies in the neighbouring day. Centred
 * there, the ribbon would leave today — its day would read tomorrow's, and a
 * remount would restore tomorrow's noon.
 */
export function nowCentreMs(
    blocks: readonly TimelineBlock[],
    nowMs: number
): number {
    const current = blocks.find((block) => block.when === 'now');
    if (!current) {
        return nowMs;
    }
    const middleMs = (current.startMs + current.stopMs) / 2;
    return isSameDay(middleMs, nowMs) ? middleMs : nowMs;
}

/**
 * Owns the ribbon's horizontal scrolling and the channel-select auto-focus,
 * keeping that stateful logic out of the presentation component. Instantiated
 * with accessors to the component's signals.
 */
export class TimelineScrollController {
    private scrollFrame = 0;
    private lastFocusKey: string | null = null;
    private lastScroller: HTMLElement | null = null;

    constructor(private readonly ctx: TimelineScrollContext) {}

    /** Centre the current programme (or "now" if none airing) in the viewport. */
    focusCurrentProgram(smooth: boolean): void {
        this.scrollToOffset(this.nowOffsetMin(), 0.5, smooth);
    }

    scrollToDateKey(dateKey: string, frac: number, smooth = true): void {
        this.scrollToOffset(this.noonOffsetMin(dateKey), frac, smooth);
    }

    /**
     * A click animates from the next frame. The auto-focus lands with the
     * render under way: a frame later, the ribbon would first show its far
     * left, where no programme is rendered.
     */
    scrollToOffset(offsetMin: number, frac: number, smooth = true): void {
        const place = () => this.placeAt(offsetMin, frac, smooth);
        if (smooth) {
            requestAnimationFrame(place);
        } else {
            this.ctx.afterRender(place);
        }
    }

    private placeAt(offsetMin: number, frac: number, smooth: boolean): void {
        const scroller = this.ctx.ribbon();
        if (!scroller) {
            return;
        }
        const left = offsetMin * this.ctx.scale() - scroller.clientWidth * frac;
        scroller.scrollTo({
            left: Math.max(0, left),
            behavior: smooth ? 'smooth' : 'auto',
        });
    }

    private nowOffsetMin(): number {
        return this.offsetMinOf(
            nowCentreMs(this.ctx.blocks(), this.ctx.nowMs())
        );
    }

    private noonOffsetMin(dateKey: string): number {
        return this.offsetMinOf(
            parseEpgDateKey(dateKey).getTime() + 12 * 60 * TIMELINE_MINUTE_MS
        );
    }

    private offsetMinOf(ms: number): number {
        return (ms - this.ctx.axis().startMs) / TIMELINE_MINUTE_MS;
    }

    /** Update the centred day as the ribbon scrolls (rAF-throttled). */
    onRibbonScroll(): void {
        if (this.scrollFrame) {
            return;
        }
        this.scrollFrame = requestAnimationFrame(() => {
            this.scrollFrame = 0;
            const scroller = this.ctx.ribbon();
            // Its page gone aside since: its scroll reads 0, not a day.
            if (!scroller || scroller.isConnected === false) {
                return;
            }
            const centerOffsetMin =
                (scroller.scrollLeft + scroller.clientWidth / 2) /
                this.ctx.scale();
            const dayKey = dayKeyAtOffset(this.ctx.axis(), centerOffsetMin);
            // Skip gap days: committing a day with no programmes flips the host
            // to `empty-day` and unmounts the ribbon mid-scroll, stranding the
            // user before the later programmes. Keep the last populated day
            // centred until they scroll into another day that has content.
            if (
                dayKey &&
                dayKey !== this.ctx.viewDayKey() &&
                this.ctx.hasProgramsForDay(dayKey)
            ) {
                this.ctx.commitDay(dayKey);
            }
        });
    }

    /**
     * Centre the current programme when a channel's EPG (re)loads or the ribbon
     * (re)mounts. Deduped by programme-set identity so the 30s "now" tick, zoom
     * changes, or a host re-emitting the same data never re-jump the viewport.
     */
    maybeAutoFocus(
        scroller: HTMLElement | undefined,
        programs: readonly EpgProgram[]
    ): void {
        const key = programsFocusKey(programs);
        // Nothing to centre without a ribbon or programmes.
        if (!scroller || !key) {
            return;
        }
        if (key === this.lastFocusKey) {
            // Same channel already focused. A *new* scroller element means the
            // ribbon was unmounted then remounted (e.g. the inline panel was
            // collapsed and re-expanded), which resets scrollLeft to 0 — restore
            // the viewed day without committing a different day, so the user
            // lands back on their programme rather than the far-left of the
            // guide. The same element (data re-emit / now-tick) is left alone so
            // we never yank the viewport out from under the user.
            if (scroller !== this.lastScroller) {
                this.lastScroller = scroller;
                this.restorePosition();
            }
            return;
        }
        const todayKey = getTodayEpgDateKey();
        // Only auto-focus when today actually has a programme to centre on.
        // Otherwise (today empty, data on other days) leave the user's day
        // navigation alone instead of forcing the view back to an empty today.
        // The host's predicate applies the EPG display offset, so a guide
        // whose raw dates sit on the adjacent day still counts.
        if (!this.ctx.hasProgramsForDay(todayKey)) {
            return;
        }
        this.lastFocusKey = key;
        this.lastScroller = scroller;
        this.ctx.commitDay(todayKey);
        // Instant: land already centred, no annoying scroll animation.
        this.focusCurrentProgram(false);
    }

    /**
     * Re-centre the ribbon when its page, kept aside by the mini-player, comes
     * back (3R-DIRECT-RETOUR-BANDE-GUIDE-VIDE-F4): the same element, its
     * scroll at 0, which `maybeAutoFocus` cannot tell from a data re-emit.
     * At once, before the paint: the far left of the guide is never seen.
     * Left on today, it comes back on today even once midnight has passed.
     */
    observeReturn(scroller: HTMLElement): () => void {
        let leftOnToday = false;
        return observeEpgPageReturn(scroller, {
            left: () => {
                leftOnToday = this.ctx.viewDayKey() === getTodayEpgDateKey();
            },
            returned: () => {
                const todayKey = getTodayEpgDateKey();
                if (leftOnToday && this.ctx.hasProgramsForDay(todayKey)) {
                    this.ctx.commitDay(todayKey);
                }
                this.placeAt(this.viewedOffsetMin(), 0.5, false);
            },
        });
    }

    /**
     * Re-centre the currently-viewed day after the ribbon remounts (which resets
     * scrollLeft). Restores "now" for today, otherwise the viewed day — never
     * commits a different day, so a user parked on another day stays there.
     */
    private restorePosition(): void {
        this.scrollToOffset(this.viewedOffsetMin(), 0.5, false);
    }

    private viewedOffsetMin(): number {
        const dayKey = this.ctx.viewDayKey();
        return dayKey === getTodayEpgDateKey()
            ? this.nowOffsetMin()
            : this.noonOffsetMin(dayKey);
    }
}
