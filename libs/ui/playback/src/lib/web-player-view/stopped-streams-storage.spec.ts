import {
    MAX_STOPPED_STREAMS,
    pageLoadedAgain,
    readStoppedStreams,
    STOPPED_STREAMS_KEPT_MS,
    STOPPED_STREAMS_KEY,
    writeStoppedStreams,
} from './stopped-streams-storage';

describe('the streams this app let go, on disk (C319 b)', () => {
    const NOW = 50_000_000;
    const FILM = 'http://x/movie/u/p/1.mp4';
    const CHANNEL = 'http://x/live/u/p/2.ts';
    const stored = () =>
        JSON.parse(localStorage.getItem(STOPPED_STREAMS_KEY) ?? 'null');

    beforeEach(() => {
        localStorage.clear();
        sessionStorage.clear();
    });
    afterEach(() => {
        jest.restoreAllMocks();
        localStorage.clear();
        sessionStorage.clear();
    });

    it('reads what it wrote, the oldest stop first, one entry per stop', () => {
        writeStoppedStreams(
            [
                { url: FILM, at: NOW - 1_000, download: 'ended' },
                { url: CHANNEL, at: NOW - 3_000 },
                { url: FILM, at: NOW, download: 'running' },
            ],
            NOW
        );
        const kept = [
            { url: CHANNEL, at: NOW - 3_000 },
            { url: FILM, at: NOW - 1_000, download: 'ended' },
            { url: FILM, at: NOW, download: 'running' },
        ];
        expect(stored()).toEqual(kept);
        expect(readStoppedStreams(NOW + 60_000)).toEqual(kept);
    });

    it('leaves what is older than the time kept, when writing and when reading', () => {
        writeStoppedStreams(
            [
                { url: FILM, at: NOW - STOPPED_STREAMS_KEPT_MS },
                { url: CHANNEL, at: NOW - STOPPED_STREAMS_KEPT_MS + 1 },
            ],
            NOW
        );
        expect(stored()).toEqual([
            { url: CHANNEL, at: NOW - STOPPED_STREAMS_KEPT_MS + 1 },
        ]);
        expect(readStoppedStreams(NOW)).toEqual([
            { url: CHANNEL, at: NOW - STOPPED_STREAMS_KEPT_MS + 1 },
        ]);
        expect(readStoppedStreams(NOW + 1)).toEqual([]);

        // What another version of the app left there is sorted the same way.
        localStorage.setItem(
            STOPPED_STREAMS_KEY,
            JSON.stringify([
                { url: FILM, at: NOW - STOPPED_STREAMS_KEPT_MS - 5 },
                { url: CHANNEL, at: NOW - 5 },
            ])
        );
        expect(readStoppedStreams(NOW)).toEqual([
            { url: CHANNEL, at: NOW - 5 },
        ]);
    });

    it('keeps the newest stops only, never more than its bound', () => {
        // Written newest first: the bound drops the oldest, not the last ones.
        const many = Array.from(
            { length: MAX_STOPPED_STREAMS + 50 },
            (_, i) => ({ url: `http://x/live/u/p/${i}.ts`, at: NOW - i })
        );
        writeStoppedStreams(many, NOW);
        const newest = many.slice(0, MAX_STOPPED_STREAMS).reverse();
        expect(stored()).toHaveLength(MAX_STOPPED_STREAMS);
        expect(stored()).toEqual(newest);

        localStorage.setItem(STOPPED_STREAMS_KEY, JSON.stringify(many));
        expect(readStoppedStreams(NOW)).toEqual(newest);
    });

    it('empties its key when nothing is left to keep', () => {
        writeStoppedStreams([{ url: FILM, at: NOW }], NOW);
        expect(localStorage.getItem(STOPPED_STREAMS_KEY)).not.toBeNull();
        writeStoppedStreams([], NOW);
        expect(localStorage.getItem(STOPPED_STREAMS_KEY)).toBeNull();
        expect(readStoppedStreams(NOW)).toEqual([]);
    });

    it('ignores what it cannot read, without an error', () => {
        localStorage.setItem(STOPPED_STREAMS_KEY, '{not json');
        expect(readStoppedStreams(NOW)).toEqual([]);

        localStorage.setItem(
            STOPPED_STREAMS_KEY,
            JSON.stringify({ url: FILM, at: NOW })
        );
        expect(readStoppedStreams(NOW)).toEqual([]);

        localStorage.setItem(
            STOPPED_STREAMS_KEY,
            JSON.stringify([
                null,
                3,
                FILM,
                [FILM, NOW],
                { url: '', at: NOW },
                { url: FILM },
                { at: NOW },
                { url: 7, at: NOW },
                { url: FILM, at: String(NOW) },
                { url: FILM, at: null },
                // The stop is known, whatever this says of it.
                { url: CHANNEL, at: NOW - 1, download: 'lost' },
            ])
        );
        expect(readStoppedStreams(NOW)).toEqual([
            { url: CHANNEL, at: NOW - 1 },
        ]);

        // JSON reads 1e999 as Infinity: not a time.
        localStorage.setItem(
            STOPPED_STREAMS_KEY,
            `[{"url":"${FILM}","at":1e999},{"url":"${FILM}","at":-1e999}]`
        );
        expect(readStoppedStreams(NOW)).toEqual([]);

        writeStoppedStreams(
            [
                { url: FILM, at: Number.NaN },
                { url: '', at: NOW },
            ],
            NOW
        );
        expect(localStorage.getItem(STOPPED_STREAMS_KEY)).toBeNull();
    });

    it('works without a store: nothing read, nothing thrown', () => {
        localStorage.setItem(
            STOPPED_STREAMS_KEY,
            JSON.stringify([{ url: FILM, at: NOW }])
        );
        expect(readStoppedStreams(NOW, null)).toEqual([]);
        expect(() =>
            writeStoppedStreams([{ url: CHANNEL, at: NOW }], NOW, null)
        ).not.toThrow();
        // The page's own store was left alone.
        expect(stored()).toEqual([{ url: FILM, at: NOW }]);
    });

    it('a store that refuses (full, disabled) reads as empty, without an error', () => {
        const setItem = jest
            .spyOn(Storage.prototype, 'setItem')
            .mockImplementation(() => {
                throw new Error('quota');
            });
        const removeItem = jest
            .spyOn(Storage.prototype, 'removeItem')
            .mockImplementation(() => {
                throw new Error('denied');
            });
        expect(() =>
            writeStoppedStreams([{ url: FILM, at: NOW }], NOW)
        ).not.toThrow();
        expect(() => writeStoppedStreams([], NOW)).not.toThrow();
        expect(setItem).toHaveBeenCalledTimes(1);
        expect(removeItem).toHaveBeenCalledTimes(1);

        jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('denied');
        });
        expect(readStoppedStreams(NOW)).toEqual([]);
        expect(pageLoadedAgain()).toBe(false);
    });

    it('tells the page loaded again in its window from an app just opened', () => {
        expect(pageLoadedAgain()).toBe(false);
        expect(pageLoadedAgain()).toBe(true);
        // The window closed with the app: the next one knows nothing.
        sessionStorage.clear();
        expect(pageLoadedAgain()).toBe(false);
    });

    it('brings a time in the future (the clock went back) to now, never later', () => {
        localStorage.setItem(
            STOPPED_STREAMS_KEY,
            JSON.stringify([{ url: FILM, at: NOW + 24 * 60 * 60_000 }])
        );
        const read = readStoppedStreams(NOW);
        expect(read).toEqual([{ url: FILM, at: NOW }]);

        writeStoppedStreams([{ url: CHANNEL, at: NOW + 60_000 }], NOW);
        expect(stored()).toEqual([{ url: CHANNEL, at: NOW }]);
        expect(readStoppedStreams(NOW + STOPPED_STREAMS_KEPT_MS)).toEqual([]);
    });
});
