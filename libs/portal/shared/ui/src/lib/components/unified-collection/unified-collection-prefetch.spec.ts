import type { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { prefetchCollectionSheet } from './unified-collection-prefetch';

const saved = (
    extra: Partial<UnifiedCollectionItem> = {}
): UnifiedCollectionItem => ({
    uid: 'xtream::playlist-1::movie:7',
    name: 'Dune',
    contentType: 'movie',
    sourceType: 'xtream',
    playlistId: 'playlist-1',
    playlistName: 'Playlist One',
    xtreamId: 7,
    categoryId: 3,
    ...extra,
});

describe('prefetchCollectionSheet (C145 d2)', () => {
    it('asks for a saved Xtream film or series sheet with its own account', () => {
        const prefetch = jest.fn();

        prefetchCollectionSheet({ prefetch }, saved(), false);
        prefetchCollectionSheet(
            { prefetch },
            saved({ contentType: 'series', xtreamId: 9, playlistId: 'p2' }),
            true
        );

        expect(prefetch.mock.calls).toEqual([
            [
                { kind: 'vod', id: 7, categoryId: 3, playlistId: 'playlist-1' },
                false,
            ],
            [{ kind: 'series', id: 9, categoryId: 3, playlistId: 'p2' }, true],
        ]);
    });

    it('asks nothing for what the click would not fetch', () => {
        const prefetch = jest.fn();

        for (const item of [
            saved({ contentType: 'live' }),
            saved({ sourceType: 'stalker' }),
            saved({ sourceType: 'm3u' }),
            saved({ xtreamId: undefined }),
            saved({ catalogStatus: 'missing' }),
            saved({ catalogDisabled: true }),
        ]) {
            prefetchCollectionSheet({ prefetch }, item, true);
        }
        expect(() =>
            prefetchCollectionSheet(null, saved(), true)
        ).not.toThrow();

        expect(prefetch).not.toHaveBeenCalled();
    });
});
