import {
    answeredSince,
    DOWNLOADS_PAGE,
    PLAYBACK_OFFLINE,
    readsOverNetwork,
} from './playback-offline.util';

// 4-27 (idea 57): what « no connection » may be said of, and what proves the
// connection against `navigator.onLine` (a hint, never a proof).
describe('playback-offline.util (4-27)', () => {
    it('only an http(s) address is read over the network', () => {
        expect(readsOverNetwork('http://provider.example/live/1.m3u8')).toBe(
            true
        );
        expect(readsOverNetwork('HTTPS://provider.example/movie/7.mkv')).toBe(
            true
        );
        expect(readsOverNetwork('C:/Users/me/Videos/Brothers.mkv')).toBe(false);
        expect(readsOverNetwork('file:///C:/Videos/Brothers.mkv')).toBe(false);
        // Idea 130: a downloaded film, by this PC's own address; never a
        // server of this PC.
        expect(
            readsOverNetwork(
                'http://127.0.0.1:50000/film/AAAAAAAAAAAAAAAAAAAAAAAA/film.mkv'
            )
        ).toBe(false);
        expect(readsOverNetwork('http://127.0.0.1:3211/movie/7.mkv')).toBe(
            true
        );
        expect(readsOverNetwork('')).toBe(false);
        expect(readsOverNetwork(undefined)).toBe(false);
    });

    it('an HTTP answer heard since going offline proves the connection', () => {
        expect(answeredSince({ httpStatus: 200, at: 2_000 }, 1_000)).toBe(true);
        expect(answeredSince({ httpStatus: 404, at: 1_000 }, 1_000)).toBe(true);
    });

    it('nothing heard, heard before, or no way in: proves nothing', () => {
        expect(answeredSince(null, 1_000)).toBe(false);
        expect(answeredSince({ httpStatus: 200, at: 999 }, 1_000)).toBe(false);
        expect(
            answeredSince(
                { httpStatus: 0, unreachable: true, at: 2_000 },
                1_000
            )
        ).toBe(false);
        expect(answeredSince({ httpStatus: 0, at: 2_000 }, 1_000)).toBe(false);
    });

    it('its keys and the Downloads page', () => {
        expect(PLAYBACK_OFFLINE).toBe('PLAYBACK_DIAGNOSTICS.OFFLINE');
        expect(DOWNLOADS_PAGE).toBe('/workspace/downloads');
    });
});
