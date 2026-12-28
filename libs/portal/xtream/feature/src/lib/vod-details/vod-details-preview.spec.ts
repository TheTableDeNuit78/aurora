import { tellTmdbTitleChoice, tmdbMatchTitleKey } from '@iptvnator/services';
import type { VodMoreMenuSection } from '@iptvnator/ui/components';
import {
    greyedMenuSections,
    vodCatalogPreview,
    yearInTitle,
} from './vod-details-preview';

/** C141 a: the film sheet's head from what the list knows. */
describe('vodCatalogPreview', () => {
    it("takes the database row's title, rating and poster, the year from the title", () => {
        const info = vodCatalogPreview({
            title: 'FR - The Odyssey (2026)',
            rating: '7.4',
            poster_url: 'poster.jpg',
        });

        expect(info).toEqual(
            expect.objectContaining({
                name: 'FR - The Odyssey (2026)',
                releasedate: '2026',
                rating_imdb: '7.4',
                movie_image: 'poster.jpg',
                cover_big: 'poster.jpg',
                backdrop_path: [],
                description: '',
                genre: '',
            })
        );
    });

    it("takes the provider's list item, its own year and backdrop first", () => {
        const row = {
            name: 'Heat',
            stream_icon: 'icon.png',
            rating_imdb: '8.3',
            rating: '6',
            release_year: 1995,
            backdrop_url: 'wide.jpg',
        };
        const info = vodCatalogPreview(row);

        expect(info?.name).toBe('Heat');
        expect(info?.movie_image).toBe('icon.png');
        expect(info?.rating_imdb).toBe('8.3');
        expect(info?.releasedate).toBe('1995');
        expect(info?.backdrop_path).toEqual(['wide.jpg']);

        // DEFAUT-VITRINE-IMAGE-DE-L-ANCIEN-FILM-F7: put right on this sheet,
        // the film no longer opens under the first match's backdrop.
        const key = tmdbMatchTitleKey('movie', 'Heat') as string;
        const choice = { mode: 'manual', tmdbId: 2, title: 'Heat' } as const;
        localStorage.setItem(key, JSON.stringify(choice));
        tellTmdbTitleChoice({ mediaType: 'movie', title: 'Heat', choice });
        const kept = vodCatalogPreview(
            { ...row, backdrop_url: undefined },
            { backdrop_url: 'wide.jpg' }
        );
        expect(vodCatalogPreview(row)?.backdrop_path).toEqual([]);
        expect(kept?.backdrop_path).toEqual([]);
        expect(kept?.movie_image).toBe('icon.png');
        localStorage.removeItem(key);
        tellTmdbTitleChoice({
            mediaType: 'movie',
            title: 'Heat',
            choice: null,
        });
    });

    it('says no rating for an unrated zero, and nothing without a row or a name', () => {
        expect(
            vodCatalogPreview({ title: 'Unrated', rating: '0' })?.rating_imdb
        ).toBeUndefined();
        expect(vodCatalogPreview(null)).toBeNull();
        expect(
            vodCatalogPreview({ title: '  ', poster_url: 'p.jpg' })
        ).toBeNull();
    });
});

describe('yearInTitle', () => {
    it('reads only a year in brackets at the end of the title', () => {
        expect(yearInTitle('The Odyssey (2026)')).toBe('2026');
        expect(yearInTitle('Heat (1995) ')).toBe('1995');
        expect(yearInTitle('Blade Runner 2049')).toBeUndefined();
        expect(yearInTitle('2001: A Space Odyssey')).toBeUndefined();
        expect(yearInTitle(undefined)).toBeUndefined();
    });

    // C145 d (Hugo, 25 Nov 2026 at 21:00): « FR - Watson (2025) (US) » opened
    // under « Watson (2025) » all white, then « Watson » and a grey « (2025) »
    // ~1 s later, when the detail came (measured in the 21:05 build).
    it('reads the year before the short tags that follow it, as the sheet weighs it', () => {
        expect(yearInTitle('FR - Watson (2025) (US)')).toBe('2025');
        expect(yearInTitle('Melania Rea (2026) (IT) [MULTI]')).toBe('2026');
        expect(yearInTitle('Dune [2021]')).toBe('2021');
        expect(yearInTitle('Heat (1995) - Director')).toBeUndefined();
        expect(
            vodCatalogPreview({ title: 'FR - Amsterdamned (1988) (NL)' })
                ?.releasedate
        ).toBe('1988');
    });
});

describe('greyedMenuSections', () => {
    it('keeps every row, every row greyed', () => {
        const sections: VodMoreMenuSection[] = [
            { labelKey: 'A', items: [{ id: 'a', labelKey: 'A1' }] },
            {
                items: [
                    { id: 'b', labelKey: 'B1', disabled: false },
                    { id: 'c', labelKey: 'C1', disabled: true },
                ],
            },
        ];

        const greyed = greyedMenuSections(sections);

        expect(greyed.map((s) => s.items.map((i) => i.id))).toEqual([
            ['a'],
            ['b', 'c'],
        ]);
        expect(greyed.flatMap((s) => s.items).every((i) => i.disabled)).toBe(
            true
        );
        expect(sections[1].items[0].disabled).toBe(false);
    });
});

/** H26 4-8: under Electron, what the film's own row answered. */
describe("vodCatalogPreview with the film's own row", () => {
    it('fills what the list row lacks, the list first', () => {
        const extras = { backdrop_url: 'kept.jpg', release_year: 2017 };
        const bare = vodCatalogPreview({ title: 'Dune (2021)' }, extras);
        expect(bare?.backdrop_path).toEqual(['kept.jpg']);
        expect(bare?.releasedate).toBe('2017');

        const full = vodCatalogPreview(
            { title: 'Dune', backdrop_url: 'list.jpg', release_year: 2021 },
            extras
        );
        expect(full?.backdrop_path).toEqual(['list.jpg']);
        expect(full?.releasedate).toBe('2021');

        const none = vodCatalogPreview({ title: 'Dune (2021)' }, null);
        expect(none?.backdrop_path).toEqual([]);
        expect(none?.releasedate).toBe('2021');
    });
});
