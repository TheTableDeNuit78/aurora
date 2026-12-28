import type { ListRange } from '@angular/cdk/collections';
import type { CdkVirtualScrollViewport } from '@angular/cdk/scrolling';

/**
 * Pure scroll geometry for the guide viewport, extracted from the shell so the
 * component stays small and the maths can be unit-tested without a DOM.
 */

/** Horizontal padding kept to the left of a revealed programme block. */
const REVEAL_PADDING_PX = 40;

/** Puts the now-line a third into the visible lane, never past the start. */
export function guideNowScrollLeft(
    clientWidth: number,
    nowLeftPx: number,
    channelColumnPx: number
): number {
    const visibleTrack = Math.max(0, clientWidth - channelColumnPx);
    return Math.max(0, nowLeftPx - visibleTrack / 3);
}

export interface GuideZoomFrame {
    /** Pixels per hour. */
    zoom: number;
    /** Visible lane right of the channel column. */
    lanePx: number;
    /** « Now » in the track at this zoom; null when the day shown is another. */
    nowPx?: number | null;
}

/** The time a zoom change keeps on screen, and where in the lane it stays. */
interface GuideZoomAnchor {
    /** Its offset in the track before the change. */
    readonly trackPx: number;
    /** Its place in the lane, from 0 (left edge) to 1 (right edge). */
    readonly lanePart: number;
}

function guideZoomAnchor(
    scrollLeft: number,
    from: GuideZoomFrame
): GuideZoomAnchor {
    // An unmeasured lane showed nothing: the time at its edge — « now », when
    // the guide jumped there — goes a third in, where a jump puts « now ».
    if (from.lanePx <= 0) {
        return { trackPx: scrollLeft, lanePart: 1 / 3 };
    }
    const now = from.nowPx ?? null;
    if (now !== null && now >= scrollLeft && now <= scrollLeft + from.lanePx) {
        return { trackPx: now, lanePart: (now - scrollLeft) / from.lanePx };
    }
    return { trackPx: scrollLeft + from.lanePx / 2, lanePart: 1 / 2 };
}

/**
 * C65 A (1): the offset that keeps one time in place when the zoom or the
 * lane changes (another span, a resized window): « now » where it is on
 * screen while the lane shows it, else the lane's middle in the middle — as
 * IPTVnator's timeline zooms around its centre. Seen in the exe on 20 Nov 2026
 * at 00:03: the time a third into the lane was kept instead, so with the lane
 * held at 00:00, 5 h then 1 h showed 01:20 → 02:20, and « now » was gone.
 */
export function guideScrollLeftAcrossZoom(
    scrollLeft: number,
    from: GuideZoomFrame,
    to: GuideZoomFrame
): number {
    const anchor = guideZoomAnchor(scrollLeft, from);
    const hours = anchor.trackPx / from.zoom;
    return Math.max(0, hours * to.zoom - anchor.lanePart * to.lanePx);
}

/** True when the row is (partly) outside the vertical viewport. */
export function guideRowNeedsReveal(
    rowIndex: number,
    rowHeightPx: number,
    scrollTop: number,
    clientHeight: number
): boolean {
    const rowTop = rowIndex * rowHeightPx;
    return (
        rowTop < scrollTop || rowTop + rowHeightPx > scrollTop + clientHeight
    );
}

/**
 * Target scrollLeft that brings a block into the lane, or `null` when it is
 * already fully visible — or on air there, begun before the lane: its words are
 * held at the edge, and going back to its start would take now off the screen
 * (a film begun an hour ago, at 1 h; 5-GUIDE-FLECHE-DROITE-MINUIT-F2).
 */
export function guideBlockRevealScrollLeft(
    block: {
        readonly leftPx: number;
        readonly widthPx: number;
        /** How far into it now is, 0–100; 0 when it is not on air. */
        readonly nowFillPercent?: number;
    },
    scrollLeft: number,
    clientWidth: number,
    channelColumnPx: number
): number | null {
    const visibleWidth = Math.max(0, clientWidth - channelColumnPx);
    const visibleEnd = scrollLeft + visibleWidth;
    const fitsLeft = block.leftPx >= scrollLeft;
    const fitsRight = block.leftPx + block.widthPx <= visibleEnd;
    const nowPx =
        block.leftPx + (block.widthPx * (block.nowFillPercent ?? 0)) / 100;
    const nowHeld = !fitsLeft && nowPx >= scrollLeft && nowPx <= visibleEnd;
    if ((fitsLeft && fitsRight) || nowHeld) {
        return null;
    }
    return Math.max(0, block.leftPx - REVEAL_PADDING_PX);
}

/** The offset nearest to `wanted`, and the rows on screen there. */
export function guideListAt(
    list: { rows(): readonly unknown[]; rowHeightPx(): number },
    wanted: number,
    clientHeight: number
): { top: number; range: ListRange } {
    const rowHeight = list.rowHeightPx();
    const count = list.rows().length;
    const top = Math.max(0, Math.min(wanted, count * rowHeight - clientHeight));
    const start = Math.floor(top / rowHeight);
    const end = Math.min(count, Math.ceil((top + clientHeight) / rowHeight));
    return { top, range: { start, end } };
}

/**
 * The rows drawn or buffered, those on screen ahead of the hidden ones above
 * them: a source that reads one channel at a time (Xtream's) fills what is
 * looked at first. `first`: the topmost row on screen.
 */
export function guideRowsOnScreenFirst<T>(
    rows: readonly T[],
    { start, end }: ListRange,
    first: number
): readonly T[] {
    const asked = rows.slice(start, end);
    const above = first - start;
    // Nothing above them, or none of them asked: the order is right.
    if (above <= 0 || above >= asked.length) return asked;
    return [...asked.slice(above), ...asked.slice(0, above)];
}

/** Draws these rows and no other, at their place in the list. */
export function drawGuideRows(
    viewport: CdkVirtualScrollViewport,
    range: ListRange,
    rowHeightPx: number
): void {
    viewport.setRenderedRange(range);
    viewport.setRenderedContentOffset(range.start * rowHeightPx);
}

/** A scroll target; an omitted `top` leaves the vertical offset alone. */
export interface GuideScrollTarget {
    readonly left: number;
    readonly top?: number;
}

/**
 * Scroll both axes with one call: a second smooth scroll on the same element
 * cancels the first one's animation in Chromium, which left the lane at
 * midnight whenever "now" also moved to the playing row. `Element.scrollTo`
 * is not implemented everywhere the guide renders (jsdom in unit tests), so
 * fall back to assigning the offsets directly.
 */
export function scrollElementTo(
    element: HTMLElement,
    { left, top }: GuideScrollTarget,
    animate: boolean
): void {
    if (typeof element.scrollTo === 'function') {
        element.scrollTo({
            left,
            ...(top === undefined ? {} : { top }),
            behavior: animate ? 'smooth' : 'auto',
        });
        return;
    }
    element.scrollLeft = left;
    if (top !== undefined) {
        element.scrollTop = top;
    }
}
