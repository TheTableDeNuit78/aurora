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
});
