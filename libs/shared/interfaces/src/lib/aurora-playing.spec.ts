import {
    AURORA_ELSEWHERE_LOST_GLOBAL,
    AURORA_ELSEWHERE_PLAYING_GLOBAL,
    AURORA_ELSEWHERE_STOPPED_GLOBAL,
    AURORA_PLAYING_DEVICE_KEY,
    AURORA_PLAYING_DEVICE_PATTERN,
    AURORA_PLAYING_EXCEPT_QUERY,
    AURORA_PLAYING_MAX_STOPPED,
    AURORA_PLAYING_MAX_STREAMS,
    AURORA_PLAYING_MAX_URL,
    AURORA_PLAYING_PC_DEVICE,
    AURORA_PLAYING_RENEW_MS,
    AURORA_PLAYING_STOPPED_MS,
    AURORA_PLAYING_TTL_MS,
    parseAuroraElsewhereStops,
    parseAuroraPlayingStopped,
    parseAuroraPlayingUrls,
} from './aurora-playing';

describe('how long and how many said stops are kept (C407 D)', () => {
    it('longer than the provider counts a closed stream: 305 to 307 s, measured', () => {
        expect(AURORA_PLAYING_STOPPED_MS).toBeGreaterThan(307_000);
        // Not for ever: a stop that old is no one's place any more.
        expect(AURORA_PLAYING_STOPPED_MS).toBeLessThanOrEqual(10 * 60_000);
    });

    it('room for every stream of the 16 devices the server takes, stopped at once', () => {
        expect(AURORA_PLAYING_MAX_STOPPED).toBeGreaterThanOrEqual(
            16 * AURORA_PLAYING_MAX_STREAMS
        );
    });

    it('the page’s three globals: named, and never the same one', () => {
        const names = [
            AURORA_ELSEWHERE_STOPPED_GLOBAL,
            AURORA_ELSEWHERE_PLAYING_GLOBAL,
            AURORA_ELSEWHERE_LOST_GLOBAL,
        ];
        for (const name of names) expect(name).toMatch(/^__aurora\w+$/);
        expect(new Set(names).size).toBe(3);
    });
});

describe('a device’s name, and the names the page, the server and an older phone share (C407 D)', () => {
    it('a name: 1 to 64 letters, digits, _ or -, nothing around it', () => {
        for (const name of ['tel-1', 'a', 'x'.repeat(64), 'A_b-9'])
            expect(AURORA_PLAYING_DEVICE_PATTERN.test(name)).toBe(true);
        for (const name of [
            '',
            'a b',
            'x'.repeat(65),
            'ab\n',
            ' ab',
            'é',
            'a.b',
        ])
            expect(AURORA_PLAYING_DEVICE_PATTERN.test(name)).toBe(false);
    });

    it('the three names stay what an older version sends and reads', () => {
        // Where a phone kept its name: a new one would make it another device.
        expect(AURORA_PLAYING_DEVICE_KEY).toBe('aurora-playing-device');
        expect(AURORA_PLAYING_PC_DEVICE).toBe('pc');
        expect(AURORA_PLAYING_EXCEPT_QUERY).toBe('except');
        // The PC's name is a name, which no phone may take.
        expect(
            AURORA_PLAYING_DEVICE_PATTERN.test(AURORA_PLAYING_PC_DEVICE)
        ).toBe(true);
    });
});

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

describe('the said stops, read safely (C407 D)', () => {
    const FILM = 'http://x/movie/u/p/2.mp4';

    it('keeps one per stop, the same film twice included, in order', () => {
        expect(
            parseAuroraPlayingStopped([
                { url: FILM, agoMs: 2_000 },
                { url: 'http://x/live/u/p/1.ts', agoMs: 0 },
                { url: FILM, agoMs: 1_000 },
            ])
        ).toEqual([
            { url: FILM, agoMs: 2_000 },
            { url: 'http://x/live/u/p/1.ts', agoMs: 0 },
            { url: FILM, agoMs: 1_000 },
        ]);
        expect(parseAuroraElsewhereStops([{ url: FILM, at: 5 }])).toEqual([
            { url: FILM, at: 5 },
        ]);
    });

    it('drops what is not a stop: its address, its time, the other key', () => {
        expect(
            parseAuroraPlayingStopped([
                { url: 'file:///C:/film.mkv', agoMs: 0 },
                { url: FILM, agoMs: -1 },
                { url: FILM, agoMs: Number.NaN },
                { url: FILM, agoMs: Number.POSITIVE_INFINITY },
                { url: FILM, agoMs: '5' },
                { url: FILM, at: 5 },
                { agoMs: 5 },
                FILM,
                null,
                7,
            ])
        ).toEqual([]);
        expect(parseAuroraElsewhereStops([{ url: FILM, agoMs: 5 }])).toEqual(
            []
        );
        for (const value of [undefined, null, FILM, {}, 7]) {
            expect(parseAuroraPlayingStopped(value)).toEqual([]);
            expect(parseAuroraElsewhereStops(value)).toEqual([]);
        }
    });

    it(`reads ${AURORA_PLAYING_MAX_STOPPED} at most`, () => {
        const many = Array.from(
            { length: AURORA_PLAYING_MAX_STOPPED + 5 },
            (_, n) => ({ url: `http://x/movie/u/p/${n}.mp4`, agoMs: n })
        );
        const read = parseAuroraPlayingStopped(many);
        expect(read).toHaveLength(AURORA_PLAYING_MAX_STOPPED);
        expect(read[0].agoMs).toBe(0);
    });
});
