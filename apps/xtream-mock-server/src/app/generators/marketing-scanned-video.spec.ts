import {
    buildMarketingPortalFixture,
    buildMarketingVodDetails,
} from './marketing.generator.js';

// The mock server's faker is an ES module jest cannot load here, and the
// account's guide asks it for words: fixed ones, as in
// performance.generator.spec.ts.
jest.mock('@faker-js/faker', () => ({
    faker: {
        seed: jest.fn(),
        company: { name: () => 'Fixture', catchPhrase: () => 'Fixture' },
        lorem: { sentence: () => 'Fixture', paragraph: () => 'Fixture' },
    },
}));

// Idea 5 (CHOISIES.md:25): a film's sheet shows its file's real quality, from
// the provider's scan. The first movie carries one, as panels that run
// ffprobe send it; the others keep the codec alone, in a list, as most
// panels send it — the sheet must show both shapes right.

describe('marketing movie scans', () => {
    // Built in each test (C441 A): built at load, Stryker ties the generator to none.
    let vodStreams: ReturnType<
        typeof buildMarketingPortalFixture
    >['vodStreams'];
    beforeEach(() => {
        ({ vodStreams } = buildMarketingPortalFixture());
    });

    it('gives « Black Harbor » its video stream: a 2.39:1 4K HEVC master at 23.976 frames a second', () => {
        const [first] = vodStreams;
        expect(first.name).toBe('Black Harbor');
        const { info } = buildMarketingVodDetails(first);
        expect(Array.isArray(info) ? null : info.video).toEqual({
            codec_name: 'hevc',
            width: 3840,
            height: 1600,
            avg_frame_rate: '24000/1001',
        });
    });

    it('keeps the codec alone, in a list, for every other movie', () => {
        expect(vodStreams.length).toBeGreaterThan(1);
        for (const stream of vodStreams.slice(1)) {
            const { info } = buildMarketingVodDetails(stream);
            expect(Array.isArray(info) ? null : info.video).toEqual(['H.264']);
        }
    });
});
