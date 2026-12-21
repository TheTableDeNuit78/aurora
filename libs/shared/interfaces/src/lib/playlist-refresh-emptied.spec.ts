import {
    isEmptiedPlaylistRefresh,
    isPlaylistRefreshEmptyError,
    PlaylistRefreshEmptyError,
    refreshedChannelCount,
} from './playlist-refresh-emptied';

// Idea 31 (CHOISIES.md:151): a playlist that comes back empty on a refresh
// never replaces the full one; one that was already empty may stay empty.

describe('playlist refresh emptied', () => {
    it('counts the channels a refresh brings, parsed or flat', () => {
        expect(refreshedChannelCount({ playlist: { items: [1, 2, 3] } })).toBe(
            3
        );
        expect(refreshedChannelCount({ items: [1, 2] })).toBe(2);
        expect(refreshedChannelCount({ playlist: { items: [] } })).toBe(0);
        expect(refreshedChannelCount({ playlist: {} })).toBe(0);
        expect(refreshedChannelCount(null)).toBe(0);
    });

    it('only calls a refresh empty when its items and its count both say so', () => {
        expect(
            refreshedChannelCount({ count: 0, playlist: { items: [] } })
        ).toBe(0);
        expect(
            refreshedChannelCount({ count: 4, playlist: { items: [] } })
        ).toBe(4);
        expect(
            refreshedChannelCount({ count: 0, playlist: { items: [1, 2] } })
        ).toBe(2);
        expect(
            refreshedChannelCount({
                count: Number.NaN,
                playlist: { items: [] },
            })
        ).toBe(0);
    });

    it('refuses an empty refresh of a playlist that had channels', () => {
        expect(
            isEmptiedPlaylistRefresh(120, {
                count: 0,
                playlist: { items: [] },
            })
        ).toBe(true);
        // A playlist object without any item list counts as empty too.
        expect(isEmptiedPlaylistRefresh(1, { playlist: {} })).toBe(true);
    });

    it('lets a refresh with channels through, and an empty playlist stay empty', () => {
        expect(
            isEmptiedPlaylistRefresh(120, { playlist: { items: [1] } })
        ).toBe(false);
        expect(isEmptiedPlaylistRefresh(0, { playlist: { items: [] } })).toBe(
            false
        );
        expect(
            isEmptiedPlaylistRefresh(undefined, { playlist: { items: [] } })
        ).toBe(false);
        expect(
            isEmptiedPlaylistRefresh(null, { playlist: { items: [] } })
        ).toBe(false);
    });

    it('names the refusal, by its class or by its name alone', () => {
        const error = new PlaylistRefreshEmptyError(120);
        expect(error).toBeInstanceOf(Error);
        expect(error.name).toBe('PlaylistRefreshEmptyError');
        expect(error.previousCount).toBe(120);
        expect(isPlaylistRefreshEmptyError(error)).toBe(true);
        expect(
            isPlaylistRefreshEmptyError({
                name: 'PlaylistRefreshEmptyError',
                message: 'x',
            })
        ).toBe(true);
        expect(isPlaylistRefreshEmptyError(new Error('ENOENT'))).toBe(false);
        expect(isPlaylistRefreshEmptyError(null)).toBe(false);
    });
});
