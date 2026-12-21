import {
    getPortalData,
    getSeriesInfo,
    getVodDetails,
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

const track = (language: string) => ({
    index: 1,
    codec_name: 'aac',
    tags: { language },
});

// The background listening (Aurora, C142 a, Hugo, 25 Nov 2026 at 16:22):
// `ecoute` hides a film and a series category for their language, and their
// sheets say French for half of their titles, in one ffprobe track; no other
// account's sheet changes.
it('gives the ecoute hidden titles one audio track, French for half of them', () => {
    const portal = getPortalData('ecoute', 'ecoute');
    expect(
        portal.vodCategories.map((category) => category.category_name)
    ).toEqual(['VOD - ACTION', 'VOD - DOCUMENTAIRE [NL]']);
    expect(
        portal.seriesCategories.map((category) => category.category_name)
    ).toEqual(['SERIES - DRAME', 'SERIES - KRIMI [DE]']);
    const filmAudio = portal.vodStreams.map((film) => {
        const details = getVodDetails('ecoute', 'ecoute', film.stream_id);
        return [
            film.name,
            details && !Array.isArray(details.info) ? details.info.audio : null,
        ] as const;
    });
    expect(filmAudio.slice(4)).toEqual([
        ['NL - De Synthetische Stad', track('dut')],
        ['NL - Les Fantômes du Polder', track('fre')],
        ['NL - Synthetische Dijken', track('dut')],
        ['NL - La Maison Synthétique', track('fre')],
    ]);
    // The shown category's films keep the generators' codec list.
    expect(
        filmAudio.slice(0, 4).every(([, audio]) => Array.isArray(audio))
    ).toBe(true);
    const seriesAudio = portal.seriesItems.map((series) => {
        const info = getSeriesInfo('ecoute', 'ecoute', series.series_id);
        return [
            series.name,
            Object.values(info?.episodes ?? {})
                .flat()
                .map((episode) => episode.info.audio?.tags.language ?? null),
        ] as const;
    });
    expect(seriesAudio.slice(4)).toEqual([
        ['DE - Synthetischer Tatort', ['ger']],
        ['DE - La Brigade Synthétique', ['fre']],
        ['DE - Synthetische Wache', ['ger']],
        ['DE - Les Nuits Synthétiques', ['fre']],
    ]);
    expect(
        seriesAudio
            .slice(0, 4)
            .every(([, languages]) =>
                languages.every((language) => language === null)
            )
    ).toBe(true);
    const minimal = getPortalData('minimal', 'minimal');
    const minimalDetails = getVodDetails(
        'minimal',
        'minimal',
        minimal.vodStreams[0].stream_id
    );
    expect(
        minimalDetails && !Array.isArray(minimalDetails.info)
            ? Array.isArray(minimalDetails.info.audio)
            : null
    ).toBe(true);
});
