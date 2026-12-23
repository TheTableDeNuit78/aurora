import { hiddenTitleKeysOf } from '@iptvnator/portal/xtream/data-access';
import type { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import {
    hiddenTitleLookup,
    isHiddenDashboardTitle,
    withoutHiddenDashboardTitles,
} from './dashboard-hidden-titles.util';

describe('withoutHiddenDashboardTitles (C77 A)', () => {
    let keys: ReturnType<typeof hiddenTitleKeysOf>;
    beforeEach(() => {
        keys = hiddenTitleKeysOf([
            { type: 'vod', name: 'Le Règne du Feu' },
            { type: 'series', name: 'Wild Cards' },
        ]);
    });

    it('leaves out a hidden film by its name, case and accents aside', () => {
        const items = [
            { type: 'movie', title: 'le regne du  feu' },
            { type: 'movie', title: 'Bury the Devil' },
        ];

        expect(withoutHiddenDashboardTitles(items, keys)).toEqual([
            { type: 'movie', title: 'Bury the Devil' },
        ]);
    });

    it('keeps films and series apart', () => {
        expect(
            isHiddenDashboardTitle(
                { type: 'series', title: 'Le Règne du Feu' },
                keys
            )
        ).toBe(false);
        expect(
            isHiddenDashboardTitle({ type: 'movie', title: 'Wild Cards' }, keys)
        ).toBe(false);
        expect(
            isHiddenDashboardTitle(
                { type: 'series', title: 'Wild Cards' },
                keys
            )
        ).toBe(true);
    });

    it('never hides a channel', () => {
        expect(
            isHiddenDashboardTitle({ type: 'live', title: 'Wild Cards' }, keys)
        ).toBe(false);
    });

    it('gives back the same list when nothing in it is hidden', () => {
        const items = [{ type: 'movie', title: 'Bury the Devil' }];

        expect(withoutHiddenDashboardTitles(items, keys)).toBe(items);
        expect(withoutHiddenDashboardTitles(items, hiddenTitleKeysOf([]))).toBe(
            items
        );
    });
});

describe('hiddenTitleLookup (3R-ACCUEIL-TMDB-TITRE-MASQUE-F3)', () => {
    const row = (
        queryTitle: string,
        catalogTitle: string,
        type: CatalogTitleMatch['type'] = 'movie'
    ): CatalogTitleMatch => ({
        queryTitle,
        playlistId: 'pl-1',
        playlistName: 'My Portal',
        categoryId: 7,
        xtreamId: 42,
        type,
        trailingYear: null,
        catalogTitle,
    });
    const rows = [
        row('Dune', 'EN - Dune (2021)'),
        row('Dune', 'FR - Dune (2021)'),
        row('Dune', 'FR - Dune (1984)'),
        row('Dune', 'FR - Dune (2021)', 'series'),
        row('Tenet', 'FR - Tenet (2020)'),
    ];
    const film = (title: string, year: number) =>
        ({ type: 'movie', titles: [title], year }) as const;

    it("finds a title hidden under the provider's name, whichever version comes first, its namesakes apart", () => {
        const isHidden = hiddenTitleLookup(
            rows,
            hiddenTitleKeysOf([{ type: 'vod', name: 'FR - DUNE (2021)' }])
        );

        expect(isHidden(film('Dune', 2021))).toBe(true);
        expect(isHidden(film('Dune', 1984))).toBe(false);
        expect(isHidden({ ...film('Dune', 2021), type: 'series' })).toBe(false);
        expect(isHidden(film('Tenet', 2020))).toBe(false);
    });

    it('finds none when nothing is hidden', () => {
        const isHidden = hiddenTitleLookup(rows, hiddenTitleKeysOf([]));

        expect(isHidden(film('Dune', 2021))).toBe(false);
    });
});
