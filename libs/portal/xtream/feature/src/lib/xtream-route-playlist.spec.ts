import {
    PlaylistMeta,
    XTREAM_CONTENT_TYPES,
} from '@iptvnator/shared/interfaces';
import {
    shouldBootstrapXtreamPlaylist,
    toXtreamPlaylistData,
} from './xtream-route-playlist';

const source = {
    _id: 'source',
    title: 'Source',
    serverUrl: 'https://example.invalid',
    username: 'user',
    password: 'password',
    userAgent: ' Player ',
    xtreamContentTypes: ['live'],
} as PlaylistMeta;

describe('Xtream route playlist metadata', () => {
    it('retains catalog selections alongside normalized connection headers', () => {
        expect(toXtreamPlaylistData(source)).toMatchObject({
            id: source._id,
            userAgent: 'Player',
            xtreamContentTypes: ['live'],
        });
    });

    it('reboots the active source when its catalog selection changes without a timestamp change', () => {
        const current = toXtreamPlaylistData(source);
        const next = toXtreamPlaylistData({
            ...source,
            xtreamContentTypes: [],
        });
        expect(
            shouldBootstrapXtreamPlaylist(source._id, next, source._id, current)
        ).toBe(true);
    });

    // The day's update tells the open account first, the list of accounts a
    // few seconds later: a page opened in between emptied the whole account,
    // and once more when the list followed.
    it('reboots for a newer update day only, never while the list is still behind the open account', () => {
        const at = (updateDate?: number) =>
            toXtreamPlaylistData({ ...source, updateDate });
        const reboots = (listed?: number, open?: number) =>
            shouldBootstrapXtreamPlaylist(
                source._id,
                at(listed),
                source._id,
                at(open)
            );
        expect(reboots(1000, 2000)).toBe(false);
        expect(reboots(undefined, 2000)).toBe(false);
        expect(reboots(2000, 2000)).toBe(false);
        // « Actualiser » says its day through the list: read again.
        expect(reboots(3000, 2000)).toBe(true);
        expect(reboots(3000, undefined)).toBe(true);
    });

    it('keeps legacy all-catalog settings equivalent to explicit all-catalog settings', () => {
        const current = toXtreamPlaylistData({
            ...source,
            xtreamContentTypes: undefined,
        });
        const next = toXtreamPlaylistData({
            ...source,
            xtreamContentTypes: [...XTREAM_CONTENT_TYPES].reverse(),
        });
        expect(
            shouldBootstrapXtreamPlaylist(source._id, next, source._id, current)
        ).toBe(false);
    });
});
