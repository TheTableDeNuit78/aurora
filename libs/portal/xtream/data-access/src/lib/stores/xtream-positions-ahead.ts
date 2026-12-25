import { Injectable } from '@angular/core';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { XTREAM_SHEET_AHEAD_FRESH_MS } from './xtream-kept-sheets';

/** How many films' rows read ahead are kept (as `SHEETS_FOUND_NOTHING_KEPT`). */
export const POSITIONS_AHEAD_KEPT = 200;

/**
 * H26 4-R9 (window 1, 27 Nov 2026 at 11:47; Hugo, 00:28: « s'il reste des
 * trucs à faire, tu les termines »): a film's stored playback position, read
 * while its card is hovered (`XtreamSheetPrefetch`). Opened from the home
 * page, the catalog's positions are not read for its playlist, so C145 d5's
 * row was missing: the sheet drew without its resume bar, which came a frame
 * later and pushed its text column up about 26 px (« Un bon avocat », the
 * exe of 11:08). The sheet shows this row in its first frame; its own read
 * still has the last word. Nothing here but what was read: no dependency, so
 * any page may ask it.
 */
@Injectable({ providedIn: 'root' })
export class XtreamPositionsAhead {
    private readonly rows = new Map<
        string,
        { readonly row: PlaybackPositionData | null; readonly at: number }
    >();

    /** The row read ahead for a film (null: it has none). */
    keep(
        playlistId: string,
        vodId: number,
        row: PlaybackPositionData | null,
        now = Date.now()
    ): void {
        const key = `${playlistId}|${vodId}`;
        this.rows.delete(key);
        this.rows.set(key, { row, at: now });
        if (this.rows.size > POSITIONS_AHEAD_KEPT) {
            const oldest = this.rows.keys().next().value;
            if (oldest !== undefined) this.rows.delete(oldest);
        }
    }

    /**
     * The row read ahead, null when the film had none; undefined when it was
     * never read, or longer ago than a sheet answer is trusted ahead.
     */
    peek(
        playlistId: string,
        vodId: number,
        now = Date.now()
    ): PlaybackPositionData | null | undefined {
        const kept = this.rows.get(`${playlistId}|${vodId}`);
        if (!kept || now - kept.at > XTREAM_SHEET_AHEAD_FRESH_MS)
            return undefined;
        return kept.row;
    }
}
