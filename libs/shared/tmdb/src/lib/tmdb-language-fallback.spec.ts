import {
    detailsFallbackLanguage,
    fillDetailsFromFallback,
    fillSeasonFromFallback,
    seasonNeedsTextFallback,
    videoLanguages,
    withShownVideos,
} from './tmdb-language-fallback';
import { TmdbSeasonDetails } from './tmdb.types';

const trailer = { site: 'YouTube', key: 'abc123', type: 'Trailer' };
const videos = { results: [trailer] };

describe('detailsFallbackLanguage', () => {
    it('returns the original language when the overview is empty', () => {
        expect(
            detailsFallbackLanguage(
                { id: 1, overview: '', original_language: 'ru', videos },
                'en-US'
            )
        ).toBe('ru');
    });

    it('returns the original language when the trailer is missing', () => {
        // Overview present, but TMDB filtered out the Russian-only trailer
        expect(
            detailsFallbackLanguage(
                { id: 1, overview: 'Plot', original_language: 'ru' },
                'en-US'
            )
        ).toBe('ru');
    });

    it('returns null when both overview and trailer are present', () => {
        expect(
            detailsFallbackLanguage(
                { id: 1, overview: 'Plot', original_language: 'ru', videos },
                'en-US'
            )
        ).toBeNull();
    });

    it('returns null when already fetching in the original language', () => {
        expect(
            detailsFallbackLanguage(
                { id: 1, overview: '', original_language: 'ru' },
                'ru-RU'
            )
        ).toBeNull();
    });

    it('returns null without an original language', () => {
        expect(detailsFallbackLanguage({ id: 1 }, 'en-US')).toBeNull();
    });
});

describe('the trailers of both languages in one page (5-TMDB-UNE-SEULE-DEMANDE-F6)', () => {
    const video = (iso_639_1: string, type = 'Trailer') => ({
        site: 'YouTube',
        key: `${iso_639_1}-${type}`,
        type,
        iso_639_1,
    });
    const page = (original_language: string, results = [video('en')]) => ({
        id: 1,
        overview: 'Résumé',
        original_language,
        videos: { results },
    });
    const shown = (details: ReturnType<typeof page>) => {
        const read = withShownVideos(details, 'fr-FR');
        return {
            keys: read.videos?.results?.map(({ key }) => key),
            asksAgain: detailsFallbackLanguage(read, 'fr-FR'),
        };
    };

    // 5-TMDB-ENCORE-DEUX-DEMANDES-F1: TMDB reads five, and drops the others.
    it.each([
        ['fr-FR', 'fr,en,ja,ko,es'],
        ['en-US', 'en,fr,ja,ko,es'],
        ['de-DE', 'de,en,fr,ja,ko'],
    ])('asks "%s" for five languages, its own first: %s', (app, asked) => {
        expect(videoLanguages(app)).toBe(asked);
    });

    it('keeps the ones in the app language when a trailer is among them', () => {
        expect(
            shown(page('en', [video('en'), video('fr', 'Clip'), video('fr')]))
        ).toEqual({ keys: ['fr-Clip', 'fr-Trailer'], asksAgain: null });
    });

    it('shows the original language without a trailer in the app one, never a third', () => {
        expect(
            shown(page('ko', [video('en'), video('fr', 'Clip'), video('ko')]))
        ).toEqual({ keys: ['ko-Trailer'], asksAgain: null });
    });

    it('asks no second page for a trailer neither language has', () => {
        expect(shown(page('ko', [video('en'), video('fr', 'Clip')]))).toEqual({
            keys: ['fr-Clip'],
            asksAgain: null,
        });
    });

    it('asks a language the page did not bring, and a page kept before', () => {
        expect(shown(page('ka'))).toEqual({ keys: [], asksAgain: 'ka' });
        expect(detailsFallbackLanguage(page('en', []), 'fr-FR')).toBe('en');
    });

    it('still asks for a missing overview, and leaves a page without videos alone', () => {
        const untold = { ...page('en'), overview: '' };
        expect(shown(untold).asksAgain).toBe('en');
        const bare = { id: 1, original_language: 'en' };
        expect(withShownVideos(bare, 'fr-FR')).toBe(bare);
    });
});

describe('fillDetailsFromFallback', () => {
    it('fills only the missing overview', () => {
        const merged = fillDetailsFromFallback(
            { id: 1, overview: '', original_language: 'ru', videos },
            { id: 1, overview: 'Русское описание', videos }
        );
        expect(merged.overview).toBe('Русское описание');
        expect(merged.original_language).toBe('ru');
        // Said, for the provider's own text to go first (DEFAUT-RESUME-LANGUE).
        expect(merged.aurora_original_overview).toBe(true);
    });

    it('keeps an existing overview', () => {
        const merged = fillDetailsFromFallback(
            { id: 1, overview: 'English plot', videos },
            { id: 1, overview: 'Русское описание', videos }
        );
        expect(merged.overview).toBe('English plot');
        expect(merged).not.toHaveProperty('aurora_original_overview');
    });

    it('fills both overview and trailer when the primary payload has neither', () => {
        const merged = fillDetailsFromFallback(
            { id: 1, overview: '', original_language: 'ru' },
            { id: 1, overview: 'Русское описание', videos }
        );
        expect(merged.overview).toBe('Русское описание');
        expect(merged.videos?.results?.[0].key).toBe('abc123');
    });

    it('fills the trailer when the primary payload has none', () => {
        const merged = fillDetailsFromFallback(
            { id: 1, overview: 'English plot' },
            { id: 1, overview: 'Русское описание', videos }
        );
        // overview kept (present), trailer pulled from the fallback
        expect(merged.overview).toBe('English plot');
        expect(merged.videos?.results?.[0].key).toBe('abc123');
    });

    it('keeps an existing trailer', () => {
        const own = {
            results: [{ site: 'YouTube', key: 'own', type: 'Trailer' }],
        };
        const merged = fillDetailsFromFallback(
            { id: 1, overview: 'Plot', videos: own },
            { id: 1, overview: 'x', videos }
        );
        expect(merged.videos?.results?.[0].key).toBe('own');
    });

    it('does not treat a non-YouTube video as a usable trailer', () => {
        const vimeo = {
            results: [{ site: 'Vimeo', key: 'v', type: 'Trailer' }],
        };
        const merged = fillDetailsFromFallback(
            { id: 1, overview: 'Plot', videos: vimeo },
            { id: 1, overview: 'x', videos }
        );
        expect(merged.videos?.results?.[0].key).toBe('abc123');
    });
});

describe('season fallback', () => {
    const emptySeason: TmdbSeasonDetails = {
        season_number: 1,
        overview: '',
        episodes: [
            { episode_number: 1, name: 'Episode 1', overview: '' },
            { episode_number: 2, name: '', overview: ' ' },
        ],
    };

    const russianSeason: TmdbSeasonDetails = {
        season_number: 1,
        overview: 'Описание сезона',
        episodes: [
            { episode_number: 1, name: 'Эпизод 1', overview: 'Текст 1' },
            { episode_number: 2, name: 'Эпизод 2', overview: 'Текст 2' },
        ],
    };

    it('detects seasons without any usable text', () => {
        expect(seasonNeedsTextFallback(emptySeason)).toBe(true);
        expect(seasonNeedsTextFallback(russianSeason)).toBe(false);
        expect(
            seasonNeedsTextFallback({
                overview: '',
                episodes: [
                    { episode_number: 1, name: 'Ep 1', overview: 'Text' },
                ],
            })
        ).toBe(false);
    });

    it('triggers when episode overviews exist but ALL names are empty', () => {
        expect(
            seasonNeedsTextFallback({
                overview: 'Season text',
                episodes: [
                    { episode_number: 1, name: '', overview: 'Text 1' },
                    { episode_number: 2, name: ' ', overview: 'Text 2' },
                ],
            })
        ).toBe(true);
    });

    it('fills missing season overview and episode texts by number', () => {
        const merged = fillSeasonFromFallback(emptySeason, russianSeason);
        expect(merged.overview).toBe('Описание сезона');
        expect(merged.episodes?.[0].overview).toBe('Текст 1');
        // Existing (non-empty) names stay in the app language
        expect(merged.episodes?.[0].name).toBe('Episode 1');
        expect(merged.episodes?.[1].name).toBe('Эпизод 2');
        const said = (season: TmdbSeasonDetails) =>
            season.episodes?.map((episode) => episode.aurora_original_overview);
        expect(said(merged)).toEqual([true, true]);
        expect(
            said(fillSeasonFromFallback(russianSeason, russianSeason))
        ).toEqual([undefined, undefined]);
        // No text there either: nothing said of a text that is not shown.
        expect(said(fillSeasonFromFallback(emptySeason, emptySeason))).toEqual([
            undefined,
            undefined,
        ]);
    });

    it('is a no-op without a fallback payload', () => {
        expect(fillSeasonFromFallback(emptySeason, null)).toBe(emptySeason);
    });
});
