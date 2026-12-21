import { TmdbMatchService } from '@iptvnator/services/tmdb-match';
import type {
    TmdbEnrichmentService,
    TmdbSelectionQuery,
} from '@iptvnator/services';
import type { XtreamDetailAnswerWrite } from '@iptvnator/shared/interfaces';
import { enrichVodSelectionWithTmdb } from './xtream-tmdb-enrichment';
import { createXtreamTmdbMergeKeeper } from './xtream-tmdb-kept-merges';

type SelectionRecord = { readonly [key: string]: unknown };

// C145 d1 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
// ect »): a sheet's TMDB merge is kept on disk with the title's match choice,
// and a sheet opened again after a restart is drawn merged in its first frame
// while that choice holds — the session's match version restarts at 0.
afterEach(() => localStorage.clear());

const identity = {
    provider: 'xtream' as const,
    playlistId: 'kept-source',
    mediaType: 'movie' as const,
    itemId: '42',
};

const vodItem = {
    stream_id: '42',
    info: {
        tmdb_id: 603,
        name: 'Synthetic Movie Alpha',
        o_name: 'Synthetic Movie Alpha',
        releasedate: '1999-03-31',
        plot: 'Provider plot',
        cast: '',
        actors: '',
        director: '',
        genre: '',
        description: '',
        movie_image: '',
        cover_big: '',
        backdrop_path: [],
        rating: 0,
    },
};

function enrichmentWith(matches: TmdbMatchService) {
    return {
        isEnabled: jest.fn(() => true),
        language: jest.fn(() => 'fr-FR'),
        getMatches: async () => matches,
        enrichMovie: jest.fn().mockResolvedValue({
            id: 603,
            overview: 'TMDB overview',
            vote_average: 8.2,
        }),
        enrichTv: jest.fn().mockResolvedValue(null),
        getSeason: jest.fn().mockResolvedValue(null),
    } as unknown as TmdbEnrichmentService;
}

/** One session: the film opened, merged, and its merge written to disk. */
async function firstSession() {
    const writes: XtreamDetailAnswerWrite[] = [];
    const enrichment = enrichmentWith(new TmdbMatchService());
    const keeper = createXtreamTmdbMergeKeeper(enrichment, (entry) =>
        writes.push(entry)
    );
    const tmdb = keeper('vod', 'kept-source', '42', vodItem.info);
    let item: SelectionRecord | null = tmdb.draw(vodItem);
    const store = {
        selectedItem: () => item,
        setSelectedItem: (next: SelectionRecord | null) => {
            item = next;
        },
        currentPlaylist: () => ({ id: 'kept-source' }),
    };
    await enrichVodSelectionWithTmdb(
        store,
        enrichment,
        '42',
        () => true,
        tmdb.memory
    );
    return { writes, merged: item };
}

it('draws a film opened again after a restart merged, while its match holds', async () => {
    const { writes, merged } = await firstSession();
    expect((merged?.['info'] as { plot?: string }).plot).toBe('TMDB overview');
    const written = writes.filter((entry) => entry.merge !== undefined);
    expect(written).toHaveLength(1);
    expect(written[0]).toMatchObject({
        kind: 'vod',
        playlistId: 'kept-source',
        itemId: '42',
    });

    // The restart: a new match service (its versions back to 0), the same
    // choices; the merge read back from disk.
    const matches = new TmdbMatchService();
    const writesAfter: XtreamDetailAnswerWrite[] = [];
    const keeper = createXtreamTmdbMergeKeeper(enrichmentWith(matches), (e) =>
        writesAfter.push(e)
    );
    const rows = [
        {
            kind: 'vod' as const,
            itemId: '42',
            answer: '{}',
            merge: written[0].merge ?? null,
        },
    ];
    keeper.restore('kept-source', rows, matches);
    const drawn = keeper('vod', 'kept-source', '42', vodItem.info).draw(
        vodItem
    );
    expect(drawn['info']).toEqual(merged?.['info']);
    // Nothing read back is written again.
    expect(writesAfter).toEqual([]);
    // Another provider sheet since: drawn as the provider sent it.
    const changed = { ...vodItem.info, plot: 'Changed plot' };
    expect(keeper('vod', 'kept-source', '42', changed).draw(vodItem)).toBe(
        vodItem
    );
});

it('leaves a merge from disk out once the title was matched again', async () => {
    const { writes } = await firstSession();
    const merge = writes.find((entry) => entry.merge !== undefined)?.merge;
    expect(merge).toBeDefined();
    await new TmdbMatchService().save(identity, {
        mode: 'manual',
        tmdbId: 999,
        title: 'Synthetic Other Film',
    });

    const matches = new TmdbMatchService();
    const keeper = createXtreamTmdbMergeKeeper(enrichmentWith(matches));
    keeper.restore(
        'kept-source',
        [{ kind: 'vod', itemId: '42', answer: '{}', merge: merge ?? null }],
        matches
    );
    expect(keeper('vod', 'kept-source', '42', vodItem.info).draw(vodItem)).toBe(
        vodItem
    );
});

// C204 d (C312 b; Hugo, C260 1: « son choix gardé, la carte et la fiche
// suivent »): a choice is kept for every copy of the title and year, so one
// made on another copy — another source, another spelling — is the title
// matched again: its merge is served no more, now or after a restart.
describe('a choice made on another copy (C204 d)', () => {
    const LISTED = 'FR - Synthetic Movie Alpha (1999)';
    const listed = {
        ...vodItem,
        movie_data: { stream_id: '42', name: LISTED },
    };
    const otherCopy = {
        provider: 'xtream' as const,
        playlistId: 'other-source',
        mediaType: 'movie' as const,
        itemId: '7',
        title: 'Synthetic Movie Alpha [MULTI] (1999)',
    };
    const picked = {
        mode: 'manual' as const,
        tmdbId: 999,
        title: 'Synthetic Other Film',
    };

    /** TMDB answering by the choice read under the identity it is given. */
    function choosing(matches: TmdbMatchService) {
        const enrichment = enrichmentWith(matches);
        (enrichment.enrichMovie as jest.Mock).mockImplementation(
            async (query: TmdbSelectionQuery) => {
                const choice = query.matchIdentity
                    ? matches.read(query.matchIdentity)
                    : null;
                return choice?.mode === 'manual'
                    ? { id: choice.tmdbId, overview: 'Chosen overview' }
                    : { id: 603, overview: 'TMDB overview' };
            }
        );
        return enrichment;
    }

    async function sessionWith(matches: TmdbMatchService) {
        const writes: XtreamDetailAnswerWrite[] = [];
        const enrichment = choosing(matches);
        const keeper = createXtreamTmdbMergeKeeper(enrichment, (entry) =>
            writes.push(entry)
        );
        const tmdb = keeper('vod', 'kept-source', '42', vodItem.info);
        let item: SelectionRecord | null = tmdb.draw(listed);
        const store = {
            selectedItem: () => item,
            setSelectedItem: (next: SelectionRecord | null) => {
                item = next;
            },
            currentPlaylist: () => ({ id: 'kept-source' }),
        };
        await enrichVodSelectionWithTmdb(
            store,
            enrichment,
            '42',
            () => true,
            tmdb.memory
        );
        const merge = writes.find((entry) => entry.merge !== undefined)?.merge;
        return { keeper, store, merge: merge ?? null };
    }

    it('keeps the merge with the list name its choice is read under', async () => {
        const { merge } = await sessionWith(new TmdbMatchService());
        expect(JSON.parse(merge as string)).toMatchObject({
            title: LISTED,
            match: 'null',
        });
    });

    it("serves the chosen entry's merge in the session once another copy is chosen", async () => {
        const matches = new TmdbMatchService();
        const { keeper } = await sessionWith(matches);
        const again = () =>
            keeper('vod', 'kept-source', '42', vodItem.info).draw(listed)[
                'info'
            ] as { plot?: string };
        expect(again().plot).toBe('TMDB overview');
        // The open sheet follows, and its new merge is the one kept.
        await matches.save(otherCopy, picked);
        expect(again().plot).toBe('Chosen overview');
    });

    it('serves a closed sheet merge no more once another copy is chosen', async () => {
        const matches = new TmdbMatchService();
        const { keeper, store } = await sessionWith(matches);
        const again = () =>
            keeper('vod', 'kept-source', '42', vodItem.info).draw(listed);
        expect(again()).not.toBe(listed);
        // Another film opened in its place: the sheet is not refreshed.
        matches.register(
            store,
            {
                ...otherCopy,
                playlistId: 'kept-source',
                itemId: '43',
                title: 'Up',
            },
            async () => undefined
        );
        await matches.save(otherCopy, picked);
        expect(again()).toBe(listed);
    });

    it('leaves it out after a restart once another copy was chosen', async () => {
        const { merge } = await sessionWith(new TmdbMatchService());
        const restored = (matches: TmdbMatchService) => {
            const keeper = createXtreamTmdbMergeKeeper(enrichmentWith(matches));
            keeper.restore(
                'kept-source',
                [{ kind: 'vod', itemId: '42', answer: '{}', merge }],
                matches
            );
            return keeper('vod', 'kept-source', '42', vodItem.info).draw(
                listed
            );
        };
        // Same choices: drawn merged.
        expect(restored(new TmdbMatchService())).not.toBe(listed);
        await new TmdbMatchService().save(otherCopy, picked);
        expect(restored(new TmdbMatchService())).toBe(listed);
    });
});
