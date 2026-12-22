import {
    AURORA_PLAYING_MAX_URL,
    AURORA_PLAYING_RENEW_MS,
    AURORA_PLAYING_TTL_MS,
    parseAuroraPlayingUrls,
} from './aurora-playing';

describe('parseAuroraPlayingUrls (T3, step 5)', () => {
    it('keeps web addresses, each once, in order', () => {
        expect(
            parseAuroraPlayingUrls([
                'http://x/live/u/p/1.ts',
                'HTTPS://x/movie/u/p/2.mp4',
                'http://x/live/u/p/1.ts',
            ])
        ).toEqual(['http://x/live/u/p/1.ts', 'HTTPS://x/movie/u/p/2.mp4']);
    });

    it('drops what is not one: other schemes, other types, too long', () => {
        expect(
            parseAuroraPlayingUrls([
                'file:///C:/film.mkv',
                'javascript:alert(1)',
                ' http://x/1.ts',
                3,
                null,
                { url: 'http://x/1.ts' },
                `http://x/${'a'.repeat(AURORA_PLAYING_MAX_URL)}`,
            ])
        ).toEqual([]);
        expect(
            parseAuroraPlayingUrls([
                `http://x/${'a'.repeat(AURORA_PLAYING_MAX_URL - 9)}`,
            ])
        ).toHaveLength(1);
    });

    it('reads nothing from what is not a list', () => {
        for (const value of [undefined, null, 'http://x/1.ts', {}, 7])
            expect(parseAuroraPlayingUrls(value)).toEqual([]);
    });

    it('renews well before the server forgets: two renewals may be lost', () => {
        expect(AURORA_PLAYING_TTL_MS).toBeGreaterThan(
            2 * AURORA_PLAYING_RENEW_MS
        );
    });
});
