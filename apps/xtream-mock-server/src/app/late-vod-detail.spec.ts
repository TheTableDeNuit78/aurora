import {
    getPortalData,
    getVodDetails,
    resetAccount,
    resetAll,
} from './data-store.js';

// The same fixed faker as server.spec.ts: only the fixture's own names vary.
jest.mock('@faker-js/faker', () => {
    const fixedDate = new Date('2020-01-01T00:00:00.000Z');
    const fixedText = 'Fixture value';
    return {
        faker: {
            seed: jest.fn(),
            company: {
                catchPhrase: () => fixedText,
                name: () => fixedText,
            },
            date: {
                past: () => fixedDate,
                recent: () => fixedDate,
            },
            location: { country: () => fixedText },
            lorem: {
                paragraph: () => fixedText,
                sentence: () => fixedText,
                words: () => fixedText,
            },
            music: {
                genre: () => fixedText,
                songName: () => fixedText,
            },
            number: {
                int: ({ min = 0 }: { min?: number }) => min,
            },
            person: { fullName: () => fixedText },
        },
    };
});

afterEach(() => resetAll());

const hasSheet = (details: ReturnType<typeof getVodDetails>) =>
    Boolean(details && !Array.isArray(details.info) && details.info.name);

// Aurora, C139 a (Hugo, 25 Nov 2026 at 15:52): « Réessayer » on a film sheet
// asks the provider again. `tardif` answers each film's first request
// without a sheet and the next ones with its detail.
describe('the tardif account (empty-then-full)', () => {
    it("answers a film's first request without a sheet, the next with its detail", () => {
        const [first, second] = getPortalData('tardif', 'tardif').vodStreams;

        expect(getVodDetails('tardif', 'tardif', first.stream_id)).toEqual({
            info: [],
        });
        const late = getVodDetails('tardif', 'tardif', first.stream_id);
        expect(hasSheet(late)).toBe(true);
        expect(getVodDetails('tardif', 'tardif', first.stream_id)).toBe(late);
        // Each film has its own first answer.
        expect(getVodDetails('tardif', 'tardif', second.stream_id)).toEqual({
            info: [],
        });
    });

    it('starts over after a reset of the account or of the server', () => {
        const [film] = getPortalData('tardif', 'tardif').vodStreams;
        getVodDetails('tardif', 'tardif', film.stream_id);
        expect(
            hasSheet(getVodDetails('tardif', 'tardif', film.stream_id))
        ).toBe(true);

        resetAccount('tardif', 'tardif');
        expect(getVodDetails('tardif', 'tardif', film.stream_id)).toEqual({
            info: [],
        });
        resetAll();
        expect(getVodDetails('tardif', 'tardif', film.stream_id)).toEqual({
            info: [],
        });
    });

    it('leaves emptyvod empty and other accounts full from the first request', () => {
        const [empty] = getPortalData('emptyvod', 'emptyvod').vodStreams;
        getVodDetails('emptyvod', 'emptyvod', empty.stream_id);
        expect(getVodDetails('emptyvod', 'emptyvod', empty.stream_id)).toEqual({
            info: [],
        });
        const [film] = getPortalData('nouveau', 'nouveau').vodStreams;
        expect(
            hasSheet(getVodDetails('nouveau', 'nouveau', film.stream_id))
        ).toBe(true);
    });

    it('answers no detail for a film the account does not have', () => {
        expect(getVodDetails('tardif', 'tardif', 987654321)).toBeNull();
    });
});
