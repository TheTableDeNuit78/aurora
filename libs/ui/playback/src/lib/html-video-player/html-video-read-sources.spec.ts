import {
    forgetReadSources,
    READ_SOURCES_KEPT,
    rememberReadSource,
    wasSourceRead,
} from './html-video-read-sources';

// 3R-DIAG-CONTENEUR-PAR-EXTENSION-F5 — the session's memory of the films the
// element read itself: one place per film, the oldest forgotten first.
describe('html-video-read-sources', () => {
    const film = (i: number) => `https://example.test/series/u/p/${i}.mkv`;

    afterEach(() => forgetReadSources());

    it('keeps one place per film, a film read again counting once', () => {
        const first = 'https://example.test/movie/u/p/1.mkv';
        const second = 'https://example.test/movie/u/p/2.mkv';
        rememberReadSource(first);
        rememberReadSource(second);
        // Read again — the oldest of the session, then the newest: still
        // two films, the first one now the newest.
        rememberReadSource(first);
        rememberReadSource(first);
        for (let i = 0; i < READ_SOURCES_KEPT - 2; i += 1) {
            rememberReadSource(film(i));
        }
        // 40 films read: none forgotten.
        expect(wasSourceRead(second)).toBe(true);
        expect(wasSourceRead(first)).toBe(true);
        expect(wasSourceRead(film(0))).toBe(true);

        rememberReadSource(film(READ_SOURCES_KEPT));
        // The 41st forgets the oldest — the second, the first read since.
        expect(wasSourceRead(second)).toBe(false);
        expect(wasSourceRead(first)).toBe(true);
    });

    it('gives no place to a page without an address', () => {
        for (let i = 0; i < READ_SOURCES_KEPT; i += 1) {
            rememberReadSource(film(i));
        }
        rememberReadSource(undefined);
        rememberReadSource('');

        expect(wasSourceRead(film(0))).toBe(true);
        expect(wasSourceRead(undefined)).toBe(false);
        expect(wasSourceRead('')).toBe(false);
    });

    it('forgets everything when asked', () => {
        rememberReadSource(film(1));
        expect(wasSourceRead(film(1))).toBe(true);

        forgetReadSources();

        expect(wasSourceRead(film(1))).toBe(false);
    });
});
