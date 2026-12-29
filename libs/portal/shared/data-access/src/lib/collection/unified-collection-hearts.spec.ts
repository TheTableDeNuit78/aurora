import { TestBed } from '@angular/core/testing';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { UnifiedCollectionDataService } from './unified-collection-data.service';
import { UnifiedFavoritesDataService } from './unified-favorites-data.service';
import { UnifiedRecentDataService } from './unified-recent-data.service';

describe('the hearts of the history', () => {
    const item: UnifiedCollectionItem = {
        uid: 'm3u::list::https://example.com/one.m3u8',
        name: 'Recent channel',
        contentType: 'live',
        sourceType: 'm3u',
        playlistId: 'list',
        playlistName: 'List',
        streamUrl: 'https://example.com/one.m3u8',
    };
    const recent = { mode: 'recent', scope: 'all' } as const;
    const turn = () => new Promise((resolve) => setTimeout(resolve));

    // 5-GESTES-F1: the heart waited for its write, and a double click wrote
    // the same thing twice.
    it('turn at the click, write a double click once each way, and come back once refused', async () => {
        let end: () => void = () => undefined;
        const favorites = {
            getFavorites: jest.fn().mockResolvedValue([]),
            membershipUid: (row: UnifiedCollectionItem) => row.uid,
            addFavorite: jest.fn(
                () => new Promise<void>((resolve) => (end = resolve))
            ),
            removeFavorite: jest.fn().mockResolvedValue(undefined),
        };
        TestBed.configureTestingModule({
            providers: [
                UnifiedCollectionDataService,
                { provide: UnifiedFavoritesDataService, useValue: favorites },
                {
                    provide: UnifiedRecentDataService,
                    useValue: { getRecentItems: async () => [item] },
                },
            ],
        });
        const collection = TestBed.inject(UnifiedCollectionDataService);
        await collection.load(recent);
        await collection.heartsRead();
        const shown = () => collection.shownHearts()?.has(item.uid);

        const on = collection.toggleFavorite(item);
        expect(shown()).toBe(true);
        const off = collection.toggleFavorite(item);
        expect(shown()).toBe(false);
        await turn();
        end();
        await on;
        expect(shown()).toBe(false);
        await off;
        expect(favorites.addFavorite).toHaveBeenCalledTimes(1);
        expect(favorites.removeFavorite).toHaveBeenCalledTimes(1);
        expect(shown()).toBe(false);

        // Refused: the heart comes back, and the click that asked for just
        // that has nothing left to write, nor to say.
        favorites.addFavorite.mockRejectedValueOnce(new Error('busy'));
        const refused = collection.toggleFavorite(item);
        const back = collection.toggleFavorite(item);
        await expect(refused).rejects.toThrow('busy');
        await back;
        expect(shown()).toBe(false);
        expect(favorites.removeFavorite).toHaveBeenCalledTimes(1);

        // The hearts read again while it is written are from before it.
        let answer: (rows: UnifiedCollectionItem[]) => void = () => undefined;
        const click = collection.toggleFavorite(item);
        await turn();
        favorites.getFavorites
            .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
            .mockResolvedValueOnce([item]);
        await collection.load(recent);
        end();
        await click;
        answer([]);
        await collection.heartsRead();
        expect(shown()).toBe(true);
    });

    // 5-ETOILE-CLIC-PERDU-SI-PAGE-REFERMEE-F2: the write waited for every
    // favorite to be read again; Aurora closed meanwhile lost the click.
    it.each([
        ['m3u', true, false],
        ['xtream', true, true],
        // Saved twice if the hearts being read hold it already.
        ['stalker', false, false],
    ] as const)(
        'of a %s row are written at the click: %s, and noted until then: %s',
        async (sourceType, atOnce, noted) => {
            const row: UnifiedCollectionItem = {
                uid: `${sourceType}::list::movie:42`,
                name: 'Recent film',
                contentType: 'movie',
                sourceType,
                playlistId: 'list',
                playlistName: 'List',
                xtreamId: 42,
                posterUrl: 'poster.jpg',
                xtreamIdentity: { tmdbId: 949 },
            };
            let end: () => void = () => undefined;
            const favorites = {
                getFavorites: jest.fn().mockResolvedValue([]),
                membershipUid: (item: UnifiedCollectionItem) => item.uid,
                addFavorite: jest.fn(
                    () => new Promise<void>((resolve) => (end = resolve))
                ),
            };
            TestBed.configureTestingModule({
                providers: [
                    UnifiedCollectionDataService,
                    {
                        provide: UnifiedFavoritesDataService,
                        useValue: favorites,
                    },
                    {
                        provide: UnifiedRecentDataService,
                        useValue: { getRecentItems: async () => [row] },
                    },
                ],
            });
            const collection = TestBed.inject(UnifiedCollectionDataService);
            await collection.load(recent);
            await collection.heartsRead();
            let read: (rows: UnifiedCollectionItem[]) => void = () => undefined;
            favorites.getFavorites
                .mockReturnValueOnce(new Promise((resolve) => (read = resolve)))
                .mockResolvedValueOnce([row]);
            await collection.load(recent);
            const notes = () =>
                Object.values(
                    JSON.parse(
                        localStorage.getItem('xtream-clicked-stars') ?? '{}'
                    )
                );

            const click = collection.toggleFavorite(row);
            await turn();
            expect(favorites.addFavorite).toHaveBeenCalledTimes(atOnce ? 1 : 0);
            expect(notes()).toEqual(
                noted
                    ? [
                          expect.objectContaining({
                              playlistId: 'list',
                              type: 'movie',
                              xtreamId: 42,
                              starred: true,
                              backdropUrl: 'poster.jpg',
                              identity: { tmdbId: 949 },
                          }),
                      ]
                    : []
            );
            read([]);
            await turn();
            end();
            await click;
            expect(notes()).toEqual([]);
            expect(collection.shownHearts()?.has(row.uid)).toBe(true);
        }
    );
});

// 5-FAVORIS-HISTORIQUE-DES-LE-SURVOL-F3: a first visit, and each one after a
// film watched or a star clicked, opened on a grey page.
describe.each(['favorites', 'recent'] as const)(
    'the rows of « %s » read before their page opens',
    (mode) => {
        const film: UnifiedCollectionItem = {
            uid: 'xtream::list::movie:42',
            name: 'Film',
            contentType: 'movie',
            sourceType: 'xtream',
            playlistId: 'list',
            playlistName: 'List',
            xtreamId: 42,
        };
        const request = {
            mode,
            scope: 'playlist',
            playlistId: 'list',
            portalType: 'xtream',
            sources: 'one catalog',
        } as const;
        let answers: Array<(rows: UnifiedCollectionItem[]) => void>;
        let readRows: jest.Mock;
        const newPage = () =>
            TestBed.runInInjectionContext(
                () => new UnifiedCollectionDataService()
            );
        const turn = () => new Promise((resolve) => setTimeout(resolve));

        beforeEach(() => {
            answers = [];
            readRows = jest.fn(
                () =>
                    new Promise<UnifiedCollectionItem[]>((resolve) =>
                        answers.push(resolve)
                    )
            );
            const favorites = {
                getFavorites: jest.fn().mockResolvedValue([film]),
                membershipUid: (row: UnifiedCollectionItem) => row.uid,
                isXtreamFavorite: async () => true,
            };
            TestBed.configureTestingModule({
                providers: [
                    {
                        provide: UnifiedFavoritesDataService,
                        useValue:
                            mode === 'favorites'
                                ? { ...favorites, getFavorites: readRows }
                                : favorites,
                    },
                    {
                        provide: UnifiedRecentDataService,
                        useValue: { getRecentItems: readRows },
                    },
                ],
            });
        });

        it('are on its first image with their hearts, and not read twice', async () => {
            const ahead = newPage().readAhead(request);
            // The pointer comes and goes meanwhile.
            await newPage().readAhead(request);
            answers[0]([film]);
            await ahead;
            await newPage().readAhead(request);
            expect(readRows.mock.calls).toEqual([
                ['playlist', 'list', 'xtream'],
            ]);

            const page = newPage();
            expect(page.showLastVisit(request)).toEqual([film]);
            expect(page.shownHearts()?.has(film.uid)).toBe(true);
        });

        it('reach the page opened while they are read, without a second reading behind', async () => {
            const ahead = newPage().readAhead(request);
            const page = newPage();
            expect(page.showLastVisit(request)).toBeNull();
            const opened = page.load(request);
            await turn();
            expect(readRows).toHaveBeenCalledTimes(1);
            answers[0]([film]);
            await expect(opened).resolves.toEqual([film]);
            expect(page.isFirstLoad()).toBe(false);
            await ahead;

            // Asked again on screen, they are read again.
            const again = page.load(request);
            answers[1]([]);
            await expect(again).resolves.toEqual([]);
        });

        it('are read again by the page when the saved lists changed meanwhile', async () => {
            const ahead = newPage().readAhead(request);
            window.dispatchEvent(
                new Event(
                    mode === 'favorites'
                        ? 'iptvnator-favorites-changed'
                        : 'iptvnator-history-changed'
                )
            );
            const page = newPage();
            const opened = page.load(request);
            await turn();
            expect(readRows).toHaveBeenCalledTimes(2);
            answers[0]([]);
            await ahead;
            answers[1]([film]);
            await expect(opened).resolves.toEqual([film]);
        });

        it('are not asked before the sources are known', async () => {
            await newPage().readAhead({ ...request, sources: null });
            expect(readRows).not.toHaveBeenCalled();
        });
    }
);

// 5-FAVORIS-HISTORIQUE-OTER-AU-CLIC-F1: the row waited for its write, which
// has taken up to 5.8 s on a busy base.
describe('a row taken off a collection, before the base answers', () => {
    const row = (uid: string): UnifiedCollectionItem => ({
        uid,
        name: uid,
        contentType: 'movie',
        sourceType: 'xtream',
        playlistId: 'list',
        playlistName: 'List',
        xtreamId: uid === 'two' ? 2 : 1,
        xtreamIdentity: { tmdbId: 949 },
    });
    const notes = () =>
        Object.values(
            JSON.parse(localStorage.getItem('xtream-clicked-stars') ?? '{}')
        );
    const saved = ['one', 'two', 'three'].map(row);
    const favorites = {
        mode: 'favorites',
        scope: 'all',
        sources: 'list',
    } as const;
    let end: () => void;
    let refuse: (error: Error) => void;
    let getFavorites: jest.Mock;
    let collection: UnifiedCollectionDataService;

    const newPage = () =>
        TestBed.runInInjectionContext(() => new UnifiedCollectionDataService());
    const uids = () => collection.allItems().map(({ uid }) => uid);

    beforeEach(async () => {
        getFavorites = jest.fn().mockResolvedValue(saved);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: UnifiedFavoritesDataService,
                    useValue: {
                        getFavorites,
                        removeFavorite: () =>
                            new Promise<void>((resolve, reject) => {
                                end = resolve;
                                refuse = reject;
                            }),
                    },
                },
                { provide: UnifiedRecentDataService, useValue: {} },
            ],
        });
        collection = newPage();
        await collection.load(favorites);
    });

    it('stays off when they are read again, and is back in its place once refused', async () => {
        const off = collection.removeItem('favorites', row('two'));
        expect(uids()).toEqual(['one', 'three']);
        await collection.load(favorites);
        expect(uids()).toEqual(['one', 'three']);

        refuse(new Error('busy'));
        await expect(off).rejects.toThrow('busy');
        expect(uids()).toEqual(['one', 'two', 'three']);
        expect([...collection.favoriteUidSet()].sort()).toEqual(uids().sort());
        // Refused, it is not taken off at the next start either.
        expect(notes()).toEqual([]);
    });

    it('stays off a list read before it was saved, not the next one', async () => {
        let answer: (rows: UnifiedCollectionItem[]) => void = () => undefined;
        getFavorites.mockReturnValueOnce(
            new Promise((resolve) => (answer = resolve))
        );
        const reading = collection.load(favorites);
        const off = collection.removeItem('favorites', row('two'));
        end();
        await off;
        answer(saved);
        await reading;
        expect(uids()).toEqual(['one', 'three']);

        // Starred again elsewhere.
        await collection.load(favorites);
        expect(uids()).toEqual(['one', 'two', 'three']);
    });

    it('does not come back among the rows of another list', async () => {
        const off = collection.removeItem('favorites', row('two'));
        getFavorites.mockResolvedValueOnce([row('four')]);
        await collection.load({
            ...favorites,
            scope: 'playlist',
            playlistId: 'other',
        });
        refuse(new Error('busy'));
        await expect(off).rejects.toThrow('busy');
        expect(uids()).toEqual(['four']);
    });

    it('is there once when played again before the refusal', async () => {
        const off = collection.removeItem('favorites', row('two'));
        collection.promoteRecentItem(row('two'));
        refuse(new Error('busy'));
        await expect(off).rejects.toThrow('busy');
        expect(uids()).toEqual(['two', 'one', 'three']);
    });

    // Aurora closed or reloaded meanwhile brought the favorite back
    // (xtream-favorites-restore.e2e.ts:245, 23 Dec 2026).
    it('is not shown by the page opened again meanwhile, and is noted for the next start until it is saved', async () => {
        expect(newPage().showLastVisit(favorites)).toEqual(saved);
        const off = collection.removeItem('favorites', row('two'));
        expect(newPage().showLastVisit(favorites)).toBeNull();
        expect(notes()).toEqual([
            expect.objectContaining({
                playlistId: 'list',
                type: 'movie',
                xtreamId: 2,
                starred: false,
                identity: { tmdbId: 949 },
            }),
        ]);
        end();
        await off;
        expect(notes()).toEqual([]);
    });
});
