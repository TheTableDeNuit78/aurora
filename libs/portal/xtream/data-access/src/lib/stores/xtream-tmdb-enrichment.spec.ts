import { TmdbMatchService } from '@iptvnator/services/tmdb-match';
import type {
    TmdbEnrichmentService,
    TmdbSelectionQuery,
} from '@iptvnator/services';
import {
    enrichSerialSeasonWithTmdb,
    enrichSerialSelectionWithTmdb,
    enrichVodSelectionWithTmdb,
} from './xtream-tmdb-enrichment';
import { createXtreamDetailsAnswerCache } from './xtream-details-request-guard';
import {
    withKeptTmdbMerge,
    type XtreamKeptTmdbMerges,
} from './xtream-tmdb-kept-merges';

type SelectionRecord = { readonly [key: string]: unknown };

afterEach(() => localStorage.clear());

function createStore(initial: SelectionRecord | null) {
    let item = initial;
    return {
        selectedItem: jest.fn(() => item),
        setSelectedItem: jest.fn((next: SelectionRecord | null) => {
            item = next;
        }),
        /** Simulate the user navigating elsewhere mid-flight */
        replaceItem(next: SelectionRecord | null) {
            item = next;
        },
    };
}

function createEnrichment(overrides: Partial<TmdbEnrichmentService> = {}) {
    return {
        isEnabled: jest.fn(() => true),
        enrichMovie: jest.fn().mockResolvedValue(null),
        enrichTv: jest.fn().mockResolvedValue(null),
        getSeason: jest.fn().mockResolvedValue(null),
        ...overrides,
    } as unknown as TmdbEnrichmentService;
}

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

const serialItem = {
    series_id: '7',
    info: {
        name: 'Synthetic Series Alpha',
        plot: 'Provider plot',
        cast: '',
        director: '',
        genre: '',
        releaseDate: '2017-12-01',
        tmdb: '70523',
        rating: '0',
        rating_5based: 0,
        cover: '',
        backdrop_path: [],
    },
};

describe('manual TMDB selection refresh', () => {
    it.each(['movie', 'tv'] as const)(
        'retains provider %s metadata when saved choices cannot load',
        async (mediaType) => {
            const item = mediaType === 'movie' ? vodItem : serialItem;
            const store = {
                ...createStore(item),
                currentPlaylist: () => ({ id: 'synthetic-source' }),
            };
            const enrichment = createEnrichment({
                getMatches: async () => null,
            });
            if (mediaType === 'movie')
                await enrichVodSelectionWithTmdb(store, enrichment, '42');
            else await enrichSerialSelectionWithTmdb(store, enrichment, '7');
            expect(store.selectedItem()).toBe(item);
            expect(enrichment.enrichMovie).not.toHaveBeenCalled();
            expect(enrichment.enrichTv).not.toHaveBeenCalled();
        }
    );
    it.each(['movie', 'tv'] as const)(
        'drops an obsolete %s selection while choice storage is loading',
        async (mediaType) => {
            const item = mediaType === 'movie' ? vodItem : serialItem;
            const store = {
                ...createStore(item),
                currentPlaylist: () => ({ id: 'synthetic-source' }),
            };
            let ready!: (matches: TmdbMatchService) => void;
            const enrichment = createEnrichment({
                getMatches: () =>
                    new Promise((resolve) => {
                        ready = resolve;
                    }),
            });
            const pending =
                mediaType === 'movie'
                    ? enrichVodSelectionWithTmdb(store, enrichment, '42')
                    : enrichSerialSelectionWithTmdb(store, enrichment, '7');
            store.replaceItem(null);
            ready(new TmdbMatchService());
            await pending;
            expect(enrichment.enrichMovie).not.toHaveBeenCalled();
            expect(enrichment.enrichTv).not.toHaveBeenCalled();
            expect(store.setSelectedItem).not.toHaveBeenCalled();
        }
    );

    it.each(['', '   '])(
        'applies explicit series matches when the provider title is blank: %s',
        async (name) => {
            const raw = { ...serialItem, info: { ...serialItem.info, name } };
            const store = {
                ...createStore(raw),
                currentPlaylist: () => ({ id: 'blank-title-source' }),
            };
            const matches = new TmdbMatchService();
            const identity = {
                provider: 'xtream' as const,
                playlistId: 'blank-title-source',
                mediaType: 'tv' as const,
                itemId: '7',
            };
            const enrichment = createEnrichment({
                getMatches: async () => matches,
                enrichTv: jest
                    .fn()
                    .mockResolvedValue({ id: 999, overview: 'Chosen plot' }),
            });
            await enrichSerialSelectionWithTmdb(store, enrichment, '7');
            expect(enrichment.enrichTv).not.toHaveBeenCalled();
            await matches.save(identity, {
                mode: 'manual',
                tmdbId: 999,
                title: 'Chosen show',
            });
            expect(store.selectedItem()?.['info']).toEqual(
                expect.objectContaining({
                    tmdb_id: 999,
                    plot: 'Chosen plot',
                })
            );
            store.replaceItem(raw);
            await enrichSerialSelectionWithTmdb(store, enrichment, '7');
            expect(store.selectedItem()?.['info']).toEqual(
                expect.objectContaining({ tmdb_id: 999 })
            );
            await matches.save(identity, null);
            expect(store.selectedItem()?.['info']).toEqual(raw.info);
            expect(enrichment.enrichTv).toHaveBeenCalledTimes(2);
        }
    );

    it('replaces movie metadata, restores the provider and re-enables automatic lookup', async () => {
        const store = {
            ...createStore(vodItem),
            currentPlaylist: () => ({ id: 'override-source' }),
        };
        const matches = new TmdbMatchService();
        const identity = {
            provider: 'xtream' as const,
            playlistId: 'override-source',
            mediaType: 'movie' as const,
            itemId: '42',
        };
        const enrichment = createEnrichment({
            getMatches: async () => matches,
            enrichMovie: jest.fn(async (query: TmdbSelectionQuery) => {
                const choice = matches.read(identity);
                if (choice?.mode === 'provider') return null;
                return {
                    id: choice?.mode === 'manual' ? choice.tmdbId : 603,
                    overview:
                        choice?.mode === 'manual'
                            ? 'Manual plot'
                            : 'Automatic plot',
                };
            }),
        });
        await enrichVodSelectionWithTmdb(store, enrichment, '42');
        expect((store.selectedItem()?.['info'] as { plot: string }).plot).toBe(
            'Automatic plot'
        );
        await matches.save(identity, {
            mode: 'manual',
            tmdbId: 999,
            title: 'Chosen movie',
        });
        expect((store.selectedItem()?.['info'] as { plot: string }).plot).toBe(
            'Manual plot'
        );
        await matches.save(identity, { mode: 'provider' });
        expect(store.selectedItem()?.['info']).toEqual(vodItem.info);
        expect(store.selectedItem()?.['stream_id']).toBe('42');
        await matches.save(identity, null);
        expect((store.selectedItem()?.['info'] as { plot: string }).plot).toBe(
            'Automatic plot'
        );
    });

    it('restores the original series episodes and clears metadata-season status', async () => {
        const episodes = { '1': [{ id: 'ep1', title: 'Provider episode' }] };
        const store = {
            ...createStore({ ...serialItem, episodes }),
            currentPlaylist: () => ({ id: 'override-source' }),
            resetTmdbSeasonMetadata: jest.fn(),
        };
        const matches = new TmdbMatchService();
        const identity = {
            provider: 'xtream' as const,
            playlistId: 'override-source',
            mediaType: 'tv' as const,
            itemId: '7',
        };
        const enrichment = createEnrichment({
            getMatches: async () => matches,
        });
        await enrichSerialSelectionWithTmdb(store, enrichment, '7');
        store.setSelectedItem({
            ...store.selectedItem(),
            episodes: { '1': [{ id: 'ep1', title: 'Wrong episode' }] },
            tmdb_season_overviews: { '1': 'Wrong season' },
        });
        await matches.save(identity, { mode: 'provider' });
        expect(store.selectedItem()?.['episodes']).toEqual(episodes);
        expect(store.selectedItem()?.['tmdb_season_overviews']).toBeUndefined();
        expect(store.resetTmdbSeasonMetadata).toHaveBeenCalledWith('7');
    });

    it('drops an automatic response arriving after the user chose provider-only', async () => {
        const store = {
            ...createStore(vodItem),
            currentPlaylist: () => ({ id: 'override-source' }),
        };
        const matches = new TmdbMatchService();
        const identity = {
            provider: 'xtream' as const,
            playlistId: 'override-source',
            mediaType: 'movie' as const,
            itemId: '42',
        };
        let finish: (details: { id: number; overview: string }) => void = () =>
            undefined;
        const enrichment = createEnrichment({
            getMatches: async () => matches,
            enrichMovie: jest
                .fn()
                .mockImplementationOnce(
                    () =>
                        new Promise((resolve) => {
                            finish = resolve;
                        })
                )
                .mockResolvedValue(null),
        });
        const pending = enrichVodSelectionWithTmdb(store, enrichment, '42');
        await Promise.resolve();
        expect(enrichment.enrichMovie).toHaveBeenCalledTimes(1);
        await matches.save(identity, { mode: 'provider' });
        finish({ id: 999, overview: 'Late wrong plot' });
        await pending;
        expect(store.selectedItem()?.['info']).toEqual(vodItem.info);
    });
});

describe('enrichVodSelectionWithTmdb', () => {
    it('does nothing when enrichment is disabled', async () => {
        const store = createStore(vodItem);
        const enrichment = createEnrichment({
            isEnabled: jest.fn(() => false),
        } as Partial<TmdbEnrichmentService>);

        await enrichVodSelectionWithTmdb(store, enrichment, '42');

        expect(enrichment.enrichMovie).not.toHaveBeenCalled();
        expect(store.setSelectedItem).not.toHaveBeenCalled();
    });

    it('skips when the selected item does not match the vod id', async () => {
        const store = createStore(vodItem);
        const enrichment = createEnrichment();

        await enrichVodSelectionWithTmdb(store, enrichment, '99');

        expect(enrichment.enrichMovie).not.toHaveBeenCalled();
    });

    it('merges TMDB details into the selected item', async () => {
        const store = createStore(vodItem);
        const enrichment = createEnrichment({
            enrichMovie: jest.fn().mockResolvedValue({
                id: 603,
                overview: 'TMDB overview',
                vote_average: 8.2,
                vote_count: 26000,
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichVodSelectionWithTmdb(store, enrichment, '42');

        expect(enrichment.enrichMovie).toHaveBeenCalledWith({
            tmdbId: 603,
            title: 'Synthetic Movie Alpha',
            originalTitle: 'Synthetic Movie Alpha',
            year: 1999,
            providerSheet: vodItem.info,
            providerPoster: null,
        });
        expect(store.setSelectedItem).toHaveBeenCalledTimes(1);
        const updated = store.setSelectedItem.mock.calls[0][0] as {
            stream_id: string;
            info: { plot: string; rating: number };
        };
        expect(updated.stream_id).toBe('42');
        expect(updated.info.plot).toBe('TMDB overview');
        expect(updated.info.rating).toBe(8.2);
    });

    // C204 c + S2-17-fiche: TMDB parts namesakes with the provider's own
    // sheet (director, length), then the poster its list shows.
    it('hands TMDB the provider sheet and the list poster to part namesakes', async () => {
        const odyssey = {
            ...vodItem.info,
            tmdb_id: '',
            name: 'FR - The Odyssey (2026)',
            o_name: '',
            releasedate: '2026-07-17',
            director: 'Christopher Nolan',
            duration: '02:52:00',
        };
        const poster = 'https://image.tmdb.org/t/p/w600/nolan.jpg';
        const store = createStore({
            stream_id: '42',
            stream_icon: poster,
            info: odyssey,
        });
        const enrichment = createEnrichment();

        await enrichVodSelectionWithTmdb(store, enrichment, '42');

        expect(enrichment.enrichMovie).toHaveBeenCalledTimes(1);
        const query = (enrichment.enrichMovie as jest.Mock).mock
            .calls[0][0] as TmdbSelectionQuery;
        expect(query.providerSheet).toEqual(odyssey);
        expect(query.providerPoster).toBe(poster);
        expect(query).toEqual({
            tmdbId: '',
            title: 'FR - The Odyssey (2026)',
            originalTitle: '',
            year: 2026,
            providerSheet: odyssey,
            providerPoster: poster,
        });
    });

    it('drops the result when the user navigated away mid-flight', async () => {
        const store = createStore(vodItem);
        const enrichment = createEnrichment({
            enrichMovie: jest.fn().mockImplementation(async () => {
                store.replaceItem({ stream_id: '99', info: {} });
                return { id: 603, overview: 'TMDB overview' };
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichVodSelectionWithTmdb(store, enrichment, '42');

        expect(store.setSelectedItem).not.toHaveBeenCalled();
    });

    it('drops a same-id result after its playlist request becomes stale', async () => {
        let isCurrentRequest = true;
        const store = createStore(vodItem);
        const enrichment = createEnrichment({
            enrichMovie: jest.fn().mockImplementation(async () => {
                isCurrentRequest = false;
                store.replaceItem({
                    ...vodItem,
                    info: {
                        ...vodItem.info,
                        name: 'Movie from playlist B',
                        plot: 'Playlist B plot',
                    },
                });
                return { id: 603, overview: 'Playlist A TMDB overview' };
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichVodSelectionWithTmdb(
            store,
            enrichment,
            '42',
            () => isCurrentRequest
        );

        expect(store.setSelectedItem).not.toHaveBeenCalled();
        expect(store.selectedItem()?.['info']).toEqual(
            expect.objectContaining({ plot: 'Playlist B plot' })
        );
    });

    it('keeps provider data when no confident match was found', async () => {
        const store = createStore(vodItem);
        const enrichment = createEnrichment();

        await enrichVodSelectionWithTmdb(store, enrichment, '42');

        expect(store.setSelectedItem).not.toHaveBeenCalled();
    });

    // A real panel answers `info: []` for its newest films (17 Nov 2026):
    // the sheet used to stay on the "metadata unavailable" fallback.
    describe('when the provider sent no sheet', () => {
        const sheetless = {
            stream_id: '42',
            info: [],
            movie_data: {
                stream_id: 42,
                name: 'AR - Synthetic Movie Beta (2026)',
                container_extension: 'mkv',
            },
            name: 'Catalog name',
        };

        it('searches TMDB by the title the catalog shows and fills the sheet', async () => {
            const store = createStore(sheetless);
            const enrichment = createEnrichment({
                enrichMovie: jest.fn().mockResolvedValue({
                    id: 77,
                    overview: 'TMDB overview',
                    poster_path: '/poster.jpg',
                    release_date: '2026-02-01',
                }),
            } as Partial<TmdbEnrichmentService>);

            await enrichVodSelectionWithTmdb(store, enrichment, '42');

            expect(enrichment.enrichMovie).toHaveBeenCalledWith({
                tmdbId: '',
                title: 'AR - Synthetic Movie Beta (2026)',
                originalTitle: '',
                year: 2026,
                // The sheet built from the catalog: nothing in it parts
                // namesakes, and no list poster either.
                providerSheet: {
                    actors: '',
                    age: '',
                    audio: [],
                    backdrop_path: [],
                    bitrate: 0,
                    cast: '',
                    country: '',
                    cover_big: '',
                    description: '',
                    director: '',
                    duration: '',
                    duration_secs: 0,
                    episode_run_time: 0,
                    genre: '',
                    kinopoisk_url: '',
                    movie_image: '',
                    mpaa_rating: '',
                    name: 'AR - Synthetic Movie Beta (2026)',
                    o_name: '',
                    plot: '',
                    rating: '',
                    rating_count_kinopoisk: 0,
                    releasedate: '',
                    tmdb_id: '',
                    video: [],
                    youtube_trailer: '',
                },
                providerPoster: null,
            });
            expect(store.setSelectedItem).toHaveBeenCalledTimes(1);
            const updated = store.setSelectedItem.mock.calls[0][0] as {
                stream_id: string;
                movie_data: unknown;
                info: {
                    name: string;
                    plot: string;
                    movie_image: string;
                    releasedate: string;
                    tmdb_id: number;
                    tmdb_supplied_release_date?: boolean;
                };
            };
            expect(updated.stream_id).toBe('42');
            expect(updated.movie_data).toBe(sheetless.movie_data);
            expect(updated.info.name).toBe('AR - Synthetic Movie Beta (2026)');
            expect(updated.info.plot).toBe('TMDB overview');
            expect(updated.info.movie_image).toContain('/poster.jpg');
            expect(updated.info.tmdb_id).toBe(77);
            // The year came from TMDB, never recorded as a provider fact.
            expect(updated.info.releasedate).toBe('2026-02-01');
            expect(updated.info.tmdb_supplied_release_date).toBe(true);
        });

        it('falls back to the catalog name when movie_data has none', async () => {
            const store = createStore({
                ...sheetless,
                movie_data: { stream_id: 42, name: '  ' },
            });
            const enrichment = createEnrichment();

            await enrichVodSelectionWithTmdb(store, enrichment, '42');

            expect(enrichment.enrichMovie).toHaveBeenCalledWith(
                expect.objectContaining({ title: 'Catalog name', year: null })
            );
        });

        it('searches nothing without any title', async () => {
            const store = createStore({ stream_id: '42', info: [] });
            const enrichment = createEnrichment();

            await enrichVodSelectionWithTmdb(store, enrichment, '42');

            expect(enrichment.enrichMovie).not.toHaveBeenCalled();
            expect(store.setSelectedItem).not.toHaveBeenCalled();
        });

        it('leaves the empty sheet alone when TMDB finds nothing', async () => {
            const store = createStore(sheetless);
            const enrichment = createEnrichment();

            await enrichVodSelectionWithTmdb(store, enrichment, '42');

            expect(enrichment.enrichMovie).toHaveBeenCalledTimes(1);
            expect(store.setSelectedItem).not.toHaveBeenCalled();
            expect(store.selectedItem()?.['info']).toEqual([]);
        });
    });
});

describe('enrichSerialSelectionWithTmdb', () => {
    it('merges TMDB tv details into the selected series', async () => {
        const store = createStore(serialItem);
        const enrichment = createEnrichment({
            enrichTv: jest.fn().mockResolvedValue({
                id: 70523,
                overview: 'TMDB tv overview',
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichSerialSelectionWithTmdb(store, enrichment, '7');

        expect(enrichment.enrichTv).toHaveBeenCalledWith({
            title: 'Synthetic Series Alpha',
            year: 2017,
            providerShowId: '70523',
        });
        const updated = store.setSelectedItem.mock.calls[0][0] as {
            series_id: string;
            info: { plot: string };
        };
        expect(updated.series_id).toBe('7');
        expect(updated.info.plot).toBe('TMDB tv overview');

        // Another panel's name for the show's number.
        const info = { ...serialItem.info, tmdb: '', tmdb_id: 70524 };
        store.replaceItem({ ...serialItem, info });
        await enrichSerialSelectionWithTmdb(store, enrichment, '7');
        expect(enrichment.enrichTv).toHaveBeenLastCalledWith(
            expect.objectContaining({ providerShowId: 70524 })
        );
    });

    // 5-FICHES-F4: two answers waited for at once, not one after the other.
    it.each([
        {
            what: 'its first season',
            name: 'Synthetic Series Alpha',
            episodes: { 10: [{}], 2: [{}] },
            season: 2,
        },
        {
            what: 'its first season, past its extras',
            name: 'Synthetic Series Alpha',
            episodes: { 0: [{ season: 0 }], 1: [{ season: 1 }] },
            season: 1,
        },
        {
            what: 'the season under way',
            name: 'Synthetic Series Alpha',
            episodes: { 1: [{ id: '11' }], 2: [{ id: '21' }] },
            played: 21,
            season: 2,
        },
        {
            what: 'the season its title names',
            name: 'Synthetic Series Alpha (3 season)',
            episodes: { 1: [{ season: 1 }] },
            season: 3,
        },
    ])(
        'asks $what as soon as the show is matched, its page not here yet',
        async ({ name, episodes, season, played }) => {
            const seriesRowsAhead = jest.fn(async () => [
                {
                    contentXtreamId: played ?? 999,
                    contentType: 'episode' as const,
                    positionSeconds: 600,
                    durationSeconds: 2700,
                },
            ]);
            const store = {
                ...createStore({
                    ...serialItem,
                    info: { ...serialItem.info, name },
                    episodes,
                }),
                currentPlaylist: () => ({ id: 'p' }),
                seriesRowsAhead,
            };
            const settled = () => new Promise((done) => setTimeout(done, 0));
            const matches = new TmdbMatchService();
            const askSeasonAhead = jest.fn();
            let matched: ((tmdbId: number) => void) | undefined;
            let page!: (details: null) => void;
            const enrichment = createEnrichment({
                getMatches: async () => matches,
                askSeasonAhead,
                enrichTv: jest.fn((query: TmdbSelectionQuery) => {
                    matched = query.onShowMatched;
                    return new Promise((resolve) => (page = resolve));
                }),
            } as unknown as Partial<TmdbEnrichmentService>);
            let current = true;
            const done = enrichSerialSelectionWithTmdb(
                store,
                enrichment,
                '7',
                () => current
            );
            await settled();
            expect(askSeasonAhead).not.toHaveBeenCalled();
            matched?.(70523);
            await settled();
            expect(seriesRowsAhead).toHaveBeenCalledWith('p', 7);
            expect(askSeasonAhead.mock.calls).toEqual([[70523, season]]);
            // Left meanwhile: nothing more is asked for it.
            matched?.(70523);
            current = false;
            await settled();
            expect(askSeasonAhead).toHaveBeenCalledTimes(1);
            page(null);
            await done;
        }
    );

    it('skips series items without provider info', async () => {
        const store = createStore({ series_id: '7', info: [] });
        const enrichment = createEnrichment();

        await enrichSerialSelectionWithTmdb(store, enrichment, '7');

        expect(enrichment.enrichTv).not.toHaveBeenCalled();
    });

    it('drops a same-id result after its playlist request becomes stale', async () => {
        let isCurrentRequest = true;
        const store = createStore(serialItem);
        const enrichment = createEnrichment({
            enrichTv: jest.fn().mockImplementation(async () => {
                isCurrentRequest = false;
                store.replaceItem({
                    ...serialItem,
                    info: {
                        ...serialItem.info,
                        name: 'Synthetic Series Alpha',
                        plot: 'Playlist B plot',
                    },
                });
                return { id: 70523, overview: 'Playlist A TMDB overview' };
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichSerialSelectionWithTmdb(
            store,
            enrichment,
            '7',
            () => isCurrentRequest
        );

        expect(store.setSelectedItem).not.toHaveBeenCalled();
        expect(store.selectedItem()?.['info']).toEqual(
            expect.objectContaining({ plot: 'Playlist B plot' })
        );
    });
});

// C145 d1 bis (Hugo, 25 Nov 2026 at 21:00): a sheet opened again is drawn
// merged with TMDB in the same task, while nothing it depends on changed.
describe('kept TMDB merges', () => {
    const identity = {
        provider: 'xtream' as const,
        playlistId: 'kept-source',
        mediaType: 'movie' as const,
        itemId: '42',
    };
    function setup() {
        const matches = new TmdbMatchService();
        const kept: XtreamKeptTmdbMerges = {
            cache: createXtreamDetailsAnswerCache(10, 100_000),
            matches: null,
        };
        const memory = {
            kept,
            key: 'vod:kept-source:42',
            providerInfo: vodItem.info,
        };
        const store = {
            ...createStore(vodItem),
            currentPlaylist: () => ({ id: 'kept-source' }),
        };
        const enrichment = createEnrichment({
            language: jest.fn(() => 'fr-FR'),
            getMatches: async () => matches,
            enrichMovie: jest.fn().mockResolvedValue({
                id: 603,
                overview: 'TMDB overview',
                vote_average: 8.2,
            }),
        } as Partial<TmdbEnrichmentService>);
        const served = (selection: SelectionRecord = vodItem) =>
            withKeptTmdbMerge(
                selection,
                vodItem.info,
                { kept, key: memory.key, identity },
                enrichment
            );
        return { matches, kept, memory, store, enrichment, served };
    }
    const plotOf = (item: SelectionRecord | null) =>
        (item?.['info'] as { plot?: string } | undefined)?.plot;

    it('draws a film opened again merged, and leaves it alone when TMDB says the same', async () => {
        const { memory, store, enrichment, served } = setup();
        expect(served()).toBeNull();
        await enrichVodSelectionWithTmdb(
            store,
            enrichment,
            '42',
            () => true,
            memory
        );
        const merged = store.selectedItem();
        expect(plotOf(merged)).toBe('TMDB overview');

        const drawn = served();
        expect(plotOf(drawn)).toBe('TMDB overview');
        expect(drawn?.['info']).toEqual(merged?.['info']);
        store.replaceItem(drawn);
        store.setSelectedItem.mockClear();
        await enrichVodSelectionWithTmdb(
            store,
            enrichment,
            '42',
            () => true,
            memory
        );
        expect(store.setSelectedItem).not.toHaveBeenCalled();
    });

    it("merges a fresh TMDB answer on the provider's sheet, not on the merge on screen", async () => {
        const { memory, store, enrichment, served } = setup();
        await enrichVodSelectionWithTmdb(
            store,
            enrichment,
            '42',
            () => true,
            memory
        );
        store.replaceItem(served());
        (enrichment.enrichMovie as jest.Mock).mockResolvedValue({
            id: 603,
            vote_average: 6.1,
        });
        await enrichVodSelectionWithTmdb(
            store,
            enrichment,
            '42',
            () => true,
            memory
        );
        expect(plotOf(store.selectedItem())).toBe('Provider plot');
        expect(plotOf(served())).toBe('Provider plot');
    });

    it('serves no kept merge once TMDB is off, in another language, matched again or over another sheet', async () => {
        const { matches, memory, store, enrichment, served, kept } = setup();
        await enrichVodSelectionWithTmdb(
            store,
            enrichment,
            '42',
            () => true,
            memory
        );
        expect(served()).not.toBeNull();

        (enrichment.language as jest.Mock).mockReturnValue('en-US');
        expect(served()).toBeNull();
        (enrichment.language as jest.Mock).mockReturnValue('fr-FR');

        (enrichment.isEnabled as jest.Mock).mockReturnValue(false);
        expect(served()).toBeNull();
        (enrichment.isEnabled as jest.Mock).mockReturnValue(true);

        expect(
            withKeptTmdbMerge(
                vodItem,
                { ...vodItem.info, name: 'Renamed by the provider' },
                { kept, key: memory.key, identity },
                enrichment
            )
        ).toBeNull();

        expect(served()).not.toBeNull();
        store.replaceItem(null); // the sheet left: the refresh draws nothing
        await matches.save(identity, { mode: 'manual', tmdbId: 7, title: 'X' });
        expect(served()).toBeNull();
    });

    it('keeps the merge of a title matched by hand for the next opening', async () => {
        const { matches, memory, store, enrichment, served } = setup();
        await enrichVodSelectionWithTmdb(
            store,
            enrichment,
            '42',
            () => true,
            memory
        );
        (enrichment.enrichMovie as jest.Mock).mockResolvedValue({
            id: 7,
            overview: 'Chosen overview',
        });
        await matches.save(identity, { mode: 'manual', tmdbId: 7, title: 'X' });
        expect(plotOf(store.selectedItem())).toBe('Chosen overview');
        expect(plotOf(served())).toBe('Chosen overview');
    });

    it('draws a series opened again merged, from its own sheet', async () => {
        const matches = new TmdbMatchService();
        const kept: XtreamKeptTmdbMerges = {
            cache: createXtreamDetailsAnswerCache(10, 100_000),
            matches: null,
        };
        const memory = {
            kept,
            key: 'series:kept-source:7',
            providerInfo: serialItem.info,
        };
        const store = {
            ...createStore(serialItem),
            currentPlaylist: () => ({ id: 'kept-source' }),
            resetTmdbSeasonMetadata: jest.fn(),
        };
        const enrichment = createEnrichment({
            language: jest.fn(() => 'fr-FR'),
            getMatches: async () => matches,
            enrichTv: jest
                .fn()
                .mockResolvedValue({ id: 70523, overview: 'TMDB tv overview' }),
        } as Partial<TmdbEnrichmentService>);
        const seriesIdentity = {
            ...identity,
            mediaType: 'tv' as const,
            itemId: '7',
        };
        await enrichSerialSelectionWithTmdb(
            store,
            enrichment,
            '7',
            () => true,
            memory
        );
        const drawn = withKeptTmdbMerge(
            serialItem,
            serialItem.info,
            { kept, key: memory.key, identity: seriesIdentity },
            enrichment
        );
        expect(plotOf(drawn)).toBe('TMDB tv overview');
        store.replaceItem(drawn);
        store.setSelectedItem.mockClear();
        await enrichSerialSelectionWithTmdb(
            store,
            enrichment,
            '7',
            () => true,
            memory
        );
        expect(store.setSelectedItem).not.toHaveBeenCalled();
        expect(enrichment.enrichTv).toHaveBeenLastCalledWith(
            expect.objectContaining({ title: 'Synthetic Series Alpha' })
        );
    });
});

describe('enrichSerialSeasonWithTmdb', () => {
    function seasonSliceItem(
        name: string,
        episodes: Record<
            string,
            { episode_num: number; season: number; title?: string }[]
        >
    ) {
        return {
            series_id: '7',
            info: { ...serialItem.info, name, tmdb_id: 82856 },
            episodes: Object.fromEntries(
                Object.entries(episodes).map(([key, list]) => [
                    key,
                    list.map((episode) => ({
                        id: `${key}-${episode.episode_num}`,
                        title: `Episode ${episode.episode_num}`,
                        ...episode,
                    })),
                ])
            ),
        };
    }

    it.each(['provider', 'manual'] as const)(
        'skips the provider season while the saved choice is %s',
        async (mode) => {
            const store = {
                ...createStore(
                    seasonSliceItem('Synthetic Series Alpha', {
                        '1': [{ episode_num: 1, season: 1 }],
                    })
                ),
                currentPlaylist: () => ({ id: 'season-source' }),
            };
            const matches = new TmdbMatchService();
            await matches.save(
                {
                    provider: 'xtream',
                    playlistId: 'season-source',
                    mediaType: 'tv',
                    itemId: '7',
                },
                mode === 'provider'
                    ? { mode }
                    : { mode, tmdbId: 999, title: 'Other show' }
            );
            const enrichment = createEnrichment({
                getMatches: async () => matches,
            });
            await enrichSerialSeasonWithTmdb(store, enrichment, '1');
            expect(enrichment.getSeason).not.toHaveBeenCalled();
            expect(store.setSelectedItem).not.toHaveBeenCalled();
        }
    );

    it.each(['provider', 'manual', 'auto'] as const)(
        'drops an in-flight season after choosing %s even if the TMDB ID is unchanged',
        async (mode) => {
            const store = {
                ...createStore(
                    seasonSliceItem('Synthetic Series Alpha', {
                        '1': [{ episode_num: 1, season: 1 }],
                    })
                ),
                currentPlaylist: () => ({ id: 'season-source' }),
            };
            const matches = new TmdbMatchService();
            let finish!: (value: { overview: string; episodes: [] }) => void;
            const enrichment = createEnrichment({
                getMatches: async () => matches,
                getSeason: jest.fn(
                    () =>
                        new Promise((resolve) => {
                            finish = resolve;
                        })
                ),
            });
            const pending = enrichSerialSeasonWithTmdb(store, enrichment, '1');
            await Promise.resolve();
            expect(enrichment.getSeason).toHaveBeenCalledTimes(1);
            await matches.save(
                {
                    provider: 'xtream',
                    playlistId: 'season-source',
                    mediaType: 'tv',
                    itemId: '7',
                },
                mode === 'auto'
                    ? null
                    : mode === 'provider'
                      ? { mode }
                      : { mode, tmdbId: 82856, title: 'Synthetic Series Alpha' }
            );
            finish({ overview: 'Stale season', episodes: [] });
            await pending;
            expect(store.setSelectedItem).not.toHaveBeenCalled();
        }
    );

    it('fetches the title-marked season for a renumbered single-season slice', async () => {
        const store = createStore(
            seasonSliceItem('Synthetic Series Alpha (2 season)', {
                '1': [{ episode_num: 1, season: 1 }],
            })
        );
        const enrichment = createEnrichment({
            getSeason: jest.fn().mockResolvedValue({
                episodes: [{ episode_number: 1, name: 'The Marshal' }],
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichSerialSeasonWithTmdb(store, enrichment, '1');

        expect(enrichment.getSeason).toHaveBeenCalledWith(82856, 2);
        const updated = store.setSelectedItem.mock.calls[0][0] as {
            episodes: Record<string, { title: string }[]>;
        };
        expect(updated.episodes['1'][0].title).toBe('The Marshal');
    });

    it('keeps provider numbering for multi-season items despite a marker', async () => {
        const store = createStore(
            seasonSliceItem('Synthetic Series Alpha (2 season)', {
                '1': [{ episode_num: 1, season: 1 }],
                '2': [{ episode_num: 1, season: 2 }],
            })
        );
        const enrichment = createEnrichment();

        await enrichSerialSeasonWithTmdb(store, enrichment, '1');

        expect(enrichment.getSeason).toHaveBeenCalledWith(82856, 1);
    });

    it('keeps provider numbering when the title has no marker', async () => {
        const store = createStore(
            seasonSliceItem('Synthetic Series Alpha', {
                '1': [{ episode_num: 1, season: 1 }],
            })
        );
        const enrichment = createEnrichment();

        await enrichSerialSeasonWithTmdb(store, enrichment, '1');

        expect(enrichment.getSeason).toHaveBeenCalledWith(82856, 1);
    });

    it('stores the TMDB season overview for the description fallback', async () => {
        const store = createStore(
            seasonSliceItem('Synthetic Series Alpha', {
                '1': [{ episode_num: 1, season: 1 }],
            })
        );
        const enrichment = createEnrichment({
            getSeason: jest.fn().mockResolvedValue({
                overview: 'Synthetic Series Alpha and the Child continue.',
                episodes: [{ episode_number: 1, name: 'The Marshal' }],
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichSerialSeasonWithTmdb(store, enrichment, '1');

        const updated = store.setSelectedItem.mock.calls[0][0] as {
            episodes: Record<string, { title: string }[]>;
            tmdb_season_overviews: Record<string, string>;
        };
        expect(updated.episodes['1'][0].title).toBe('The Marshal');
        expect(updated.tmdb_season_overviews).toEqual({
            '1': 'Synthetic Series Alpha and the Child continue.',
        });
    });

    // #27 (window 5, 21 Nov 2026 at 01:57): « NF - Lost in Space - S01E01 »
    // only repeats the series and the number — TMDB's name replaces it, and
    // the next run, seeing that name, writes nothing more.
    it('names an episode whose title only repeats the series and the number', async () => {
        const store = createStore(
            seasonSliceItem('NF - Synthetic Series Alpha', {
                '1': [
                    {
                        episode_num: 1,
                        season: 1,
                        title: 'NF - Synthetic Series Alpha - S01E01',
                    },
                    {
                        episode_num: 2,
                        season: 1,
                        title: 'NF - Synthetic Series Alpha - S01E02 - Own name',
                    },
                ],
            })
        );
        const enrichment = createEnrichment({
            getSeason: jest.fn().mockResolvedValue({
                episodes: [
                    { episode_number: 1, name: 'The Marshal' },
                    { episode_number: 2, name: 'The Child' },
                ],
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichSerialSeasonWithTmdb(store, enrichment, '1');

        const updated = store.setSelectedItem.mock.calls[0][0] as {
            episodes: Record<string, { title: string }[]>;
        };
        expect(updated.episodes['1'].map((e) => e.title)).toEqual([
            'The Marshal',
            'NF - Synthetic Series Alpha - S01E02 - Own name',
        ]);
        await enrichSerialSeasonWithTmdb(store, enrichment, '1');
        expect(store.setSelectedItem).toHaveBeenCalledTimes(1);
    });

    it('patches only the overview when TMDB returns no episodes', async () => {
        const store = createStore(
            seasonSliceItem('Synthetic Series Alpha', {
                '1': [{ episode_num: 1, season: 1 }],
            })
        );
        const enrichment = createEnrichment({
            getSeason: jest.fn().mockResolvedValue({
                overview: 'Season overview only.',
                episodes: [],
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichSerialSeasonWithTmdb(store, enrichment, '1');

        const updated = store.setSelectedItem.mock.calls[0][0] as {
            episodes: Record<string, { title: string }[]>;
            tmdb_season_overviews: Record<string, string>;
        };
        expect(updated.episodes['1'][0].title).toBe('Episode 1');
        expect(updated.tmdb_season_overviews).toEqual({
            '1': 'Season overview only.',
        });
    });

    it('converges: a repeat cache-served run does not rewrite the selection', async () => {
        const store = createStore(
            seasonSliceItem('Synthetic Series Alpha', {
                '1': [{ episode_num: 1, season: 1 }],
            })
        );
        const enrichment = createEnrichment({
            getSeason: jest.fn().mockResolvedValue({
                overview: 'Season overview.',
                episodes: [{ episode_number: 1, name: 'The Marshal' }],
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichSerialSeasonWithTmdb(store, enrichment, '1');
        expect(store.setSelectedItem).toHaveBeenCalledTimes(1);

        // The selection effect re-fires after every write; the second run
        // sees already-merged data and must not write again.
        await enrichSerialSeasonWithTmdb(store, enrichment, '1');
        expect(store.setSelectedItem).toHaveBeenCalledTimes(1);
    });

    it('stores the TMDB season poster as a full w342 URL beside the overview', async () => {
        const store = createStore(
            seasonSliceItem('Synthetic Series Alpha', {
                '1': [{ episode_num: 1, season: 1 }],
            })
        );
        const enrichment = createEnrichment({
            getSeason: jest.fn().mockResolvedValue({
                overview: 'Season overview.',
                poster_path: '/season-one.jpg',
                episodes: [{ episode_number: 1, name: 'The Marshal' }],
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichSerialSeasonWithTmdb(store, enrichment, '1');

        const updated = store.setSelectedItem.mock.calls[0][0] as {
            tmdb_season_posters: Record<string, string>;
        };
        expect(updated.tmdb_season_posters).toEqual({
            '1': 'https://image.tmdb.org/t/p/w342/season-one.jpg',
        });
    });

    it('patches only the poster when TMDB returns neither episodes nor overview', async () => {
        const store = createStore(
            seasonSliceItem('Synthetic Series Alpha', {
                '1': [{ episode_num: 1, season: 1 }],
            })
        );
        const enrichment = createEnrichment({
            getSeason: jest.fn().mockResolvedValue({
                poster_path: '/season-one.jpg',
                episodes: [],
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichSerialSeasonWithTmdb(store, enrichment, '1');

        expect(store.setSelectedItem).toHaveBeenCalledTimes(1);
        const updated = store.setSelectedItem.mock.calls[0][0] as {
            episodes: Record<string, { title: string }[]>;
            tmdb_season_overviews?: Record<string, string>;
            tmdb_season_posters: Record<string, string>;
        };
        expect(updated.episodes['1'][0].title).toBe('Episode 1');
        expect(updated.tmdb_season_overviews).toBeUndefined();
        expect(updated.tmdb_season_posters).toEqual({
            '1': 'https://image.tmdb.org/t/p/w342/season-one.jpg',
        });

        // Convergence: the same cache-served poster writes nothing again.
        await enrichSerialSeasonWithTmdb(store, enrichment, '1');
        expect(store.setSelectedItem).toHaveBeenCalledTimes(1);
    });

    it('does not store a season poster when TMDB has none', async () => {
        const store = createStore(
            seasonSliceItem('Synthetic Series Alpha', {
                '1': [{ episode_num: 1, season: 1 }],
            })
        );
        const enrichment = createEnrichment({
            getSeason: jest.fn().mockResolvedValue({
                overview: 'Season overview.',
                poster_path: null,
                episodes: [],
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichSerialSeasonWithTmdb(store, enrichment, '1');

        const updated = store.setSelectedItem.mock.calls[0][0] as {
            tmdb_season_posters?: Record<string, string>;
        };
        expect(updated.tmdb_season_posters).toBeUndefined();
    });

    it('does not store a blank TMDB season overview', async () => {
        const store = createStore(
            seasonSliceItem('Synthetic Series Alpha', {
                '1': [{ episode_num: 1, season: 1 }],
            })
        );
        const enrichment = createEnrichment({
            getSeason: jest.fn().mockResolvedValue({
                overview: '   ',
                episodes: [{ episode_number: 1, name: 'The Marshal' }],
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichSerialSeasonWithTmdb(store, enrichment, '1');

        const updated = store.setSelectedItem.mock.calls[0][0] as {
            tmdb_season_overviews?: Record<string, string>;
        };
        expect(updated.tmdb_season_overviews).toBeUndefined();
    });

    it('drops a same-id season result after its playlist becomes stale', async () => {
        let isCurrentPlaylist = true;
        const store = createStore(
            seasonSliceItem('Synthetic Series Alpha', {
                '1': [{ episode_num: 1, season: 1 }],
            })
        );
        const enrichment = createEnrichment({
            getSeason: jest.fn().mockImplementation(async () => {
                isCurrentPlaylist = false;
                store.replaceItem(
                    seasonSliceItem('Synthetic Series Alpha', {
                        '1': [{ episode_num: 1, season: 1 }],
                    })
                );
                return {
                    episodes: [
                        { episode_number: 1, name: 'Playlist A episode' },
                    ],
                };
            }),
        } as Partial<TmdbEnrichmentService>);

        await enrichSerialSeasonWithTmdb(
            store,
            enrichment,
            '1',
            () => isCurrentPlaylist
        );

        expect(store.setSelectedItem).not.toHaveBeenCalled();
        expect(
            (
                store.selectedItem()?.['episodes'] as Record<
                    string,
                    { title: string }[]
                >
            )['1'][0].title
        ).toBe('Episode 1');
    });
});
