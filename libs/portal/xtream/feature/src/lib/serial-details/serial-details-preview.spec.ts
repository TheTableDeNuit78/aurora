import {
    tellTmdbTitleChoice,
    tmdbMatchTitleKey,
    type TmdbMatchChoice,
} from '@iptvnator/services';
import { seriesCatalogPreview } from './serial-details-preview';

describe('seriesCatalogPreview (C141 a)', () => {
    it("draws the head from the database's row: title, year, rating, poster, backdrop", () => {
        const preview = seriesCatalogPreview(
            [
                { xtream_id: 6, title: 'Other' },
                {
                    xtream_id: 7,
                    title: 'FR - Kaamelott',
                    rating: '8.4',
                    poster_url: 'poster.jpg',
                    backdrop_url: 'wide.jpg',
                    release_year: 2005,
                    description: 'Not shown before the detail.',
                },
            ],
            '7'
        );

        expect(preview?.series_id).toBe(7);
        expect(preview?.info).toEqual(
            expect.objectContaining({
                name: 'FR - Kaamelott',
                cover: 'poster.jpg',
                backdrop_path: ['wide.jpg'],
                releaseDate: '2005',
                rating: '8.4',
                plot: '',
                genre: '',
            })
        );
        expect(preview?.episodes).toEqual({});
        expect(preview?.seasons).toEqual([]);
    });

    it("reads the provider's list item the web app keeps, and only what the list knows", () => {
        const preview = seriesCatalogPreview(
            [
                {
                    series_id: 9,
                    name: 'Skyline Sentinels',
                    cover: 'cover.jpg',
                    backdrop_path: ['band.jpg'],
                    releaseDate: '2025-03-01',
                    rating: 7,
                    plot: 'A plot the detail will bring.',
                    genre: 'Drama',
                    youtube_trailer: 'abc',
                },
            ],
            9
        );

        expect(preview?.info).toEqual(
            expect.objectContaining({
                name: 'Skyline Sentinels',
                cover: 'cover.jpg',
                backdrop_path: ['band.jpg'],
                releaseDate: '2025-03-01',
                rating: '7',
                plot: '',
                genre: '',
                youtube_trailer: '',
            })
        );
    });

    it.each([
        ['one address alone', 'http://p/wide.jpg'],
        ['a blank one first', ['', 'http://p/wide.jpg']],
    ])('shows the backdrop of a list that sends %s', (_, sent) => {
        const rows = [{ series_id: 9, name: 'Shown', backdrop_path: sent }];
        const shown = () => seriesCatalogPreview(rows, 9)?.info.backdrop_path;
        expect(shown()).toEqual(['http://p/wide.jpg']);

        // DEFAUT-VITRINE-IMAGE-DE-L-ANCIEN-FILM-F7: gone once he chose another
        // series; « Données du fournisseur » keeps it, it is the provider's.
        const choose = (choice: TmdbMatchChoice | null) => {
            const key = tmdbMatchTitleKey('tv', 'Shown') as string;
            if (choice) localStorage.setItem(key, JSON.stringify(choice));
            else localStorage.removeItem(key);
            tellTmdbTitleChoice({ mediaType: 'tv', title: 'Shown', choice });
        };
        choose({ mode: 'manual', tmdbId: 2, title: 'Another' });
        expect(shown()).toEqual([]);
        choose({ mode: 'provider' });
        expect(shown()).toEqual(['http://p/wide.jpg']);
        choose(null);
    });

    it('has no head without a row for this id, nor without a name', () => {
        const rows = [
            { xtream_id: 7, title: '   ' },
            { xtream_id: 8, title: 'Shown' },
        ];
        expect(seriesCatalogPreview(rows, 7)).toBeNull();
        expect(seriesCatalogPreview(rows, 9)).toBeNull();
        expect(seriesCatalogPreview(rows, 'abc')).toBeNull();
        expect(seriesCatalogPreview(rows, 0)).toBeNull();
        expect(seriesCatalogPreview(rows, 8)?.info.backdrop_path).toEqual([]);
        expect(seriesCatalogPreview(rows, 8)?.info.cover).toBe('');
    });

    it('takes the year a title ends with when the row has none of its own', () => {
        const rows = [
            { xtream_id: 3, title: 'FR - Kaamelott (2005)' },
            { xtream_id: 4, title: 'Sector 2049' },
        ];
        expect(seriesCatalogPreview(rows, 3)?.info.releaseDate).toBe('2005');
        expect(seriesCatalogPreview(rows, 4)?.info.releaseDate).toBe('');
    });

    // C145 d (Hugo, 25 Nov 2026 at 21:00): the database row has no year of
    // its own (content-fields.ts); « (US) » after it must not hide it, or the
    // head's name changes when the detail comes (measured on Watson, 21:05).
    it('takes that year before the short tags that follow it', () => {
        const rows = [{ xtream_id: 5, title: 'FR - Watson (2025) (US)' }];
        expect(seriesCatalogPreview(rows, 5)?.info.releaseDate).toBe('2025');
    });

    // H26 4-8: under Electron, what the series' own row answered.
    it("fills what the list row lacks from the series' own row, the list first", () => {
        const extras = { backdrop_url: 'row-wide.jpg', release_year: 2019 };
        const bare = seriesCatalogPreview(
            [{ xtream_id: 9, title: 'Lupin (2021)' }],
            9,
            extras
        );
        expect(bare?.info.backdrop_path).toEqual(['row-wide.jpg']);
        // The row's year (a detail kept it) before the title's.
        expect(bare?.info.releaseDate).toBe('2019');

        const full = seriesCatalogPreview(
            [
                {
                    xtream_id: 9,
                    title: 'Lupin',
                    backdrop_path: ['list-wide.jpg'],
                    releaseDate: '2021-01-08',
                },
            ],
            9,
            extras
        );
        expect(full?.info.backdrop_path).toEqual(['list-wide.jpg']);
        expect(full?.info.releaseDate).toBe('2021-01-08');

        const empty = seriesCatalogPreview(
            [{ xtream_id: 9, title: 'Lupin (2021)' }],
            9,
            { backdrop_url: '  ', release_year: null }
        );
        expect(empty?.info.backdrop_path).toEqual([]);
        expect(empty?.info.releaseDate).toBe('2021');
    });
});
