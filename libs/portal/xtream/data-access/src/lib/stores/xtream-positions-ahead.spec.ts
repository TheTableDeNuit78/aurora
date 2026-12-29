import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { XTREAM_SHEET_AHEAD_FRESH_MS } from './xtream-kept-sheets';
import {
    POSITIONS_AHEAD_KEPT,
    XtreamPositionsAhead,
} from './xtream-positions-ahead';

// H26 4-R9 (window 1, 27 Nov 2026 at 11:47): a film's position read while its
// card is hovered, for the sheet's first frame.
const row = (vodId: number): PlaybackPositionData => ({
    contentXtreamId: vodId,
    contentType: 'vod',
    positionSeconds: 1200,
    durationSeconds: 6000,
    playlistId: 'p',
});

describe('XtreamPositionsAhead (H26 4-R9)', () => {
    it('gives the row read for this playlist and film, null when it had none, undefined when never read', () => {
        const ahead = new XtreamPositionsAhead();
        ahead.keep('p', 42, row(42), 1_000);
        ahead.keep('p', 43, null, 1_000);
        expect(ahead.peek('p', 42, 1_000)).toEqual(row(42));
        expect(ahead.peek('p', 43, 1_000)).toBeNull();
        expect(ahead.peek('p', 44, 1_000)).toBeUndefined();
        expect(ahead.peek('q', 42, 1_000)).toBeUndefined();
        // A series may have a film's number: each keeps its own.
        ahead.keepSeries('p', 42, [], 1_000);
        ahead.keepSeries('p', 7, [row(11), row(12)], 1_000);
        expect(ahead.peek('p', 42, 1_000)).toEqual(row(42));
        expect(ahead.peekSeries('p', 42, 1_000)).toEqual([]);
        expect(ahead.peekSeries('p', 7, 1_000)).toEqual([row(11), row(12)]);
        expect(ahead.peekSeries('p', 43, 1_000)).toBeUndefined();
    });

    it('trusts a row as long as a sheet answer read ahead, no longer', () => {
        const ahead = new XtreamPositionsAhead();
        ahead.keep('p', 42, row(42), 1_000);
        expect(
            ahead.peek('p', 42, 1_000 + XTREAM_SHEET_AHEAD_FRESH_MS)
        ).toEqual(row(42));
        expect(
            ahead.peek('p', 42, 1_001 + XTREAM_SHEET_AHEAD_FRESH_MS)
        ).toBeUndefined();
    });

    it('a new read replaces the old one and makes it the newest', () => {
        const ahead = new XtreamPositionsAhead();
        for (let vodId = 1; vodId <= POSITIONS_AHEAD_KEPT; vodId += 1)
            ahead.keep('p', vodId, row(vodId), 1_000);
        ahead.keep('p', 1, null, 2_000);
        ahead.keep('p', POSITIONS_AHEAD_KEPT + 1, row(0), 2_000);
        // The oldest read (film 2) goes; film 1, read again, stays.
        expect(ahead.peek('p', 1, 2_000)).toBeNull();
        expect(ahead.peek('p', 2, 2_000)).toBeUndefined();
        expect(ahead.peek('p', 3, 2_000)).toEqual(row(3));
    });
});
