import { XtreamSerieInfo, XtreamVodInfo } from '@iptvnator/shared/interfaces';
import { mergeSerieInfoWithTmdb, mergeVodInfoWithTmdb } from './tmdb-merge';
import { TmdbMovieDetails, TmdbTvDetails } from './tmdb.types';

function providerVodInfo(
    overrides: Partial<XtreamVodInfo> = {}
): XtreamVodInfo {
    return {
        kinopoisk_url: '',
        tmdb_id: '',
        name: 'The Matrix',
        o_name: 'The Matrix',
        cover_big: 'http://provider/poster-big.jpg',
        movie_image: 'http://provider/poster.jpg',
        releasedate: '1999-03-31',
        episode_run_time: 0,
        youtube_trailer: 'provider-trailer',
        director: 'Provider Director',
        actors: 'Provider Actor',
        cast: 'Provider Actor',
        description: 'Provider description',
        plot: 'Provider plot',
        age: '',
        mpaa_rating: 'R',
        rating_count_kinopoisk: 0,
        country: 'USA',
        genre: 'Action',
        backdrop_path: ['http://provider/backdrop.jpg'],
        duration_secs: 8160,
        duration: '02:16:00',
        video: [],
        audio: [],
        bitrate: 0,
        rating: 7,
        ...overrides,
    };
}

const tmdbMovie: TmdbMovieDetails = {
    id: 603,
    title: 'The Matrix',
    overview: 'TMDB overview',
    genres: [
        { id: 28, name: 'Action' },
        { id: 878, name: 'Science Fiction' },
    ],
    release_date: '1999-03-31',
    runtime: 136,
    vote_average: 8.22,
    vote_count: 26000,
    poster_path: '/matrix-poster.jpg',
    backdrop_path: '/matrix-backdrop.jpg',
    production_countries: [{ iso_3166_1: 'US', name: 'United States' }],
    origin_country: ['US'],
    credits: {
        cast: [
            {
                name: 'Keanu Reeves',
                order: 0,
                character: 'Neo',
                profile_path: '/keanu.jpg',
            },
            { name: 'Laurence Fishburne', order: 1, profile_path: null },
        ],
        crew: [
            {
                id: 9339,
                name: 'Lana Wachowski',
                job: 'Director',
                profile_path: '/lana.jpg',
            },
            { id: 9340, name: 'Lilly Wachowski', job: 'Director' },
            // Duplicate crew row TMDB sometimes returns — must be deduped
            { id: 9339, name: 'Lana Wachowski', job: 'Director' },
            { name: 'Someone Else', job: 'Producer' },
        ],
    },
    videos: {
        results: [
            { key: 'fan-clip', site: 'YouTube', type: 'Clip' },
            {
                key: 'official-trailer',
                site: 'YouTube',
                type: 'Trailer',
                official: true,
            },
            { key: 'vimeo-trailer', site: 'Vimeo', type: 'Trailer' },
        ],
    },
    recommendations: {
        results: [
            {
                id: 604,
                title: 'The Matrix Reloaded',
                release_date: '2003-05-15',
                poster_path: '/reloaded.jpg',
            },
            { id: 605, title: 'The Matrix Revolutions' },
        ],
    },
};

describe('mergeVodInfoWithTmdb', () => {
    it('prefers TMDB editorial fields when present', () => {
        const merged = mergeVodInfoWithTmdb(providerVodInfo(), tmdbMovie);

        expect(merged.plot).toBe('TMDB overview');
        expect(merged.description).toBe('TMDB overview');
        expect(merged.cast).toBe('Keanu Reeves, Laurence Fishburne');
        expect(merged.actors).toBe('Keanu Reeves, Laurence Fishburne');
        expect(merged.director).toBe(
            'Lana Wachowski, Lilly Wachowski, Lana Wachowski'
        );
        expect(merged.tmdb_directors).toEqual([
            {
                name: 'Lana Wachowski',
                profileUrl: 'https://image.tmdb.org/t/p/w185/lana.jpg',
                tmdbPersonId: 9339,
            },
            {
                name: 'Lilly Wachowski',
                profileUrl: null,
                tmdbPersonId: 9340,
            },
        ]);
        expect(merged.genre).toBe('Action, Science Fiction');
        // C145 d4: the rating is the one field the provider keeps first.
        expect(merged.rating).toBe(7);
        expect(merged.tmdb_id).toBe(603);
        expect(merged.movie_image).toBe(
            'https://image.tmdb.org/t/p/w500/matrix-poster.jpg'
        );
        expect(merged.backdrop_path[0]).toBe(
            'https://image.tmdb.org/t/p/w1280/matrix-backdrop.jpg'
        );
        expect(merged.backdrop_path).toContain('http://provider/backdrop.jpg');
        expect(merged.tmdb_cast).toEqual([
            {
                name: 'Keanu Reeves',
                character: 'Neo',
                profileUrl: 'https://image.tmdb.org/t/p/w185/keanu.jpg',
            },
            { name: 'Laurence Fishburne', profileUrl: null },
        ]);
    });

    it('prefers the official YouTube trailer', () => {
        const merged = mergeVodInfoWithTmdb(providerVodInfo(), tmdbMovie);
        expect(merged.youtube_trailer).toBe('official-trailer');
    });

    it('keeps the provider trailer when TMDB has no usable video', () => {
        const merged = mergeVodInfoWithTmdb(providerVodInfo(), {
            ...tmdbMovie,
            videos: { results: [{ key: 'x', site: 'Vimeo', type: 'Trailer' }] },
        });
        expect(merged.youtube_trailer).toBe('provider-trailer');
    });

    it('attaches recommendations with year and poster', () => {
        const merged = mergeVodInfoWithTmdb(providerVodInfo(), tmdbMovie);
        expect(merged.tmdb_recommendations).toEqual([
            {
                tmdbId: 604,
                title: 'The Matrix Reloaded',
                year: 2003,
                posterUrl: 'https://image.tmdb.org/t/p/w500/reloaded.jpg',
            },
            {
                tmdbId: 605,
                title: 'The Matrix Revolutions',
                year: null,
                posterUrl: null,
            },
        ]);
    });

    // Idea 20 (CHOISIES.md:94): the saga « Saga — … » under the sheet is
    // read from `belongs_to_collection`, which `/movie/{id}` always carries.
    it('keeps the saga TMDB puts the film in, and drops it when TMDB says none', () => {
        const merged = mergeVodInfoWithTmdb(providerVodInfo(), {
            ...tmdbMovie,
            belongs_to_collection: {
                id: 2344,
                name: ' Matrix - Saga ',
                poster_path: '/saga.jpg',
                backdrop_path: null,
            },
        });
        expect(merged.tmdb_collection).toEqual({
            id: 2344,
            name: 'Matrix - Saga',
        });

        // Matched again to a film outside any saga: the old one goes.
        expect(
            mergeVodInfoWithTmdb(merged, {
                ...tmdbMovie,
                belongs_to_collection: null,
            }).tmdb_collection
        ).toBeUndefined();
        expect(
            mergeVodInfoWithTmdb(providerVodInfo(), {
                ...tmdbMovie,
                belongs_to_collection: { id: 2344 },
            }).tmdb_collection
        ).toEqual({ id: 2344 });
        expect(
            mergeVodInfoWithTmdb(providerVodInfo(), {
                ...tmdbMovie,
                belongs_to_collection: { id: 0, name: 'Broken' },
            }).tmdb_collection
        ).toBeUndefined();
    });

    it('keeps provider values when TMDB fields are missing', () => {
        const sparse: TmdbMovieDetails = { id: 603 };
        const info = providerVodInfo();
        const merged = mergeVodInfoWithTmdb(info, sparse);

        expect(merged.plot).toBe('Provider plot');
        expect(merged.cast).toBe('Provider Actor');
        expect(merged.director).toBe('Provider Director');
        expect(merged.genre).toBe('Action');
        expect(merged.rating).toBe(7);
        expect(merged.movie_image).toBe('http://provider/poster.jpg');
        expect(merged.tmdb_cast).toBeUndefined();
        expect(merged.backdrop_path).toEqual(['http://provider/backdrop.jpg']);
    });

    // DEFAUT-RESUME-LANGUE: the title's own language hid a French text.
    it("keeps the provider's overview ahead of one TMDB has in the title's own language only", () => {
        const original = {
            ...tmdbMovie,
            aurora_original_overview: true as const,
        };
        const read = (overrides: Partial<XtreamVodInfo>) => {
            const { plot, description } = mergeVodInfoWithTmdb(
                providerVodInfo(overrides),
                original
            );
            return [plot, description];
        };
        expect(read({})).toEqual(['Provider plot', 'Provider description']);
        expect(read({ description: '' })).toEqual([
            'Provider plot',
            'Provider plot',
        ]);
        expect(read({ plot: ' ' })).toEqual([
            'Provider description',
            'Provider description',
        ]);
        // Nothing to read there: TMDB's, whatever its language.
        expect(read({ plot: 'N/A', description: 'http://p/x.jpg' })).toEqual([
            'TMDB overview',
            'TMDB overview',
        ]);
    });

    it('ignores TMDB rating without votes', () => {
        const unrated: TmdbMovieDetails = {
            id: 603,
            vote_average: 5,
            vote_count: 0,
        };
        const merged = mergeVodInfoWithTmdb(providerVodInfo(), unrated);
        expect(merged.rating).toBe(7);
    });

    // C145 d4 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
    // ect »): the provider's rating first, the one its card shows — Heart of
    // the Beast went 7.3 → ★ 7.7 when TMDB came — and TMDB's only where the
    // provider gives none.
    it("keeps the provider's lone `rating` ahead of TMDB's, in the displayed rating_imdb too", () => {
        // Hugo's provider: `rating` alone, `rating_imdb` empty (S1-11).
        const merged = mergeVodInfoWithTmdb(
            providerVodInfo({ rating: '7.3', rating_imdb: '' }),
            tmdbMovie
        );
        expect(merged.rating).toBe('7.3');
        expect(merged.rating_imdb).toBe('7.3');
    });

    it("keeps the provider's rating_imdb ahead of its rating and of TMDB's", () => {
        const merged = mergeVodInfoWithTmdb(
            providerVodInfo({ rating: '6.1', rating_imdb: '7.9' }),
            tmdbMovie
        );
        expect(merged.rating_imdb).toBe('7.9');
        expect(merged.rating).toBe('6.1');
    });

    it("takes TMDB's rating where the provider gives none: blank, « N/A », « - » or 0", () => {
        const none: Partial<XtreamVodInfo>[] = [
            { rating: '', rating_imdb: '' },
            { rating: 0, rating_imdb: '0' },
            { rating: '0.0', rating_imdb: undefined },
            { rating: 'N/A', rating_imdb: ' - ' },
        ];
        for (const overrides of none) {
            const merged = mergeVodInfoWithTmdb(
                providerVodInfo(overrides),
                tmdbMovie
            );
            expect({ overrides, rating: merged.rating }).toEqual({
                overrides,
                rating: 8.2,
            });
            expect({ overrides, imdb: merged.rating_imdb }).toEqual({
                overrides,
                imdb: '8.2',
            });
        }
    });

    it('merged again, a TMDB rating it filled stays the same', () => {
        const once = mergeVodInfoWithTmdb(
            providerVodInfo({ rating: '', rating_imdb: '' }),
            tmdbMovie
        );
        const twice = mergeVodInfoWithTmdb(once, tmdbMovie);
        expect(twice.rating_imdb).toBe('8.2');
        expect(twice.rating).toBe(8.2);
    });

    it('fills missing provider release date and country', () => {
        const info = providerVodInfo({ releasedate: '', country: '' });
        const merged = mergeVodInfoWithTmdb(info, tmdbMovie);
        expect(merged.releasedate).toBe('1999-03-31');
        expect(merged.country).toBe('United States');
    });

    it('marks a release date it supplied itself', () => {
        // The substitution above is silent, so afterwards nothing can tell who
        // stated the date. Consumers that record it as a PROVIDER fact
        // (`content.release_year`, `trustedReleaseYear`) read this marker.
        const merged = mergeVodInfoWithTmdb(
            providerVodInfo({ releasedate: '' }),
            tmdbMovie
        );
        expect(merged.tmdb_supplied_release_date).toBe(true);
    });

    it('leaves the marker off when the provider stated the date', () => {
        const merged = mergeVodInfoWithTmdb(providerVodInfo(), tmdbMovie);
        expect(merged.tmdb_supplied_release_date).toBeUndefined();
    });

    it('emits structured genre and country facets for the sheet chips', () => {
        const merged = mergeVodInfoWithTmdb(providerVodInfo(), tmdbMovie);

        expect(merged.tmdb_genres).toEqual([
            { id: 28, name: 'Action' },
            { id: 878, name: 'Science Fiction' },
        ]);
        expect(merged.tmdb_countries).toEqual([
            { code: 'US', name: 'United States' },
        ]);
    });

    it('keeps country facets to the origin countries', () => {
        // A co-production lists every partner in production_countries; the
        // sheet names where the title comes from, so "Canada" stays out
        const merged = mergeVodInfoWithTmdb(providerVodInfo(), {
            id: 476299,
            origin_country: ['FR'],
            production_countries: [
                { iso_3166_1: 'CA', name: 'Canada' },
                { iso_3166_1: 'FR', name: 'France' },
            ],
        });

        expect(merged.tmdb_countries).toEqual([{ code: 'FR', name: 'France' }]);
    });

    it('drops an origin country TMDB does not name', () => {
        const merged = mergeVodInfoWithTmdb(providerVodInfo(), {
            id: 603,
            origin_country: ['US', 'XX'],
            production_countries: [{ iso_3166_1: 'US', name: 'United States' }],
        });

        expect(merged.tmdb_countries).toEqual([
            { code: 'US', name: 'United States' },
        ]);
    });

    it('omits facet fields when TMDB states none', () => {
        const merged = mergeVodInfoWithTmdb(providerVodInfo(), { id: 603 });

        expect(merged.tmdb_genres).toBeUndefined();
        expect(merged.tmdb_countries).toBeUndefined();
    });

    it('drops facet entries with missing ids or names', () => {
        const merged = mergeVodInfoWithTmdb(providerVodInfo(), {
            id: 603,
            genres: [
                { id: 28, name: 'Action' },
                { id: 12, name: '  ' },
            ],
            origin_country: ['US', 'ZZ'],
            production_countries: [
                { iso_3166_1: 'US', name: 'United States' },
                { iso_3166_1: '', name: 'Nowhere' },
                { name: 'No Code' },
            ],
        });

        expect(merged.tmdb_genres).toEqual([{ id: 28, name: 'Action' }]);
        expect(merged.tmdb_countries).toEqual([
            { code: 'US', name: 'United States' },
        ]);
    });

    // The sheet's title, as the old one's `tmdb?.title ?? m.name`
    // (MovieDetailPage.tsx:275): kept beside the provider's name, which
    // search, history and matching go on reading.
    it("keeps TMDB's title apart from the provider's name", () => {
        const merged = mergeVodInfoWithTmdb(
            { ...providerVodInfo(), name: 'FR - MATRIX (1999)' },
            { ...tmdbMovie, title: 'Matrix' }
        );
        expect(merged.tmdb_title).toBe('Matrix');
        expect(merged.name).toBe('FR - MATRIX (1999)');
    });

    it('leaves the title off when TMDB states none', () => {
        for (const title of [undefined, '', '  ']) {
            const merged = mergeVodInfoWithTmdb(providerVodInfo(), {
                ...tmdbMovie,
                title,
            });
            expect(merged.tmdb_title).toBeUndefined();
        }
    });

    it('does not mutate the provider object', () => {
        const info = providerVodInfo();
        const snapshot = JSON.parse(JSON.stringify(info));
        mergeVodInfoWithTmdb(info, tmdbMovie);
        expect(info).toEqual(snapshot);
    });
});

describe('mergeSerieInfoWithTmdb', () => {
    const providerSerieInfo: XtreamSerieInfo = {
        name: 'Dark',
        cover: 'http://provider/cover.jpg',
        plot: 'Provider plot',
        cast: 'Provider Cast',
        director: '',
        genre: 'Drama',
        releaseDate: '',
        last_modified: '',
        rating: '7',
        rating_5based: 3.5,
        backdrop_path: ['http://provider/backdrop.jpg'],
        youtube_trailer: '',
        episode_run_time: '60',
        category_id: '1',
    };

    const tmdbTv: TmdbTvDetails = {
        id: 70523,
        name: 'Dark',
        overview: 'TMDB tv overview',
        genres: [{ id: 9648, name: 'Mystery' }],
        first_air_date: '2017-12-01',
        vote_average: 8.4,
        vote_count: 3200,
        poster_path: '/dark-poster.jpg',
        backdrop_path: '/dark-backdrop.jpg',
        created_by: [
            { id: 91, name: 'Baran bo Odar', profile_path: '/odar.jpg' },
            { name: 'Jantje Friese' },
        ],
        credits: {
            cast: [{ name: 'Louis Hofmann', order: 0 }],
        },
    };

    it('prefers TMDB fields and fills gaps', () => {
        const merged = mergeSerieInfoWithTmdb(providerSerieInfo, tmdbTv);

        expect(merged.plot).toBe('TMDB tv overview');
        expect(merged.cast).toBe('Louis Hofmann');
        expect(merged.director).toBe('Baran bo Odar, Jantje Friese');
        expect(merged.tmdb_directors).toEqual([
            {
                name: 'Baran bo Odar',
                profileUrl: 'https://image.tmdb.org/t/p/w185/odar.jpg',
                tmdbPersonId: 91,
            },
            { name: 'Jantje Friese', profileUrl: null },
        ]);
        expect(merged.genre).toBe('Mystery');
        // C145 d4: the provider's rating first (Tulsa King: 9.0, not ★ 8.3).
        expect(merged.rating).toBe('7');
        expect(merged.rating_5based).toBe(3.5);
        expect(merged.releaseDate).toBe('2017-12-01');
        expect(merged.cover).toBe(
            'https://image.tmdb.org/t/p/w500/dark-poster.jpg'
        );
        expect(merged.backdrop_path[0]).toBe(
            'https://image.tmdb.org/t/p/w1280/dark-backdrop.jpg'
        );
    });

    it("keeps the provider's overview ahead of one in the show's own language only", () => {
        const original = { ...tmdbTv, aurora_original_overview: true as const };
        expect(mergeSerieInfoWithTmdb(providerSerieInfo, original).plot).toBe(
            'Provider plot'
        );
        expect(
            mergeSerieInfoWithTmdb({ ...providerSerieInfo, plot: '' }, original)
                .plot
        ).toBe('TMDB tv overview');
    });

    it('keeps provider values for missing TMDB fields', () => {
        const merged = mergeSerieInfoWithTmdb(providerSerieInfo, {
            id: 70523,
        });

        expect(merged.plot).toBe('Provider plot');
        expect(merged.cast).toBe('Provider Cast');
        expect(merged.genre).toBe('Drama');
        expect(merged.rating).toBe('7');
        expect(merged.rating_5based).toBe(3.5);
        expect(merged.cover).toBe('http://provider/cover.jpg');
    });

    it("takes TMDB's rating where the provider gives none: blank, « N/A » or 0", () => {
        for (const rating of ['', '0', '0.0', 'N/A']) {
            const merged = mergeSerieInfoWithTmdb(
                { ...providerSerieInfo, rating, rating_5based: 0 },
                tmdbTv
            );
            expect({ rating, merged: merged.rating }).toEqual({
                rating,
                merged: '8.4',
            });
            expect({ rating, five: merged.rating_5based }).toEqual({
                rating,
                five: 4.2,
            });
        }
    });

    it('emits structured genre and country facets for the sheet chips', () => {
        const merged = mergeSerieInfoWithTmdb(providerSerieInfo, {
            ...tmdbTv,
            origin_country: ['DE'],
            production_countries: [{ iso_3166_1: 'DE', name: 'Germany' }],
        });

        expect(merged.tmdb_genres).toEqual([{ id: 9648, name: 'Mystery' }]);
        expect(merged.tmdb_countries).toEqual([
            { code: 'DE', name: 'Germany' },
        ]);
    });

    it('omits facet fields when TMDB states none', () => {
        const merged = mergeSerieInfoWithTmdb(providerSerieInfo, {
            id: 70523,
        });

        expect(merged.tmdb_genres).toBeUndefined();
        expect(merged.tmdb_countries).toBeUndefined();
    });

    // The old series sheet: `tmdb?.title ?? series.name` (SeriesDetailPage.tsx:729).
    it("keeps TMDB's name apart from the provider's", () => {
        const merged = mergeSerieInfoWithTmdb(
            { ...providerSerieInfo, name: 'EN - THE OFFICE (US)' },
            { ...tmdbTv, name: 'The Office' }
        );
        expect(merged.tmdb_title).toBe('The Office');
        expect(merged.name).toBe('EN - THE OFFICE (US)');
        expect(
            mergeSerieInfoWithTmdb(providerSerieInfo, { id: 70523 }).tmdb_title
        ).toBeUndefined();
    });
});

describe('series status', () => {
    const info: XtreamSerieInfo = {
        name: 'The Boys',
        cover: '',
        plot: '',
        cast: '',
        director: '',
        genre: '',
        releaseDate: '',
        last_modified: '',
        rating: '',
        rating_5based: 0,
        backdrop_path: [],
        youtube_trailer: '',
        episode_run_time: '',
        category_id: '1',
    };
    const base: TmdbTvDetails = { id: 76479, name: 'The Boys' };

    it('maps TMDB status strings to stable tokens', () => {
        expect(
            mergeSerieInfoWithTmdb(info, {
                ...base,
                status: 'Returning Series',
            }).tmdb_status
        ).toBe('returning');
        expect(
            mergeSerieInfoWithTmdb(info, { ...base, status: 'Ended' })
                .tmdb_status
        ).toBe('ended');
    });

    it('is case-insensitive and accepts the British spelling', () => {
        expect(
            mergeSerieInfoWithTmdb(info, { ...base, status: 'cancelled' })
                .tmdb_status
        ).toBe('canceled');
    });

    it('omits the field for unknown or missing statuses', () => {
        // Never surface a raw English string TMDB might add later
        expect(
            mergeSerieInfoWithTmdb(info, { ...base, status: 'Something New' })
                .tmdb_status
        ).toBeUndefined();
        expect(mergeSerieInfoWithTmdb(info, base).tmdb_status).toBeUndefined();
    });
});
