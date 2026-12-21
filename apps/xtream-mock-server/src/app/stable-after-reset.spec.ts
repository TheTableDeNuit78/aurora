import {
    getEpgListings,
    getPortalData,
    getSeriesInfo,
    getVodDetails,
    resetAccount,
    resetAll,
} from './data-store.js';

// The real faker does not load under jest (an ES module): a faker whose
// draws, like the real one's, follow one sequence that `seed()` sets, so
// what is drawn depends on what was drawn before.
jest.mock('@faker-js/faker', () => {
    let state = 1;
    const next = () => {
        state = (Math.imul(state, 1103515245) + 12345) >>> 0;
        return state;
    };
    const text = () => `text ${next()}`;
    const day = () => new Date(Date.UTC(2020, 0, 1) + (next() % 2000) * 864e5);
    return {
        faker: {
            seed: (seed: number | number[]) => {
                state = ([] as number[])
                    .concat(seed)
                    .reduce((h, n) => Math.imul(h ^ n, 0x9e3779b1) >>> 0, 7);
            },
            company: { catchPhrase: text, name: text },
            date: { past: day, recent: day },
            location: { country: text },
            lorem: { paragraph: text, sentence: text, words: text },
            music: { genre: text, songName: text },
            number: {
                int: ({
                    min = 0,
                    max = 1000,
                }: {
                    min?: number;
                    max?: number;
                }) => min + (next() % (max - min + 1)),
            },
            person: { fullName: text },
        },
    };
});

// C146 c (Hugo, 27 Nov 2026 at 02:12: « Fais ce que tu peux pour corriger ce
// genre de problème »). Another test resets the shared account while one
// runs: what the account gives back must be the same, whatever was asked
// before. A still clock: `added` counts back from now.
const USER = 'user1';
const PASS = 'pass1';

beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-11-27T03:00:00.000Z') });
    resetAll();
});
afterEach(() => {
    resetAll();
    jest.useRealTimers();
});

describe('the mock server gives an account back the same after a reset (C146 c)', () => {
    it("gives a film the same sheet, even when another film's is asked first", () => {
        const [film, other] = getPortalData(USER, PASS).vodStreams;
        const sheet = getVodDetails(USER, PASS, film.stream_id);

        resetAccount(USER, PASS);
        getPortalData(USER, PASS);
        const otherSheet = getVodDetails(USER, PASS, other.stream_id);
        expect(getVodDetails(USER, PASS, film.stream_id)).toEqual(sheet);
        // Each film still has its own sheet, `tmdb_id` included.
        const tmdb = (details: typeof sheet) =>
            details && !Array.isArray(details.info) ? details.info.tmdb_id : 0;
        expect(tmdb(otherSheet)).not.toBe(tmdb(sheet));
    });

    it('keeps the series sheet the portal has just drawn, when it is the first thing asked', () => {
        const { series_id } = getPortalData(USER, PASS).seriesItems[0];
        resetAll();
        const first = getSeriesInfo(USER, PASS, series_id);

        resetAccount(USER, PASS);
        getPortalData(USER, PASS);
        expect(getSeriesInfo(USER, PASS, series_id)).toEqual(first);
    });

    it('gives the catalogue back with the same ratings and dates', () => {
        const marks = () => {
            const data = getPortalData(USER, PASS);
            return {
                vod: data.vodStreams.map((v) => [v.rating, v.added]),
                live: data.liveStreams.map((l) => [l.rating_imdb, l.added]),
                series: data.seriesItems.map((s) => s.rating),
            };
        };
        const before = marks();
        resetAccount(USER, PASS);
        expect(marks()).toEqual(before);
        // Still spread out, as Math.random drew them: 5.0 to 9.0 has 41 values.
        expect(
            new Set(before.vod.map(([rating]) => rating)).size
        ).toBeGreaterThanOrEqual(35);
    });

    it("gives a channel the same guide, even when another channel's is asked first", () => {
        const [channel, other] = getPortalData(USER, PASS).liveStreams;
        const titles = () =>
            getEpgListings(USER, PASS, channel.stream_id).map((l) => l.title);
        const guide = titles();

        resetAccount(USER, PASS);
        getEpgListings(USER, PASS, other.stream_id);
        expect(titles()).toEqual(guide);
    });
});
