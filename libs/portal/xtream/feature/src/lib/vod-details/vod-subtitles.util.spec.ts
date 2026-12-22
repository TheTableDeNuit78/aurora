import { vodSubtitleLanguages } from './vod-subtitles.util';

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
