import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideMockStore } from '@ngrx/store/testing';
import {
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import {
    CollectionLastVisitService,
    UnifiedFavoritesDataService,
    UnifiedRecentDataService,
} from '@iptvnator/portal/shared/data-access';
import type {
    PortalProvider,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { CatalogTabAhead } from './catalog-tab-ahead';
import { GlobalCollectionAhead } from './global-collection-ahead';

const XTREAM = { _id: 'xtream', serverUrl: 'http://one.example' };
const OTHER = { _id: 'other', serverUrl: 'http://two.example' };
const M3U = { _id: 'm3u', url: 'http://three.example/list.m3u' };
const STALKER = { _id: 'stalker', macAddress: '00:1A:79:00:00:00' };

describe('GlobalCollectionAhead', () => {
    const film = {
        uid: 'xtream::xtream::movie:1',
        name: 'Film',
        contentType: 'movie',
        sourceType: 'xtream',
        playlistId: 'xtream',
        playlistName: 'One',
    } as UnifiedCollectionItem;
    const getFavorites = jest.fn();
    const getRecentItems = jest.fn();

    function ahead(
        playlists: object[],
        open: object | null = null,
        provider: PortalProvider | null = open && 'xtreams'
    ): GlobalCollectionAhead {
        getFavorites.mockReset().mockResolvedValue([film]);
        getRecentItems.mockReset().mockResolvedValue([film]);
        const listed = playlists as PlaylistMeta[];
        TestBed.configureTestingModule({
            providers: [
                provideMockStore({
                    selectors: [
                        { selector: selectAllPlaylistsMeta, value: listed },
                        { selector: selectPlaylistsLoadingFlag, value: true },
                    ],
                }),
                {
                    provide: PlaylistContextFacade,
                    useValue: {
                        playlists: signal(listed),
                        activePlaylist: signal(open as PlaylistMeta | null),
                        activeProvider: signal(provider),
                    } satisfies Pick<
                        PlaylistContextFacade,
                        'playlists' | 'activePlaylist' | 'activeProvider'
                    >,
                },
                {
                    provide: UnifiedFavoritesDataService,
                    useValue: {
                        getFavorites,
                        membershipUid: ({ uid }: UnifiedCollectionItem) => uid,
                        isXtreamFavorite: async () => true,
                    },
                },
                {
                    provide: UnifiedRecentDataService,
                    useValue: { getRecentItems },
                },
            ],
        });
        return TestBed.inject(GlobalCollectionAhead);
    }

    it('reads the open account alone, whatever the others are', async () => {
        const pages = ahead([XTREAM, M3U, STALKER], XTREAM);
        await pages.ask('favorites');
        expect(getFavorites.mock.calls).toEqual([
            ['playlist', 'xtream', 'xtream'],
        ]);
        await pages.ask('recent');
        expect(getRecentItems.mock.calls).toEqual([
            ['playlist', 'xtream', 'xtream'],
        ]);
    });

    it('reads every account when none is open, and keeps them for the page', async () => {
        await ahead([XTREAM, OTHER]).ask('favorites');
        expect(getFavorites.mock.calls).toEqual([
            ['all', undefined, undefined],
        ]);
        const kept = TestBed.inject(CollectionLastVisitService);
        const sources = JSON.stringify(
            [XTREAM, OTHER].map(({ _id }) => [
                _id,
                ...new Array(5).fill(null),
                null,
            ])
        );
        expect(
            kept.read(
                { mode: 'favorites', scope: 'all' },
                kept.stamp('favorites', sources)
            )?.items
        ).toEqual([film]);
    });

    // 5-FILMS-1ER-CLIC-DESSIN-VIDE-F3: Films, Séries and Direct.
    it.each([
        ['an Xtream account open', XTREAM, 'xtreams', [['xtream']]],
        ['an M3U source open', M3U, 'playlists', []],
        ['none open', null, null, []],
    ] as Array<[string, object | null, PortalProvider | null, string[][]]>)(
        'asks what a catalog’s click will ask with %s',
        async (_case, open, provider, asked) => {
            const askWarmContentAhead = jest.fn(async () => undefined);
            TestBed.overrideProvider(XtreamStore, {
                useValue: { askWarmContentAhead },
            });
            ahead([XTREAM, M3U], open, provider);
            await TestBed.inject(CatalogTabAhead).ask();
            expect(askWarmContentAhead.mock.calls).toEqual(asked);
        }
    );

    // An M3U list is a whole file, a Stalker one its portal: the click reads
    // them, never the pointer passing by.
    it.each([
        ['an M3U source open', [XTREAM, M3U], M3U, 'playlists'],
        ['a Stalker portal open', [XTREAM, STALKER], STALKER, 'stalker'],
        ['none open, one of them M3U', [XTREAM, M3U], null, null],
        ['none open, one of them a portal', [XTREAM, STALKER], null, null],
    ] as Array<[string, object[], object | null, PortalProvider | null]>)(
        'reads nothing with %s',
        async (_case, playlists, open, provider) => {
            const pages = ahead(playlists, open, provider);
            await pages.ask('favorites');
            await pages.ask('recent');
            expect(getFavorites).not.toHaveBeenCalled();
            expect(getRecentItems).not.toHaveBeenCalled();
        }
    );
});
