import { Injectable } from '@angular/core';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { XTREAM_SHEET_AHEAD_FRESH_MS } from './xtream-kept-sheets';

/** How many titles' rows read ahead are kept (as `SHEETS_FOUND_NOTHING_KEPT`). */
export const POSITIONS_AHEAD_KEPT = 200;

/** What a hover read, the newest titles', while a sheet answer is trusted ahead. */
class RowsAhead<T> {
    private readonly rows = new Map<
        string,
        { readonly row: T; readonly at: number }
    >();

    keep(playlistId: string, id: number, row: T, now: number): void {
        const key = `${playlistId}|${id}`;
        this.rows.delete(key);
        this.rows.set(key, { row, at: now });
        if (this.rows.size > POSITIONS_AHEAD_KEPT) {
            const oldest = this.rows.keys().next().value;
            if (oldest !== undefined) this.rows.delete(oldest);
        }
    }

    peek(playlistId: string, id: number, now: number): T | undefined {
        const kept = this.rows.get(`${playlistId}|${id}`);
        if (!kept || now - kept.at > XTREAM_SHEET_AHEAD_FRESH_MS)
            return undefined;
        return kept.row;
    }
}

/**
 * H26 4-R9 (window 1, 27 Nov 2026 at 11:47; Hugo, 00:28: « s'il reste des
 * trucs à faire, tu les termines »): a film's stored playback position, read
 * while its card is hovered (`XtreamSheetPrefetch`). Opened from the home
 * page, the catalog's positions are not read for its playlist, so C145 d5's
 * row was missing: the sheet drew without its resume bar, which came a frame
 * later and pushed its text column up about 26 px (« Un bon avocat », the
 * exe of 11:08). The sheet shows this row in its first frame; its own read
 * still has the last word. Nothing here but what was read: no dependency, so
 * any page may ask it. A series' rows too, read by its card's hover
 * (5-FICHE-SERIE-PROGRESSION-DES-LA-1RE-IMAGE-F4): without them its sheet
 * opened as never watched, on its first season, then jumped to its own.
 */
@Injectable({ providedIn: 'root' })
export class XtreamPositionsAhead {
    private readonly films = new RowsAhead<PlaybackPositionData | null>();
    private readonly series = new RowsAhead<readonly PlaybackPositionData[]>();

    /** The row read ahead for a film (null: it has none). */
    keep(
        playlistId: string,
        vodId: number,
        row: PlaybackPositionData | null,
        now = Date.now()
    ): void {
        this.films.keep(playlistId, vodId, row, now);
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
        return this.films.peek(playlistId, vodId, now);
    }

    /** The rows read ahead for a series, its episodes' (empty: it has none). */
    keepSeries(
        playlistId: string,
        seriesId: number,
        rows: readonly PlaybackPositionData[],
        now = Date.now()
    ): void {
        this.series.keep(playlistId, seriesId, rows, now);
    }

    /**
     * Reads them at a hover, every one as for a film, for the sheet's first
     * image and for the season it opens on. Never rejects (`seriesRowsAhead`).
     */
    async readSeries(
        store: {
            seriesRowsAhead(
                playlistId: string,
                seriesId: number
            ): Promise<readonly PlaybackPositionData[]>;
        },
        { playlistId }: { readonly playlistId: string },
        seriesId: string
    ): Promise<readonly PlaybackPositionData[]> {
        const id = Number(seriesId);
        const rows = await store.seriesRowsAhead(playlistId, id);
        this.keepSeries(playlistId, id, rows);
        return rows;
    }

    /** Those rows; undefined as for a film. */
    peekSeries(
        playlistId: string,
        seriesId: number,
        now = Date.now()
    ): readonly PlaybackPositionData[] | undefined {
        return this.series.peek(playlistId, seriesId, now);
    }
}
