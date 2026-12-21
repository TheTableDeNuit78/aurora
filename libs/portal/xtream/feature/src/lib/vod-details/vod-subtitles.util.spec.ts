import {
    vodSubtitleDownloads,
    vodSubtitleLanguages,
} from './vod-subtitles.util';

// Idea 6 (CHOISIES.md:29): the subtitles a provider lists for a film, read as
// the old app read them (client.ts:1155-1170), named in the app's language.

describe('vodSubtitleLanguages', () => {
    it('names the listed languages in the app language, each once, in the provider order', () => {
        const details = {
            movie_data: {
                subtitles: [
                    { language: 'fr', url: 'https://cdn.example/fr.srt' },
                    { language: 'eng', url: 'https://cdn.example/en.vtt' },
                    { language: 'fre', href: 'https://cdn.example/fr2.srt' },
                    { language: 'pt_BR', url: 'https://cdn.example/pt.srt' },
                ],
            },
        };
        expect(vodSubtitleLanguages(details, 'fr')).toEqual({
            names: ['français', 'anglais', 'portugais brésilien'],
        });
        expect(vodSubtitleLanguages(details, 'en')).toEqual({
            names: ['French', 'English', 'Brazilian Portuguese'],
        });
    });

    it('reads info.subtitles when movie_data has none, and keeps a name written out as written', () => {
        expect(
            vodSubtitleLanguages(
                {
                    movie_data: { subtitles: [] },
                    info: {
                        subtitles: [
                            {
                                language: 'German',
                                url: 'https://cdn.example/de.srt',
                            },
                            {
                                language: 'ger',
                                url: 'https://cdn.example/de2.srt',
                            },
                        ],
                    },
                },
                'en'
            )
        ).toEqual({ names: ['German'] });
    });

    it('counts a track without a language, but names nothing for it', () => {
        expect(
            vodSubtitleLanguages(
                {
                    movie_data: {
                        subtitles: [
                            'https://cdn.example/track.srt',
                            {
                                language: 'sub',
                                url: 'https://cdn.example/x.srt',
                            },
                            {
                                language: 'xx',
                                url: 'https://cdn.example/y.srt',
                            },
                        ],
                    },
                },
                'fr'
            )
        ).toEqual({ names: [] });
    });

    it('lists nothing the provider does not offer: no list, empty entries, entries without an address', () => {
        expect(vodSubtitleLanguages(null, 'fr')).toBeNull();
        expect(vodSubtitleLanguages({ info: [] }, 'fr')).toBeNull();
        expect(vodSubtitleLanguages({ movie_data: {} }, 'fr')).toBeNull();
        expect(
            vodSubtitleLanguages(
                {
                    movie_data: {
                        subtitles: [
                            '  ',
                            { language: 'fr' },
                            { language: 'en', url: '' },
                            null,
                        ],
                    },
                },
                'fr'
            )
        ).toBeNull();
    });
});

// 4-14 (F7 and idea 19, Hugo, 9 Dec 2026 at 20:17: « pour les sous titre a
// part fait le faire »): the same tracks, as a download sends them to the PC.
describe('vodSubtitleDownloads', () => {
    it('sends each listed address once, with its language when given, in the provider order', () => {
        expect(
            vodSubtitleDownloads({
                movie_data: {
                    subtitles: [
                        { language: 'fr', url: ' https://cdn.example/fr.srt ' },
                        { language: 'eng', href: 'https://cdn.example/en.vtt' },
                        'https://cdn.example/x.srt',
                        { language: 'fre', url: 'https://cdn.example/fr.srt' },
                        { language: 'de' },
                        null,
                    ],
                },
            })
        ).toEqual([
            { language: 'fr', url: 'https://cdn.example/fr.srt' },
            { language: 'eng', url: 'https://cdn.example/en.vtt' },
            { language: null, url: 'https://cdn.example/x.srt' },
        ]);
    });

    it('reads info.subtitles like the sheet, and sends nothing when none has an address', () => {
        expect(
            vodSubtitleDownloads({
                info: {
                    subtitles: [{ language: 'it', url: 'https://a/it.srt' }],
                },
            })
        ).toEqual([{ language: 'it', url: 'https://a/it.srt' }]);
        expect(
            vodSubtitleDownloads({
                movie_data: { subtitles: [{ language: 'fr' }] },
            })
        ).toEqual([]);
        expect(vodSubtitleDownloads(null)).toEqual([]);
    });
});
