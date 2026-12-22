import {
    buildMarketingPortalFixture,
    buildMarketingVodDetails,
} from './marketing.generator.js';

// The mock server's faker is an ES module jest cannot load here (as in
// marketing-scanned-video.spec.ts).
jest.mock('@faker-js/faker', () => ({
    faker: {
        seed: jest.fn(),
        company: { name: () => 'Fixture', catchPhrase: () => 'Fixture' },
        lorem: { sentence: () => 'Fixture', paragraph: () => 'Fixture' },
    },
}));

// Idea 6 (CHOISIES.md:29): a film's sheet says which subtitles its provider
// lists. One movie lists two — the second of « Black Harbor »'s category,
// the card next to it — as panels send them (`movie_data.subtitles`, each
// with its language and its address); « Black Harbor » keeps its sheet as it
// was, and every other movie lists none.

describe('marketing movie subtitles', () => {
    // Built in each test (C441 A): built at load, Stryker ties the generator to none.
    let vodStreams: ReturnType<
        typeof buildMarketingPortalFixture
    >['vodStreams'];
    let subtitled: (typeof vodStreams)[number];
    beforeEach(() => {
        ({ vodStreams } = buildMarketingPortalFixture());
        const [harbor] = vodStreams;
        subtitled = vodStreams.filter(
            (stream) => stream.category_id === harbor.category_id
        )[1];
    });

    it('lists French and English subtitles for the second movie of Black Harbor’s category', () => {
        expect(subtitled).toBeDefined();
        expect(subtitled.name).not.toBe('Black Harbor');
        const { movie_data } = buildMarketingVodDetails(subtitled);
        // 4-14: on this server itself (subtitle-fixtures.ts), so a download
        // fetches them without Internet.
        expect(movie_data?.subtitles).toEqual([
            {
                language: 'fr',
                url: expect.stringMatching(
                    /^http:\/\/localhost:\d+\/subtitles\/[a-z0-9-]+\.fr\.srt$/
                ),
            },
            {
                language: 'en',
                url: expect.stringMatching(
                    /^http:\/\/localhost:\d+\/subtitles\/[a-z0-9-]+\.en\.srt$/
                ),
            },
        ]);
    });

    it('lists none for every other movie', () => {
        for (const stream of vodStreams) {
            if (stream.stream_id === subtitled.stream_id) continue;
            const { movie_data } = buildMarketingVodDetails(stream);
            expect(movie_data?.subtitles).toBeUndefined();
        }
    });
});
