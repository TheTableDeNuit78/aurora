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
