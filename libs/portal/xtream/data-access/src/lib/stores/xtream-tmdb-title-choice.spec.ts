import { TmdbMatchService } from '@iptvnator/services/tmdb-match';
import type {
    TmdbEnrichmentService,
    TmdbSelectionQuery,
} from '@iptvnator/services';
import {
    enrichSerialSelectionWithTmdb,
    enrichVodSelectionWithTmdb,
} from './xtream-tmdb-enrichment';
import { selectedXtreamListTitle } from './xtream-tmdb-match-identity';

type SelectionRecord = { readonly [key: string]: unknown };

// C204 d (C312 b; Hugo, C260 1: « son choix gardé, la carte et la fiche
// suivent »): an Xtream sheet's TMDB choice is read under its list name, so a
// choice made on another copy of the title — another source, another
// spelling of the same title and year — is followed by every open sheet.
afterEach(() => localStorage.clear());

const picked = {
    mode: 'manual' as const,
    tmdbId: 999,
    title: 'Chosen entry',
};

function storeOf(initial: SelectionRecord) {
    let item: SelectionRecord | null = initial;
    return {
        selectedItem: () => item,
        setSelectedItem: (next: SelectionRecord | null) => {
            item = next;
        },
        currentPlaylist: () => ({ id: 'source-a' }),
    };
}

/** TMDB as the sheet's pass sees it: the choice read under the identity given. */
function enrichmentWith(matches: TmdbMatchService) {
    const answer = async (query: TmdbSelectionQuery) => {
        const choice = query.matchIdentity
            ? matches.read(query.matchIdentity)
            : null;
        if (choice?.mode === 'provider') return null;
        return {
            id: choice?.mode === 'manual' ? choice.tmdbId : 603,
            overview: choice?.mode === 'manual' ? 'Chosen plot' : 'Auto plot',
        };
    };
    return {
        isEnabled: jest.fn(() => true),
        language: jest.fn(() => 'fr-FR'),
        getMatches: async () => matches,
        enrichMovie: jest.fn(answer),
        enrichTv: jest.fn(answer),
        getSeason: jest.fn().mockResolvedValue(null),
    } as unknown as TmdbEnrichmentService;
}

const plotOf = (item: SelectionRecord | null) =>
    (item?.['info'] as { plot?: string } | undefined)?.plot;

describe('selectedXtreamListTitle', () => {
    it("reads a film's list name, a series' name, and nothing for another item", () => {
        const film = {
            stream_id: 42,
            info: { name: 'Movie' },
            movie_data: { stream_id: 42, name: 'FR - Movie (1999)' },
        };
        expect(selectedXtreamListTitle(film, 'stream_id', '42')).toBe(
            'FR - Movie (1999)'
        );
        expect(selectedXtreamListTitle(film, 'stream_id', 43)).toBeNull();
        expect(selectedXtreamListTitle(null, 'stream_id', 42)).toBeNull();
        expect(
            selectedXtreamListTitle(
                { series_id: '7', info: { name: 'FR - Show (2020)' } },
                'series_id',
                7
            )
        ).toBe('FR - Show (2020)');
        expect(
            selectedXtreamListTitle(
                { series_id: '7', info: { name: '  ' } },
                'series_id',
                7
            )
        ).toBeNull();
    });
});

describe('a choice made on another copy (C204 d)', () => {
    it('refreshes an open film sheet, asked under its list name', async () => {
        const film = {
            stream_id: '42',
            info: { name: 'Synthetic Movie', plot: 'Provider plot' },
            movie_data: {
                stream_id: '42',
                name: 'FR - Synthetic Movie (1999)',
            },
        };
        const store = storeOf(film);
        const matches = new TmdbMatchService();
        const enrichment = enrichmentWith(matches);
        await enrichVodSelectionWithTmdb(store, enrichment, '42');
        expect(plotOf(store.selectedItem())).toBe('Auto plot');
        expect(
            (enrichment.enrichMovie as jest.Mock).mock.calls[0][0].matchIdentity
        ).toEqual({
            provider: 'xtream',
            playlistId: 'source-a',
            mediaType: 'movie',
            itemId: '42',
            title: 'FR - Synthetic Movie (1999)',
        });

        await matches.save(
            {
                provider: 'xtream',
                playlistId: 'source-b',
                mediaType: 'movie',
                itemId: '7',
                title: 'Synthetic Movie [MULTI] (1999)',
            },
            picked
        );
        expect(plotOf(store.selectedItem())).toBe('Chosen plot');

        // Another year is another film: its choice changes nothing here.
        await matches.save(
            {
                provider: 'xtream',
                playlistId: 'source-b',
                mediaType: 'movie',
                itemId: '8',
                title: 'Synthetic Movie (2024)',
            },
            { mode: 'provider' }
        );
        expect(plotOf(store.selectedItem())).toBe('Chosen plot');
    });

    it('refreshes an open series sheet, asked under its name', async () => {
        const show = {
            series_id: '7',
            info: { name: 'FR - Synthetic Show (2020)', plot: 'Provider plot' },
        };
        const store = storeOf(show);
        const matches = new TmdbMatchService();
        const enrichment = enrichmentWith(matches);
        await enrichSerialSelectionWithTmdb(store, enrichment, '7');
        expect(plotOf(store.selectedItem())).toBe('Auto plot');

        await matches.save(
            {
                provider: 'stalker',
                catalog: 'series',
                playlistId: 'portal-b',
                mediaType: 'tv',
                itemId: '901',
                title: 'Synthetic Show (2020)',
            },
            { mode: 'provider' }
        );
        expect(plotOf(store.selectedItem())).toBe('Provider plot');
    });
});
