import { RawEpgListing } from './generators/live.generator.js';
import { epgListingsFor } from './epg-listings.js';

// Every draw is named after the seed it follows, so the same titles prove the
// same seed and the same order (the real faker is not loaded by jest here).
jest.mock('@faker-js/faker', () => {
    let seeded = '';
    let drawn = 0;
    const draw = () => `${seeded}#${drawn++}`;
    const fixedDate = new Date('2020-01-01T00:00:00.000Z');
    return {
        faker: {
            seed: jest.fn((value: unknown) => {
                seeded = JSON.stringify(value);
                drawn = 0;
            }),
            company: { catchPhrase: draw, name: draw },
            date: { past: () => fixedDate, recent: () => fixedDate },
            location: { country: draw },
            lorem: { paragraph: draw, sentence: draw, words: draw },
            music: { genre: draw, songName: draw },
            number: { int: ({ min = 0 }: { min?: number }) => min },
            person: { fullName: draw },
        },
    };
});

const HOUR = 60 * 60 * 1000;
const STREAM = 4242;

describe('epgListingsFor', () => {
    afterEach(() => jest.useRealTimers());

    it('draws a guide once and keeps it', () => {
        const kept = new Map<number, RawEpgListing[]>();
        const first = epgListingsFor({ seed: 7 }, kept, STREAM);
        expect(first.length).toBeGreaterThan(0);
        expect(kept.get(STREAM)).toBe(first);
        expect(epgListingsFor({ seed: 7 }, kept, STREAM)).toBe(first);
    });

    it('serves a guide set up front as it is, an empty one included', () => {
        const preset: RawEpgListing[] = [];
        const kept = new Map<number, RawEpgListing[]>([[STREAM, preset]]);
        expect(epgListingsFor({ seed: 7 }, kept, STREAM)).toBe(preset);
    });

    it('lays the clock-aligned guide out at every request and never keeps it', () => {
        const kept = new Map<number, RawEpgListing[]>();
        const scenario = { seed: 7, epgFixture: 'clock-aligned' as const };
        jest.useFakeTimers({ now: new Date(2026, 10, 28, 7, 30) });
        const at0730 = epgListingsFor(scenario, kept, STREAM);
        jest.setSystemTime(new Date(2026, 10, 28, 7, 30).getTime() + HOUR);
        const at0830 = epgListingsFor(scenario, kept, STREAM);
        expect(kept.size).toBe(0);
        const middleOnAir = (listings: RawEpgListing[], nowMs: number) => {
            const onAir = listings.find(
                (l) =>
                    Number(l.start_timestamp) * 1000 <= nowMs &&
                    nowMs < Number(l.stop_timestamp) * 1000
            );
            if (!onAir) throw new Error('no programme on air');
            return (
                ((Number(onAir.start_timestamp) +
                    Number(onAir.stop_timestamp)) /
                    2) *
                1000
            );
        };
        const t0730 = new Date(2026, 10, 28, 7, 30).getTime();
        expect(middleOnAir(at0730, t0730)).toBe(
            new Date(2026, 10, 28, 7, 45).getTime()
        );
        expect(middleOnAir(at0830, t0730 + HOUR)).toBe(
            new Date(2026, 10, 28, 9, 45).getTime()
        );
        expect(at0830.map((l) => l.title)).toEqual(at0730.map((l) => l.title));
    });
});
