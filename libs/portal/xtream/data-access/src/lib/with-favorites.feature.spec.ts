import { TmdbMatchService } from '@iptvnator/services/tmdb-match';
import {
    RuntimeCapabilitiesService,
    type TmdbEnrichmentService,
} from '@iptvnator/services';
import {
    enrichSerialSelectionWithTmdb,
    enrichVodSelectionWithTmdb,
} from './stores/xtream-tmdb-enrichment';
import {
    xtreamDetailContentMetadata,
    preserveXtreamProviderIdentity,
    type XtreamDetailMetadataSource,
} from './xtream-content-metadata.util';
import { noteCollectionWrite } from '@iptvnator/portal/shared/util/tokens';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { TranslateService } from '@ngx-translate/core';
import { TestBed } from '@angular/core/testing';
import { patchState, signalStore } from '@ngrx/signals';
import { XTREAM_DATA_SOURCE } from './data-sources/xtream-data-source.interface';
import { XtreamSeenFavorites } from './seen-favorites';
import { withFavorites } from './with-favorites.feature';

jest.mock('@iptvnator/portal/shared/util', () => ({
    createLogger: () => ({
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
    }),
}));

const createTestFavoritesStore = () =>
    signalStore({ protectedState: false }, withFavorites());
let TestFavoritesStore: ReturnType<typeof createTestFavoritesStore>;
beforeEach(() => {
    TestFavoritesStore = createTestFavoritesStore();
});

describe('withFavorites', () => {
    const originalElectron = window.electron;
    const snackBar = { open: jest.fn().mockResolvedValue(null) };
    const translate = { instant: jest.fn((key: string) => key) };
    const runtime = { supportsXtreamSqliteDataSource: false };
    let store: InstanceType<typeof TestFavoritesStore>;
    let dataSource: {
        addFavorite: jest.Mock;
        getContentByXtreamId: jest.Mock;
        isFavorite: jest.Mock;
        removeFavorite: jest.Mock;
    };

    beforeEach(() => {
        snackBar.open.mockClear();
        runtime.supportsXtreamSqliteDataSource = false;
        dataSource = {
            addFavorite: jest.fn().mockResolvedValue(undefined),
            getContentByXtreamId: jest.fn(),
            isFavorite: jest.fn().mockResolvedValue(false),
            removeFavorite: jest.fn().mockResolvedValue(undefined),
        };

        TestBed.configureTestingModule({
            providers: [
                TestFavoritesStore,
                { provide: LazySnackBar, useValue: snackBar },
                { provide: TranslateService, useValue: translate },
                { provide: RuntimeCapabilitiesService, useValue: runtime },
                {
                    provide: XTREAM_DATA_SOURCE,
                    useValue: dataSource,
                },
            ],
        });

        store = TestBed.inject(TestFavoritesStore);
    });

    afterEach(() => {
        localStorage.clear();
        Object.defineProperty(window, 'electron', {
            configurable: true,
            writable: true,
            value: originalElectron,
        });
    });

    it('uses the provider reference for a received favorite without a catalog row on the phone', async () => {
        dataSource.getContentByXtreamId.mockResolvedValue(null);
        dataSource.isFavorite.mockResolvedValue(true);
        const identity = { tmdbId: 100, releaseYear: 1995 };
        await store.checkFavoriteStatus(
            42,
            'synthetic-source',
            'movie',
            identity
        );
        expect(store.isFavorite()).toBe(true);
        await store.toggleFavorite(
            42,
            'synthetic-source',
            'movie',
            undefined,
            identity
        );
        expect(dataSource.removeFavorite).toHaveBeenCalledWith(
            { id: 42, providerId: 42, type: 'movie', identity },
            'synthetic-source'
        );
        expect(store.isFavorite()).toBe(false);
    });

    it('refreshes the active heart after a durable favorite change and detaches on destroy', async () => {
        dataSource.getContentByXtreamId.mockResolvedValue({ id: 42 });
        dataSource.isFavorite.mockResolvedValue(true);
        await store.checkFavoriteStatus(42, 'synthetic-source', 'movie');
        expect(store.isFavorite()).toBe(true);
        dataSource.isFavorite.mockResolvedValue(false);
        window.dispatchEvent(new Event('iptvnator-favorites-changed'));
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(store.isFavorite()).toBe(false);
        const calls = dataSource.isFavorite.mock.calls.length;
        TestBed.resetTestingModule();
        window.dispatchEvent(new Event('iptvnator-favorites-changed'));
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(dataSource.isFavorite).toHaveBeenCalledTimes(calls);
    });

    it.each(['movie', 'series'] as const)(
        'keeps an existing SQLite %s favorite usable after an explicit TMDB correction',
        async (type) => {
            runtime.supportsXtreamSqliteDataSource = true;
            const matches = new TmdbMatchService();
            const identity = {
                provider: 'xtream' as const,
                playlistId: 'synthetic-source',
                mediaType:
                    type === 'movie' ? ('movie' as const) : ('tv' as const),
                itemId: '42',
            };
            let selected: Record<string, unknown> = {
                stream_id: '42',
                series_id: '42',
                info: {
                    name: 'Synthetic Provider Alpha',
                    releasedate: '2024-02-03',
                    releaseDate: '2024-02-03',
                },
            };
            const selectionStore = {
                selectedItem: () => selected,
                setSelectedItem: (value: Record<string, unknown> | null) => {
                    selected = value ?? {};
                },
                currentPlaylist: () => ({ id: 'synthetic-source' }),
            };
            const enrich = jest.fn(async () => ({
                id: matches.read(identity)?.mode === 'manual' ? 900202 : 900101,
                overview: 'Synthetic description',
            }));
            const enrichment = {
                isEnabled: () => true,
                getMatches: async () => matches,
                enrichMovie: enrich,
                enrichTv: enrich,
            } as unknown as TmdbEnrichmentService;
            const run = () =>
                type === 'movie'
                    ? enrichVodSelectionWithTmdb(
                          selectionStore,
                          enrichment,
                          '42'
                      )
                    : enrichSerialSelectionWithTmdb(
                          selectionStore,
                          enrichment,
                          '42'
                      );
            // The original automatic ID was already backfilled into the content row.
            dataSource.getContentByXtreamId.mockImplementation(
                async (_id, _playlist, _type, expected) =>
                    expected?.tmdbId !== undefined && expected.tmdbId !== 900101
                        ? null
                        : { id: 7, tmdb_id: 900101 }
            );
            dataSource.isFavorite.mockResolvedValue(true);
            await run();
            await matches.save(identity, {
                mode: 'manual',
                tmdbId: 900202,
                title: 'Synthetic Selected Alpha',
            });
            expect((selected['info'] as { tmdb_id: number }).tmdb_id).toBe(
                900202
            );
            const metadata =
                xtreamDetailContentMetadata(
                    selected['info'] as XtreamDetailMetadataSource
                ) ?? undefined;
            await store.checkFavoriteStatus(
                42,
                'synthetic-source',
                type,
                metadata
            );
            expect(store.isFavorite()).toBe(true);
            expect(
                await store.toggleFavorite(
                    42,
                    'synthetic-source',
                    type,
                    undefined,
                    metadata
                )
            ).toBe(false);
            expect(dataSource.removeFavorite).toHaveBeenCalledWith(
                { id: 7, providerId: 42, type },
                'synthetic-source'
            );
            expect(dataSource.addFavorite).not.toHaveBeenCalled();
        }
    );

    it('still rejects a reused provider ID when manual display metadata hides the contrary provider claim', async () => {
        runtime.supportsXtreamSqliteDataSource = true;
        const corrected = preserveXtreamProviderIdentity(
            { tmdb_id: 900303 },
            { tmdb_id: 900202 },
            true
        );
        const identity = xtreamDetailContentMetadata(corrected) ?? undefined;
        dataSource.getContentByXtreamId.mockImplementation(
            async (_id, _playlist, _type, expected) =>
                expected?.tmdbId !== undefined && expected.tmdbId !== 900101
                    ? null
                    : { id: 7 }
        );
        dataSource.isFavorite.mockResolvedValue(true);
        await store.checkFavoriteStatus(
            42,
            'synthetic-source',
            'movie',
            identity
        );
        expect(store.isFavorite()).toBe(false);
        expect(
            await store.toggleFavorite(
                42,
                'synthetic-source',
                'movie',
                undefined,
                identity
            )
        ).toBe(false);
        expect(dataSource.removeFavorite).not.toHaveBeenCalled();
        expect(dataSource.addFavorite).not.toHaveBeenCalled();
    });

    it('reports a conflict without mutating when every SQLite duplicate contradicts the detail identity', async () => {
        runtime.supportsXtreamSqliteDataSource = true;
        dataSource.getContentByXtreamId.mockImplementation(
            async (_id, _playlist, _type, identity) =>
                identity ? null : { id: 1 }
        );
        await store.toggleFavorite(42, 'p1', 'movie', undefined, {
            tmdbId: 100,
        });
        expect(snackBar.open).toHaveBeenCalledWith(
            'PORTALS.FAVORITE_IDENTITY_CONFLICT',
            undefined,
            { duration: 6000 }
        );
        expect(dataSource.addFavorite).not.toHaveBeenCalled();
        expect(dataSource.removeFavorite).not.toHaveBeenCalled();
    });

    // DEFAUT-ETOILE-ANNEE: the row had kept 2024 from an earlier sheet, the
    // provider says 2026 since. Its name in the list is still the row's: the
    // same film. The catalogue drops the row's facts when that name changes.
    it.each([
        ['the same film once its list still names it so', 'FR - Alpha', true],
        ['another film once its list names it otherwise', 'FR - Beta', false],
    ])(
        'takes a sheet whose year and TMDB id are no longer the kept ones for %s',
        async (_label, listTitle, same) => {
            runtime.supportsXtreamSqliteDataSource = true;
            dataSource.getContentByXtreamId.mockImplementation(
                async (_id, _playlist, _type, identity) =>
                    identity ? null : { id: 7, title: 'FR - Alpha' }
            );
            dataSource.isFavorite.mockResolvedValue(true);
            const facts = { tmdbId: 900, releaseYear: 2026 };
            const identity = { ...facts, listTitle };

            await store.checkFavoriteStatus(42, 'p1', 'movie', identity);
            expect(store.isFavorite()).toBe(same);
            // The base is asked for the facts alone: it knows no list name.
            expect(dataSource.getContentByXtreamId.mock.calls[0]).toEqual([
                42,
                'p1',
                'movie',
                facts,
            ]);

            await store.toggleFavorite(42, 'p1', 'movie', undefined, identity);
            expect(store.isFavorite()).toBe(false);
            expect(dataSource.removeFavorite.mock.calls).toEqual(
                same ? [[{ id: 7, providerId: 42, type: 'movie' }, 'p1']] : []
            );
            expect(snackBar.open.mock.calls.map(([said]) => said)).toEqual(
                same ? [] : ['PORTALS.FAVORITE_IDENTITY_CONFLICT']
            );
        }
    );

    it('does not publish a late toggle into a different displayed duplicate identity', async () => {
        runtime.supportsXtreamSqliteDataSource = true;
        let resolveOld!: (value: { id: number }) => void;
        const old = new Promise<{ id: number }>((resolve) => {
            resolveOld = resolve;
        });
        dataSource.getContentByXtreamId.mockImplementation(
            (_id, _playlist, _type, identity) =>
                identity?.tmdbId === 100 ? old : Promise.resolve({ id: 2 })
        );
        const toggling = store.toggleFavorite(42, 'p1', 'movie', undefined, {
            tmdbId: 100,
        });
        await store.checkFavoriteStatus(42, 'p1', 'movie', { tmdbId: 200 });
        resolveOld({ id: 1 });
        await toggling;
        expect(dataSource.addFavorite).toHaveBeenCalledWith(
            { id: 1, providerId: 42, type: 'movie' },
            'p1',
            undefined
        );
        expect(store.isFavorite()).toBe(false);
    });

    describe('a heart clicked while the detail view checks its status again', () => {
        // Hugo, 18 Nov 2026 (R2): the heart of a film detail did not change
        // now and then. When the detail info arrives, the metadata backfill
        // checks the status again; started after the click, that check read
        // the state from before the click's write, and as the newer request
        // it was the one published — the heart stayed as it was.
        const identity = { tmdbId: 949, releaseYear: 1995 };
        const settle = async () => {
            for (let i = 0; i < 10; i++) {
                await new Promise((resolve) => setTimeout(resolve, 0));
            }
        };
        let stored: boolean;
        let finishWrite: () => void;
        /** The grid's stars under the sheet (5-ETOILES-RETOUR-VIDES-F3). */
        const gridStars = () => [
            ...(TestBed.inject(XtreamSeenFavorites).of('p1', 'movie')?.ids ??
                []),
        ];
        const gridShowed = (...ids: string[]) =>
            TestBed.inject(XtreamSeenFavorites).keep({
                playlistId: 'p1',
                type: 'movie',
                ids: new Set(ids),
                gone: new Set(),
            });

        beforeEach(() => {
            stored = true;
            dataSource.isFavorite.mockImplementation(async () => stored);
            const write = (next: boolean) =>
                new Promise<void>((resolve) => {
                    finishWrite = () => {
                        stored = next;
                        noteCollectionWrite('favorites');
                        resolve();
                    };
                });
            dataSource.removeFavorite.mockImplementation(() => write(false));
            dataSource.addFavorite.mockImplementation(() => write(true));
        });

        it.each([
            ['the same identity', identity],
            ['no identity yet (the info had not come)', undefined],
        ])(
            'shows the written state when the click had %s',
            async (_case, clickIdentity) => {
                await store.checkFavoriteStatus(42, 'p1', 'movie');
                expect(store.isFavorite()).toBe(true);
                const toggling = store.toggleFavorite(
                    42,
                    'p1',
                    'movie',
                    undefined,
                    clickIdentity
                );
                await settle();
                expect(dataSource.removeFavorite).toHaveBeenCalledTimes(1);
                // The backfill's check reads before the write ends.
                await store.checkFavoriteStatus(42, 'p1', 'movie', identity);
                finishWrite();
                await toggling;
                await settle();
                expect(stored).toBe(false);
                expect(store.isFavorite()).toBe(false);
            }
        );

        it('shows the star at the click, before the base has read or written anything', async () => {
            stored = false;
            gridShowed('7');
            await store.checkFavoriteStatus(42, 'p1', 'movie', identity);
            let answer: (row: { id: number }) => void = () => undefined;
            dataSource.getContentByXtreamId.mockReturnValueOnce(
                new Promise((resolve) => (answer = resolve))
            );
            const toggling = store.toggleFavorite(
                42,
                'p1',
                'movie',
                undefined,
                identity
            );
            expect(store.isFavorite()).toBe(true);
            expect(gridStars()).toEqual(['7', '42']);
            await settle();
            // A check that reads before the write does not take it back.
            await store.checkFavoriteStatus(42, 'p1', 'movie', identity);
            expect(store.isFavorite()).toBe(true);
            answer({ id: 42 });
            await settle();
            finishWrite();
            await toggling;
            await settle();
            expect(stored).toBe(true);
            expect(store.isFavorite()).toBe(true);
            // Its own write does not make them out of date.
            expect(gridStars()).toEqual(['7', '42']);
        });

        it.each(['getContentByXtreamId', 'isFavorite', 'addFavorite'] as const)(
            'takes the star back when %s fails, and says so once',
            async (step) => {
                stored = false;
                gridShowed('7');
                await store.checkFavoriteStatus(42, 'p1', 'movie', identity);
                dataSource[step].mockRejectedValueOnce(new Error('busy'));
                const toggling = store
                    .toggleFavorite(42, 'p1', 'movie', undefined, identity)
                    .catch(() => undefined);
                expect(store.isFavorite()).toBe(true);
                await toggling;
                expect(store.isFavorite()).toBe(false);
                expect(gridStars()).toEqual(['7']);
                expect(snackBar.open.mock.calls).toEqual([
                    [
                        'PORTALS.FAVORITE_SAVE_FAILED',
                        undefined,
                        { duration: 6000 },
                    ],
                ]);
            }
        );

        it.each([
            ['the same title, its identity come since, says so', undefined, 1],
            ['another title under its number is silent', { tmdbId: 100 }, 0],
        ])('a refused write: %s', async (_case, clickIdentity, messages) => {
            stored = false;
            await store.checkFavoriteStatus(42, 'p1', 'movie', clickIdentity);
            let refuse: (error: Error) => void = () => undefined;
            dataSource.addFavorite.mockReturnValueOnce(
                new Promise<void>((_resolve, reject) => (refuse = reject))
            );
            const toggling = store.toggleFavorite(
                42,
                'p1',
                'movie',
                undefined,
                clickIdentity
            );
            await settle();
            await store.checkFavoriteStatus(42, 'p1', 'movie', identity);
            refuse(new Error('busy'));
            await toggling;
            await settle();
            expect(store.isFavorite()).toBe(false);
            expect(snackBar.open).toHaveBeenCalledTimes(messages);
        });

        it('waits for the base when the status on screen was never read', async () => {
            stored = true;
            gridShowed('7', '42');
            const toggling = store.toggleFavorite(42, 'p1', 'movie');
            expect(store.isFavorite()).toBe(false);
            expect(gridStars()).toEqual(['7', '42']);
            await settle();
            // A check that reads before the write does not light it up.
            await store.checkFavoriteStatus(42, 'p1', 'movie');
            expect(store.isFavorite()).toBe(false);
            finishWrite();
            await toggling;
            await settle();
            expect(stored).toBe(false);
            expect(store.isFavorite()).toBe(false);
            expect(gridStars()).toEqual(['7']);
        });

        it('shows the click again on a title reopened before its write is over', async () => {
            stored = false;
            const click = () =>
                store.toggleFavorite(42, 'p1', 'movie', undefined, identity);
            await store.checkFavoriteStatus(42, 'p1', 'movie', identity);
            const first = click();
            await settle();
            await store.checkFavoriteStatus(7, 'p1', 'movie');
            expect(store.isFavorite()).toBe(false);
            // Back on it: at once, without the base; and a click turns it.
            void store.checkFavoriteStatus(42, 'p1', 'movie', identity);
            expect(store.isFavorite()).toBe(true);
            const second = click();
            expect(store.isFavorite()).toBe(false);
            finishWrite();
            await settle();
            finishWrite();
            await Promise.all([first, second]);
            await settle();
            expect(stored).toBe(false);
            expect(store.isFavorite()).toBe(false);
        });

        it('turns a double click into on then off, never the same write twice', async () => {
            stored = false;
            await store.checkFavoriteStatus(42, 'p1', 'movie', identity);
            const first = store.toggleFavorite(
                42,
                'p1',
                'movie',
                undefined,
                identity
            );
            const second = store.toggleFavorite(
                42,
                'p1',
                'movie',
                undefined,
                identity
            );
            expect(store.isFavorite()).toBe(false);
            await settle();
            finishWrite();
            await settle();
            // The first write is over, the star still shows the second click.
            expect(stored).toBe(true);
            expect(store.isFavorite()).toBe(false);
            finishWrite();
            await Promise.all([first, second]);
            await settle();
            expect(dataSource.addFavorite).toHaveBeenCalledTimes(1);
            expect(dataSource.removeFavorite).toHaveBeenCalledTimes(1);
            expect(stored).toBe(false);
            expect(store.isFavorite()).toBe(false);
        });
    });

    // 5-FICHE-ETOILE-DE-LA-FICHE-D-AVANT-F3: opened after a favourite, a
    // sheet showed its star lit until the base had answered twice.
    describe('the star of a sheet opened after a favourite', () => {
        let answer: (isFavorite: boolean) => void;
        const seenFilms = (...ids: string[]) =>
            TestBed.inject(XtreamSeenFavorites).keep({
                playlistId: 'p1',
                type: 'movie',
                ids: new Set(ids),
                gone: new Set(),
            });

        beforeEach(async () => {
            dataSource.getContentByXtreamId.mockImplementation(
                async (id: number) => ({ id })
            );
            dataSource.isFavorite.mockResolvedValue(true);
            await store.checkFavoriteStatus(42, 'p1', 'movie');
            expect(store.isFavorite()).toBe(true);
            dataSource.isFavorite.mockImplementation(
                () => new Promise((resolve) => (answer = resolve))
            );
        });

        it.each([
            ['off while nothing is known of it', null, false],
            ['lit when the pages have read it lit', ['7'], true],
            ['off when the pages have read it off', ['42'], false],
        ])('is %s, and the base has the last word', async (_case, ids, lit) => {
            if (ids) seenFilms(...ids);
            const checking = store.checkFavoriteStatus(7, 'p1', 'movie');
            expect(store.isFavorite()).toBe(lit);
            await new Promise((resolve) => setTimeout(resolve, 0));
            answer(!lit);
            await checking;
            expect(store.isFavorite()).toBe(!lit);
        });

        it('turns at the click when the pages have read it', async () => {
            seenFilms('7');
            void store.checkFavoriteStatus(7, 'p1', 'movie');
            const toggling = store.toggleFavorite(7, 'p1', 'movie');
            expect(store.isFavorite()).toBe(false);
            await new Promise((resolve) => setTimeout(resolve, 0));
            answer(true);
            await toggling;
            expect(dataSource.removeFavorite).toHaveBeenCalledTimes(1);
            expect(store.isFavorite()).toBe(false);
        });

        it('leaves a click to the base while nothing is known of it', async () => {
            void store.checkFavoriteStatus(7, 'p1', 'movie');
            const toggling = store.toggleFavorite(7, 'p1', 'movie');
            await new Promise((resolve) => setTimeout(resolve, 0));
            // Saved already: what was shown meanwhile was no answer.
            answer(true);
            await toggling;
            expect(dataSource.removeFavorite).toHaveBeenCalledTimes(1);
            expect(store.isFavorite()).toBe(false);
        });

        it('does not blink when the same title is checked again with its identity', async () => {
            seenFilms('7');
            void store.checkFavoriteStatus(42, 'p1', 'movie', { tmdbId: 949 });
            expect(store.isFavorite()).toBe(true);
        });
    });

    it('resolves the displayed SQLite identity for status and toggle across conflicting duplicates', async () => {
        runtime.supportsXtreamSqliteDataSource = true;
        dataSource.getContentByXtreamId.mockImplementation(
            async (_id, _playlist, _type, identity) => ({
                id: identity?.tmdbId === 100 ? 2 : 1,
            })
        );
        dataSource.isFavorite.mockImplementation(async (ref) => ref.id === 2);
        await store.checkFavoriteStatus(42, 'p1', 'movie', {
            tmdbId: 100,
            releaseYear: 1995,
        });
        expect(store.isFavorite()).toBe(true);
        await store.toggleFavorite(42, 'p1', 'movie', undefined, {
            tmdbId: 100,
            releaseYear: 1995,
        });
        expect(dataSource.removeFavorite).toHaveBeenCalledWith(
            { id: 2, providerId: 42, type: 'movie' },
            'p1'
        );
    });

    it('uses displayed detail identity for cold PWA status and toggle', async () => {
        dataSource.getContentByXtreamId.mockResolvedValue(null);
        dataSource.isFavorite.mockImplementation(
            async (ref) => ref.identity?.tmdbId !== 200
        );
        const identity = { tmdbId: 200, releaseYear: 2026 };
        await store.checkFavoriteStatus(42, 'playlist-1', 'movie', identity);
        expect(store.isFavorite()).toBe(false);
        await store.toggleFavorite(
            42,
            'playlist-1',
            'movie',
            undefined,
            identity
        );
        expect(dataSource.removeFavorite).not.toHaveBeenCalled();
        expect(dataSource.addFavorite).toHaveBeenCalledWith(
            { id: 42, providerId: 42, type: 'movie', identity },
            'playlist-1',
            undefined
        );
    });

    it('does not let an earlier catalog-only check overwrite a newer detail check', async () => {
        dataSource.getContentByXtreamId.mockResolvedValue(null);
        let resolveOld!: (value: boolean) => void;
        dataSource.isFavorite
            .mockReturnValueOnce(
                new Promise<boolean>((resolve) => {
                    resolveOld = resolve;
                })
            )
            .mockResolvedValueOnce(false);
        const old = store.checkFavoriteStatus(42, 'playlist-1', 'movie');
        await Promise.resolve();
        await store.checkFavoriteStatus(42, 'playlist-1', 'movie', {
            tmdbId: 200,
        });
        resolveOld(true);
        await old;
        expect(store.isFavorite()).toBe(false);
    });

    it.each([
        [
            'XTREAM_FAVORITE_IDENTITY_CONFLICT',
            'PORTALS.FAVORITE_IDENTITY_CONFLICT',
        ],
        ['write failed', 'PORTALS.FAVORITE_SAVE_FAILED'],
    ])(
        'keeps the heart inactive and explains rejected saves: %s',
        async (message, key) => {
            dataSource.getContentByXtreamId.mockResolvedValue({ id: 42 });
            dataSource.addFavorite.mockRejectedValue(new Error(message));
            await expect(
                store.toggleFavorite(7, 'playlist-1', 'movie')
            ).resolves.toBe(false);
            expect(store.isFavorite()).toBe(false);
            expect(snackBar.open).toHaveBeenCalledWith(key, undefined, {
                duration: 6000,
            });
        }
    );

    it.each([false, true])(
        'toggles the typed target using its persisted status %s rather than the previous detail state',
        async (persistedStatus) => {
            patchState(store, { isFavorite: !persistedStatus });
            dataSource.getContentByXtreamId.mockResolvedValue({
                id: 42,
                xtream_id: 42,
                type: 'live',
            });
            dataSource.isFavorite.mockResolvedValue(persistedStatus);
            expect(await store.toggleFavorite(42, 'playlist-1', 'live')).toBe(
                !persistedStatus
            );
            expect(dataSource.isFavorite).toHaveBeenCalledWith(
                { id: 42, providerId: 42, type: 'live' },
                'playlist-1'
            );
            expect(
                persistedStatus
                    ? dataSource.removeFavorite
                    : dataSource.addFavorite
            ).toHaveBeenCalled();
        }
    );

    it('looks favorites up with the requested content type before adding one', async () => {
        dataSource.getContentByXtreamId.mockResolvedValue({
            id: 3941697,
            title: 'Krypton',
            type: 'series',
            xtream_id: 290,
        });

        const result = await store.toggleFavorite(290, 'playlist-1', 'series');

        expect(dataSource.getContentByXtreamId).toHaveBeenCalledWith(
            290,
            'playlist-1',
            'series'
        );
        expect(dataSource.addFavorite).toHaveBeenCalledWith(
            { id: 3941697, providerId: 290, type: 'series' },
            'playlist-1',
            undefined
        );
        expect(result).toBe(true);
        expect(store.isFavorite()).toBe(true);
    });

    it('uses the Xtream ID as the PWA favorite key when cached content is cold', async () => {
        Object.defineProperty(window, 'electron', {
            configurable: true,
            writable: true,
            value: undefined,
        });
        dataSource.getContentByXtreamId.mockResolvedValue(null);

        const result = await store.toggleFavorite(
            1767451,
            'playlist-1',
            'movie'
        );

        expect(dataSource.addFavorite).toHaveBeenCalledWith(
            { id: 1767451, providerId: 1767451, type: 'movie' },
            'playlist-1',
            undefined
        );
        expect(result).toBe(true);
        expect(store.isFavorite()).toBe(true);
    });

    it('normalizes route-param Xtream IDs before using the PWA favorite fallback', async () => {
        Object.defineProperty(window, 'electron', {
            configurable: true,
            writable: true,
            value: undefined,
        });
        dataSource.getContentByXtreamId.mockResolvedValue(null);

        const result = await store.toggleFavorite(
            '1767451',
            'playlist-1',
            'movie'
        );

        expect(dataSource.getContentByXtreamId).toHaveBeenCalledWith(
            1767451,
            'playlist-1',
            'movie'
        );
        expect(dataSource.addFavorite).toHaveBeenCalledWith(
            { id: 1767451, providerId: 1767451, type: 'movie' },
            'playlist-1',
            undefined
        );
        expect(result).toBe(true);
    });

    it('looks favorites up with the requested content type before removing one', async () => {
        dataSource.getContentByXtreamId.mockResolvedValue({
            id: 3867578,
            title: 'SE: V Film Premiere FHD',
            type: 'live',
            xtream_id: 290,
        });
        patchState(store, { isFavorite: true });
        dataSource.isFavorite.mockResolvedValue(true);

        const result = await store.toggleFavorite(290, 'playlist-1', 'live');

        expect(dataSource.getContentByXtreamId).toHaveBeenCalledWith(
            290,
            'playlist-1',
            'live'
        );
        expect(dataSource.removeFavorite).toHaveBeenCalledWith(
            { id: 3867578, providerId: 290, type: 'live' },
            'playlist-1'
        );
        expect(result).toBe(false);
        expect(store.isFavorite()).toBe(false);
    });

    it('checks favorite state against the matching content type', async () => {
        dataSource.getContentByXtreamId.mockResolvedValue({
            id: 3829429,
            title: 'Dragon Ball Heroes',
            type: 'series',
            xtream_id: 31,
        });
        dataSource.isFavorite.mockResolvedValue(true);

        await store.checkFavoriteStatus(31, 'playlist-1', 'series');

        expect(dataSource.getContentByXtreamId).toHaveBeenCalledWith(
            31,
            'playlist-1',
            'series'
        );
        expect(dataSource.isFavorite).toHaveBeenCalledWith(
            { id: 3829429, providerId: 31, type: 'series' },
            'playlist-1'
        );
        expect(store.isFavorite()).toBe(true);
    });

    it('checks PWA favorite state against the Xtream ID when cached content is cold', async () => {
        Object.defineProperty(window, 'electron', {
            configurable: true,
            writable: true,
            value: undefined,
        });
        dataSource.getContentByXtreamId.mockResolvedValue(null);
        dataSource.isFavorite.mockResolvedValue(true);

        await store.checkFavoriteStatus(1767451, 'playlist-1', 'movie');

        expect(dataSource.isFavorite).toHaveBeenCalledWith(
            { id: 1767451, providerId: 1767451, type: 'movie' },
            'playlist-1'
        );
        expect(store.isFavorite()).toBe(true);
    });

    it('rejects toggles with invalid Xtream IDs or missing playlist IDs', async () => {
        await expect(
            store.toggleFavorite('not-a-number', 'playlist-1', 'movie')
        ).resolves.toBe(false);
        await expect(
            store.toggleFavorite(0, 'playlist-1', 'movie')
        ).resolves.toBe(false);
        await expect(store.toggleFavorite(290, '', 'movie')).resolves.toBe(
            false
        );

        expect(dataSource.getContentByXtreamId).not.toHaveBeenCalled();
        expect(dataSource.addFavorite).not.toHaveBeenCalled();
    });

    it('does not toggle Electron favorites when the cached content is missing', async () => {
        runtime.supportsXtreamSqliteDataSource = true;
        Object.defineProperty(window, 'electron', {
            configurable: true,
            writable: true,
            value: {} as Window['electron'],
        });
        dataSource.getContentByXtreamId.mockResolvedValue(null);

        const result = await store.toggleFavorite(290, 'playlist-1', 'series');

        expect(result).toBe(false);
        expect(snackBar.open).toHaveBeenCalledWith(
            'PORTALS.FAVORITE_SAVE_FAILED',
            undefined,
            { duration: 6000 }
        );
        expect(dataSource.addFavorite).not.toHaveBeenCalled();
        expect(dataSource.removeFavorite).not.toHaveBeenCalled();
        expect(store.isFavorite()).toBe(false);
    });

    it('resets favorite state when checking with invalid inputs', async () => {
        patchState(store, { isFavorite: true });

        await store.checkFavoriteStatus('not-a-number', 'playlist-1', 'movie');

        expect(dataSource.getContentByXtreamId).not.toHaveBeenCalled();
        expect(dataSource.isFavorite).not.toHaveBeenCalled();
        expect(store.isFavorite()).toBe(false);
    });

    it('resets Electron favorite state when the cached content is missing', async () => {
        runtime.supportsXtreamSqliteDataSource = true;
        Object.defineProperty(window, 'electron', {
            configurable: true,
            writable: true,
            value: {} as Window['electron'],
        });
        dataSource.getContentByXtreamId.mockResolvedValue(null);
        patchState(store, { isFavorite: true });

        await store.checkFavoriteStatus(290, 'playlist-1', 'series');

        expect(dataSource.isFavorite).not.toHaveBeenCalled();
        expect(store.isFavorite()).toBe(false);
    });
});
