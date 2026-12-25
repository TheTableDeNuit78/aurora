import { ChangeDetectionStrategy, Component, ViewChild } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
    Navigation,
    NavigationEnd,
    NavigationSkipped,
    NavigationSkippedCode,
} from '@angular/router';
import { MiniPlayerClient, MiniPlayerService } from '@iptvnator/ui/playback';
import {
    COLLECTION_VIEW_STATE_KEY,
    CollectionScope,
    OPEN_COLLECTION_DETAIL_STATE_KEY,
    UnifiedCollectionItem,
    LiveLayoutSidebarStateService,
    liveSidebarStateStorageKey,
} from '@iptvnator/portal/shared/util';
import { UnifiedCollectionDataService } from '@iptvnator/portal/shared/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { UnifiedCollectionPageComponent } from './unified-collection-page.component';
import { UnifiedCollectionDetailDirective } from './unified-collection-detail.directive';
import { registerHistoryKindCases } from './testing/collection-history-kind.cases';
import { registerTabCountCases } from './testing/collection-tab-counts.cases';
import { unifiedCollectionPageBed } from './testing/unified-collection-page.bed';
import { StubUnifiedLiveTabComponent } from './testing/unified-collection-tab-stubs';

@Component({
    template: `
        <app-unified-collection-page
            [mode]="mode"
            [portalType]="portalType"
            [defaultScope]="defaultScope"
        >
            <ng-template
                unifiedCollectionDetail
                let-item
                let-seriesResume="seriesResume"
            >
                <div class="detail-probe">{{ item.name }}</div>
                <div class="resume-probe">
                    {{ seriesResume?.contentXtreamId }}
                </div>
            </ng-template>
        </app-unified-collection-page>
    `,
    imports: [UnifiedCollectionDetailDirective, UnifiedCollectionPageComponent],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
class HostUnifiedCollectionPageComponent {
    mode: 'favorites' | 'recent' = 'favorites';
    portalType?: string;
    defaultScope: CollectionScope | undefined = 'all';

    @ViewChild(UnifiedCollectionPageComponent)
    pageComponent?: UnifiedCollectionPageComponent;
}

describe('UnifiedCollectionPageComponent', () => {
    const bed = unifiedCollectionPageBed([HostUnifiedCollectionPageComponent]);
    const {
        playlistsLoaded,
        playlists,
        favoritesData,
        recentData,
        dialogService,
        snackBar,
        router,
        routerSays,
        setRouteParams,
        setRouteQueryParams,
    } = bed;
    let fixture: ComponentFixture<UnifiedCollectionPageComponent>;

    function liveRow(uid: string): UnifiedCollectionItem {
        return {
            uid,
            name: uid,
            contentType: 'live',
            sourceType: 'm3u',
            playlistId: 'playlist-1',
            playlistName: 'Playlist One',
            streamUrl: `https://example.com/${uid}.m3u8`,
        };
    }

    /** The first load, over: the history reads its hearts after its rows. */
    async function loaded(): Promise<void> {
        fixture.detectChanges();
        await fixture.whenStable();
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }

    /** The loading rows' `compact` flags; a compact row has no programme line. */
    function loadingRowsCompact(): boolean[] {
        return fixture.debugElement
            .queryAll(By.css('.channel-list-item-skeleton'))
            .map((row) => row.classes['compact'] === true);
    }

    beforeEach(async () => {
        fixture = await bed.setUp();
    });

    it.each([
        [
            'XTREAM_FAVORITE_IDENTITY_CONFLICT',
            'PORTALS.FAVORITE_IDENTITY_CONFLICT',
        ],
        ['SQLite write failed', 'PORTALS.FAVORITE_SAVE_FAILED'],
    ])(
        'reports %s without filling the recent favorite heart',
        async (error, message) => {
            fixture.componentRef.setInput('mode', 'recent');
            const item: UnifiedCollectionItem = {
                uid: 'xtream::source::live:7',
                name: 'Recent channel',
                sourceType: 'xtream',
                contentType: 'live',
                playlistId: 'source',
                playlistName: 'Source',
                contentId: 42,
            };
            favoritesData.addFavorite.mockRejectedValueOnce(new Error(error));
            await expect(
                fixture.componentInstance.onFavoriteToggled(item)
            ).resolves.toBeUndefined();
            expect(snackBar.open).toHaveBeenCalledWith(message, undefined, {
                duration: 6000,
            });
            const data = fixture.debugElement.injector.get(
                UnifiedCollectionDataService
            );
            expect(data.favoriteUidSet().has(item.uid)).toBe(false);
        }
    );

    // 3R-COLLECTION-ECRITURE-RATEE-MUETTE-F6, and at the click since
    // 5-FAVORIS-HISTORIQUE-OTER-AU-CLIC-F1
    it.each([
        ['favorites', 'one'],
        ['recent', 'two'],
    ] as const)(
        'takes the %s row "%s" off at the click, back in its place and said once the database refuses',
        async (mode, taken) => {
            const uids = ['one', 'two', 'three'];
            (mode === 'favorites'
                ? favoritesData.getFavorites
                : recentData.getRecentItems
            ).mockResolvedValueOnce(uids.map(liveRow));
            fixture.componentRef.setInput('mode', mode);
            await loaded();
            const page = fixture.componentInstance;
            const shown = () => page.allItems().map(({ uid }) => uid);
            let refuse: (error: Error) => void = () => undefined;
            (mode === 'favorites'
                ? favoritesData.removeFavorite
                : recentData.removeRecentItem
            ).mockReturnValueOnce(
                new Promise<void>((_, reject) => (refuse = reject))
            );

            const off = page.onRemoveItem(liveRow(taken));
            expect(shown()).toEqual(uids.filter((uid) => uid !== taken));
            expect(snackBar.open).not.toHaveBeenCalled();
            refuse(new Error('SQLite write failed'));
            await off;

            expect(shown()).toEqual(uids);
            expect(snackBar.open).toHaveBeenCalledWith(
                'WORKSPACE.DASHBOARD.ACTION_FAILED',
                undefined,
                { duration: 6000 }
            );
        }
    );

    it('puts the saved order back when a move is refused, and says so', async () => {
        const saved = [liveRow('one'), liveRow('two')];
        favoritesData.getFavorites
            .mockResolvedValueOnce(saved)
            .mockResolvedValueOnce(saved);
        await loaded();
        const page = fixture.componentInstance;
        favoritesData.reorder.mockRejectedValueOnce(
            new Error('SQLite write failed')
        );

        const moved = page.onReorder([saved[1], saved[0]]);
        expect(page.allItems().map(({ uid }) => uid)).toEqual(['two', 'one']);
        await moved;

        expect(page.allItems().map(({ uid }) => uid)).toEqual(['one', 'two']);
        expect(snackBar.open).toHaveBeenCalledWith(
            'WORKSPACE.DASHBOARD.ACTION_FAILED',
            undefined,
            { duration: 6000 }
        );
    });

    it('brings the history back when the database refuses to empty it', async () => {
        const saved = [liveRow('one'), liveRow('two')];
        recentData.getRecentItems
            .mockResolvedValueOnce(saved)
            .mockResolvedValueOnce(saved);
        fixture.componentRef.setInput('mode', 'recent');
        await loaded();
        const page = fixture.componentInstance;
        page.selectedContentType.set('live');
        recentData.removeRecentItemsBatch.mockRejectedValueOnce(
            new Error('SQLite write failed')
        );

        page.clearAllCurrent();
        const emptied =
            dialogService.openConfirmDialog.mock.calls[0][0].onConfirm();
        expect(page.allItems()).toEqual([]);
        await emptied;

        expect(page.allItems()).toEqual(saved);
    });

    it('names the favorites sort button with the current order', async () => {
        const favorite = {
            uid: 'm3u::playlist-1::https://example.com/one.m3u8',
            name: 'Favorite One',
            contentType: 'live',
            sourceType: 'm3u',
            playlistId: 'playlist-1',
            playlistName: 'Playlist One',
            streamUrl: 'https://example.com/one.m3u8',
        } satisfies UnifiedCollectionItem;
        favoritesData.getFavorites.mockResolvedValueOnce([favorite]);

        fixture.componentRef.setInput('mode', 'favorites');
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.componentInstance.isLoading.set(false);
        fixture.componentInstance.selectedContentType.set('live');
        fixture.componentInstance.allItems.set([favorite]);
        fixture.detectChanges();

        const button = fixture.nativeElement.querySelector(
            '.favorites-sort-button'
        ) as HTMLButtonElement;
        // No translations are loaded, so the keys are the rendered text.
        expect(button.getAttribute('aria-label')).toBe(
            `WORKSPACE.SORT_LABEL${fixture.componentInstance.favSortLabelKey()}`
        );
    });

    registerTabCountCases(() => fixture);
    registerHistoryKindCases(() => fixture);

    it('uses compact loading rows when the runtime has no EPG support', () => {
        fixture.detectChanges();

        expect(new Set(loadingRowsCompact())).toEqual(new Set([true]));
    });

    it('reserves the programme line while an Xtream playlist loads in the browser PWA', () => {
        // The stub has no XMLTV; the portal transport gives Xtream rows
        // their programme line, so the skeleton must not be compact.
        Object.assign(TestBed.inject(RuntimeCapabilitiesService), {
            supportsProviderEpg: true,
        });
        setRouteParams({ id: 'playlist-1' });
        fixture.componentRef.setInput('portalType', 'xtream');
        fixture.componentRef.setInput('defaultScope', 'playlist');
        fixture.detectChanges();

        expect(new Set(loadingRowsCompact())).toEqual(new Set([false]));
    });

    it('reloads favorites after playlist hydration completes', async () => {
        fixture.detectChanges();
        await fixture.whenStable();

        expect(favoritesData.getFavorites).toHaveBeenCalledTimes(1);

        playlists.set([
            {
                _id: 'xtream-1',
                title: 'Xtream One',
                count: 1,
                importDate: '2026-04-03T10:00:00.000Z',
                autoRefresh: false,
                serverUrl: 'https://example.com',
                favorites: ['fav-1'],
            } as PlaylistMeta,
        ]);
        playlistsLoaded.set(true);

        fixture.detectChanges();
        await fixture.whenStable();

        expect(favoritesData.getFavorites).toHaveBeenCalledTimes(2);
        expect(favoritesData.getFavorites).toHaveBeenLastCalledWith(
            'all',
            undefined,
            undefined
        );
    });

    it('prefers the route default scope over the persisted collection scope', async () => {
        setRouteParams({ id: 'playlist-1' });
        playlistsLoaded.set(true);
        fixture.componentRef.setInput('portalType', 'm3u');
        fixture.componentRef.setInput('defaultScope', 'playlist');

        fixture.detectChanges();
        await fixture.whenStable();

        expect(favoritesData.getFavorites).toHaveBeenCalledTimes(1);
        expect(favoritesData.getFavorites).toHaveBeenLastCalledWith(
            'playlist',
            'playlist-1',
            'm3u'
        );
    });

    it('does not reload when local item state changes on empty playlist favorites', async () => {
        setRouteParams({ id: 'playlist-1' });
        setRouteQueryParams({ scope: 'playlist' });
        playlistsLoaded.set(true);
        playlists.set([
            {
                _id: 'playlist-1',
                title: 'Playlist One',
                count: 0,
                importDate: '2026-04-05T20:00:00.000Z',
                autoRefresh: false,
                favorites: [],
            } as PlaylistMeta,
        ]);

        fixture.componentRef.setInput('portalType', 'm3u');
        fixture.componentRef.setInput('defaultScope', undefined);

        fixture.detectChanges();
        await fixture.whenStable();

        expect(favoritesData.getFavorites).toHaveBeenCalledTimes(1);
        expect(favoritesData.getFavorites).toHaveBeenLastCalledWith(
            'playlist',
            'playlist-1',
            'm3u'
        );

        fixture.componentInstance.allItems.set([]);
        fixture.detectChanges();
        await fixture.whenStable();

        expect(favoritesData.getFavorites).toHaveBeenCalledTimes(1);
    });

    it('draws the old app empty favourites: four pills, the star, three cards that lead to the sections', async () => {
        setRouteParams({ id: 'playlist-1' });
        setRouteQueryParams({ scope: 'playlist' });
        playlistsLoaded.set(true);
        fixture.componentRef.setInput('portalType', 'xtream');
        fixture.componentRef.setInput('defaultScope', undefined);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        const host: HTMLElement = fixture.nativeElement;
        expect(
            host
                .querySelector('.collection-header')
                ?.classList.contains('collection-header--favorites')
        ).toBe(true);
        const pills = Array.from(
            host.querySelectorAll<HTMLButtonElement>('.fav-pills .fav-pill')
        );
        expect(pills.map((p) => p.textContent?.trim())).toEqual([
            'WORKSPACE.GLOBAL_FAVORITES.TAB_ALL',
            'WORKSPACE.GLOBAL_FAVORITES.TAB_LIVE',
            'WORKSPACE.GLOBAL_FAVORITES.TAB_MOVIES',
            'WORKSPACE.GLOBAL_FAVORITES.TAB_SERIES',
        ]);
        expect(pills.map((p) => p.getAttribute('aria-pressed'))).toEqual([
            'true',
            'false',
            'false',
            'false',
        ]);
        pills[1].click();
        fixture.detectChanges();
        expect(pills[1].getAttribute('aria-pressed')).toBe('true');
        expect(pills[0].getAttribute('aria-pressed')).toBe('false');

        expect(host.querySelector('.fav-empty__halo mat-icon')).toBeTruthy();
        expect(
            host.querySelector('h2.fav-empty__title')?.textContent?.trim()
        ).toBe('WORKSPACE.GLOBAL_FAVORITES.NO_ITEMS_TITLE');
        expect(host.querySelector('app-empty-state')).toBeNull();
        const scope = host.querySelector(
            '.scope-toggle:not(.toggle-placeholder)'
        );
        expect(
            Array.from(scope?.querySelectorAll('mat-button-toggle') ?? []).map(
                (t) => t.textContent?.trim()
            )
        ).toEqual([
            'WORKSPACE.GLOBAL_FAVORITES.SCOPE_THIS',
            'WORKSPACE.GLOBAL_FAVORITES.SCOPE_ALL',
        ]);
        expect(scope?.querySelector('mat-icon')).toBeNull();
        const cards = Array.from(
            host.querySelectorAll<HTMLButtonElement>('.fav-empty__gesture')
        );
        expect(cards).toHaveLength(3);
        expect(cards.map((c) => c.disabled)).toEqual([false, false, false]);
        router.navigate.mockClear();
        cards[1].click();
        expect(router.navigate).toHaveBeenCalledWith([
            '/workspace',
            'xtreams',
            'playlist-1',
            'vod',
        ]);
    });

    it('draws an empty history as the old app did: Aurora’s header, its bar, its words', async () => {
        setRouteParams({ id: 'playlist-1' });
        setRouteQueryParams({ scope: 'playlist' });
        playlistsLoaded.set(true);
        fixture.componentRef.setInput('mode', 'recent');
        fixture.componentRef.setInput('portalType', 'm3u');
        fixture.componentRef.setInput('defaultScope', undefined);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        const host: HTMLElement = fixture.nativeElement;
        expect(host.querySelector('.fav-pills')).toBeNull();
        expect(host.querySelector('.fav-empty')).toBeNull();
        for (let i = 0; i < 5 && fixture.componentInstance.isLoading(); i++) {
            await new Promise((resolve) => setTimeout(resolve, 0));
            await fixture.whenStable();
            fixture.detectChanges();
        }
        expect(fixture.componentInstance.isLoading()).toBe(false);
        expect(host.querySelector('.fav-pills')).toBeNull();
        expect(host.querySelector('.fav-empty')).toBeNull();
        // T16 (`historique.md`): not IPTVnator's « Rien regardé » any more.
        expect(host.querySelector('app-empty-state')).toBeNull();
        expect(host.querySelector('.hist-empty__title')?.textContent).toContain(
            'WORKSPACE.HISTORY.EMPTY_TITLE'
        );
        expect(
            host.querySelector('.collection-title')?.textContent?.trim()
        ).toBe('WORKSPACE.SHELL.BAR.HISTORY');
        expect(
            host
                .querySelector('.collection-header')
                ?.classList.contains('collection-header--favorites')
        ).toBe(true);
        // Nothing to clear: no « Tout vider ».
        expect(host.querySelector('.hist-clear')).toBeNull();
        expect(
            Array.from(host.querySelectorAll('.hist-toolbar .hist-chip')).map(
                (chip) => chip.textContent?.trim()
            )
        ).toEqual([
            'WORKSPACE.GLOBAL_FAVORITES.TAB_ALL',
            'WORKSPACE.GLOBAL_FAVORITES.TAB_MOVIES',
            'WORKSPACE.GLOBAL_FAVORITES.TAB_SERIES',
            'WORKSPACE.GLOBAL_FAVORITES.TAB_LIVE',
        ]);
        // No account list read here (0 accounts): the switch is drawn, in
        // the old app's words, as in Favourites.
        const scope = host.querySelector(
            '.scope-toggle:not(.toggle-placeholder)'
        );
        expect(
            Array.from(scope?.querySelectorAll('mat-button-toggle') ?? []).map(
                (t) => t.textContent?.replace(/\s+/g, '')
            )
        ).toEqual([
            'WORKSPACE.GLOBAL_FAVORITES.SCOPE_THIS',
            'WORKSPACE.GLOBAL_FAVORITES.SCOPE_ALL',
        ]);
    });

    it('reloads favorites when the playlist id changes in place', async () => {
        setRouteParams({ id: 'playlist-1' });
        setRouteQueryParams({ scope: 'playlist' });
        playlistsLoaded.set(true);
        fixture.componentRef.setInput('portalType', 'm3u');
        fixture.componentRef.setInput('defaultScope', undefined);

        fixture.detectChanges();
        await fixture.whenStable();

        expect(favoritesData.getFavorites).toHaveBeenCalledTimes(1);
        expect(favoritesData.getFavorites).toHaveBeenLastCalledWith(
            'playlist',
            'playlist-1',
            'm3u'
        );

        setRouteParams({ id: 'playlist-2' });
        fixture.detectChanges();
        await fixture.whenStable();

        expect(favoritesData.getFavorites).toHaveBeenCalledTimes(2);
        expect(favoritesData.getFavorites).toHaveBeenLastCalledWith(
            'playlist',
            'playlist-2',
            'm3u'
        );
    });

    it('reloads recent items when the playlist id changes in place', async () => {
        setRouteParams({ id: 'playlist-1' });
        setRouteQueryParams({ scope: 'playlist' });
        playlistsLoaded.set(true);
        fixture.componentRef.setInput('mode', 'recent');
        fixture.componentRef.setInput('portalType', 'm3u');
        fixture.componentRef.setInput('defaultScope', undefined);

        fixture.detectChanges();
        await fixture.whenStable();

        expect(recentData.getRecentItems).toHaveBeenCalledTimes(1);
        expect(recentData.getRecentItems).toHaveBeenLastCalledWith(
            'playlist',
            'playlist-1',
            'm3u'
        );

        setRouteParams({ id: 'playlist-2' });
        fixture.detectChanges();
        await fixture.whenStable();

        expect(recentData.getRecentItems).toHaveBeenCalledTimes(2);
        expect(recentData.getRecentItems).toHaveBeenLastCalledWith(
            'playlist',
            'playlist-2',
            'm3u'
        );
    });

    it('passes favorite state to recent live rows and toggles favorites without removing the row', async () => {
        const recentItem = {
            uid: 'm3u::playlist-1::https://example.com/one.m3u8',
            name: 'Recent One',
            contentType: 'live',
            sourceType: 'm3u',
            playlistId: 'playlist-1',
            playlistName: 'Playlist One',
            streamUrl: 'https://example.com/one.m3u8',
        } satisfies UnifiedCollectionItem;
        recentData.getRecentItems.mockResolvedValueOnce([recentItem]);
        favoritesData.getFavorites.mockResolvedValueOnce([recentItem]);

        fixture.componentRef.setInput('mode', 'recent');
        fixture.detectChanges();
        await fixture.whenStable();
        await new Promise<void>((resolve) => setTimeout(resolve, 0));

        fixture.componentInstance.isLoading.set(false);
        // « Chaînes » gives the history IPTVnator's live tab (T16).
        fixture.componentInstance.favorites.choose('live');
        fixture.componentInstance.allItems.set([recentItem]);
        fixture.debugElement.injector
            .get(UnifiedCollectionDataService)
            .favoriteUidSet.set(new Set<string>([recentItem.uid]));
        fixture.detectChanges();

        const liveTab = fixture.debugElement.query(
            By.directive(StubUnifiedLiveTabComponent)
        ).componentInstance as StubUnifiedLiveTabComponent;

        expect(liveTab.favoriteUids().has(recentItem.uid)).toBe(true);

        const click = async () => {
            liveTab.favoriteToggled.emit(recentItem);
            await loaded();
            fixture.detectChanges();
        };
        await click();

        expect(favoritesData.removeFavorite).toHaveBeenCalledWith(recentItem);
        expect(liveTab.favoriteUids().has(recentItem.uid)).toBe(false);
        expect(fixture.componentInstance.allItems()).toEqual([recentItem]);

        await click();

        expect(favoritesData.addFavorite).toHaveBeenCalledWith(recentItem);
        expect(liveTab.favoriteUids().has(recentItem.uid)).toBe(true);
        expect(fixture.componentInstance.allItems()).toEqual([recentItem]);
    });

    it('toggles the collection live rail with Cmd/Ctrl+B only while the live tab is on screen', async () => {
        const recentItem = {
            uid: 'm3u::playlist-1::https://example.com/one.m3u8',
            name: 'Recent One',
            contentType: 'live',
            sourceType: 'm3u',
            playlistId: 'playlist-1',
            playlistName: 'Playlist One',
            streamUrl: 'https://example.com/one.m3u8',
        } satisfies UnifiedCollectionItem;
        recentData.getRecentItems.mockResolvedValueOnce([recentItem]);
        const sidebarState = TestBed.inject(LiveLayoutSidebarStateService);
        sidebarState.setState('collection', 'expanded');

        fixture.componentRef.setInput('mode', 'recent');
        fixture.detectChanges();
        await fixture.whenStable();
        await new Promise<void>((resolve) => setTimeout(resolve, 0));

        fixture.componentInstance.isLoading.set(false);
        fixture.componentInstance.favorites.choose('live');
        fixture.componentInstance.allItems.set([recentItem]);
        fixture.detectChanges();

        const press = (repeat = false) => {
            const event = new KeyboardEvent('keydown', {
                key: 'b',
                ctrlKey: true,
                cancelable: true,
                bubbles: true,
                repeat,
            });
            document.dispatchEvent(event);
            return event;
        };

        expect(press().defaultPrevented).toBe(true);
        expect(sidebarState.isCollapsedFor('collection')()).toBe(true);
        expect(sidebarState.isCollapsedFor('m3u')()).toBe(false);
        // Kept down, the keys toggle once (3R-TOUCHE-TENUE-DIRECT-F7).
        expect(press(true).defaultPrevented).toBe(true);
        expect(sidebarState.isCollapsedFor('collection')()).toBe(true);

        // Not on the movies' rows: there is no rail to hide there.
        fixture.componentInstance.favorites.choose('movie');
        fixture.detectChanges();
        expect(press().defaultPrevented).toBe(false);
        expect(sidebarState.isCollapsedFor('collection')()).toBe(true);

        sidebarState.setState('collection', 'expanded');
        localStorage.removeItem(liveSidebarStateStorageKey('collection'));
    });

    it('removes one recent live row through the live tab remove event', async () => {
        const recentItems = [
            {
                uid: 'm3u::playlist-1::https://example.com/one.m3u8',
                name: 'Recent One',
                contentType: 'live',
                sourceType: 'm3u',
                playlistId: 'playlist-1',
                playlistName: 'Playlist One',
                streamUrl: 'https://example.com/one.m3u8',
            },
            {
                uid: 'xtream::playlist-2::live:42',
                name: 'Recent Two',
                contentType: 'live',
                sourceType: 'xtream',
                playlistId: 'playlist-2',
                playlistName: 'Playlist Two',
                xtreamId: 42,
                contentId: 1001,
            },
        ] satisfies UnifiedCollectionItem[];
        recentData.removeRecentItem.mockResolvedValue(undefined);
        recentData.getRecentItems.mockResolvedValueOnce(recentItems);
        favoritesData.getFavorites.mockResolvedValueOnce([]);

        fixture.componentRef.setInput('mode', 'recent');
        fixture.detectChanges();
        await fixture.whenStable();
        await new Promise<void>((resolve) => setTimeout(resolve, 0));

        fixture.componentInstance.isLoading.set(false);
        fixture.componentInstance.favorites.choose('live');
        fixture.componentInstance.allItems.set(recentItems);
        fixture.detectChanges();

        const liveTab = fixture.debugElement.query(
            By.directive(StubUnifiedLiveTabComponent)
        ).componentInstance as StubUnifiedLiveTabComponent;

        liveTab.removeItem.emit(recentItems[0]);
        await fixture.whenStable();

        expect(recentData.removeRecentItem).toHaveBeenCalledWith(
            recentItems[0]
        );
        expect(fixture.componentInstance.allItems()).toEqual([recentItems[1]]);
    });

    it('clears current favorites through the bulk clear service path', async () => {
        const liveItems = [
            {
                uid: 'm3u::playlist-1::one',
                name: 'Favorite One',
                contentType: 'live',
                sourceType: 'm3u',
                playlistId: 'playlist-1',
                playlistName: 'Playlist One',
                streamUrl: 'https://example.com/one.m3u8',
            },
            {
                uid: 'm3u::playlist-1::two',
                name: 'Favorite Two',
                contentType: 'live',
                sourceType: 'm3u',
                playlistId: 'playlist-1',
                playlistName: 'Playlist One',
                streamUrl: 'https://example.com/two.m3u8',
            },
        ] satisfies UnifiedCollectionItem[];
        favoritesData.getFavorites.mockResolvedValueOnce(liveItems);

        fixture.detectChanges();
        await fixture.whenStable();

        fixture.componentInstance.clearAllCurrent();
        const [dialogConfig] = dialogService.openConfirmDialog.mock.calls.at(
            -1
        ) ?? [null];

        expect(dialogConfig).toBeTruthy();

        await dialogConfig.onConfirm();

        expect(favoritesData.clearFavorites).toHaveBeenCalledTimes(1);
        expect(favoritesData.clearFavorites).toHaveBeenCalledWith(liveItems);
        expect(favoritesData.removeFavorite).not.toHaveBeenCalled();
    });

    it('reloads favorites when bulk clear persistence fails', async () => {
        const liveItems = [
            {
                uid: 'm3u::playlist-1::one',
                name: 'Favorite One',
                contentType: 'live',
                sourceType: 'm3u',
                playlistId: 'playlist-1',
                playlistName: 'Playlist One',
                streamUrl: 'https://example.com/one.m3u8',
            },
        ] satisfies UnifiedCollectionItem[];
        favoritesData.getFavorites
            .mockResolvedValueOnce(liveItems)
            .mockResolvedValueOnce(liveItems);
        favoritesData.clearFavorites.mockRejectedValueOnce(
            new Error('clear failed')
        );

        fixture.detectChanges();
        await fixture.whenStable();

        fixture.componentInstance.clearAllCurrent();
        const [dialogConfig] = dialogService.openConfirmDialog.mock.calls.at(
            -1
        ) ?? [null];

        await dialogConfig.onConfirm();

        expect(favoritesData.getFavorites).toHaveBeenCalledTimes(2);
        expect(favoritesData.getFavorites).toHaveBeenLastCalledWith(
            'all',
            undefined,
            undefined
        );
        expect(fixture.componentInstance.allItems()).toEqual(liveItems);
    });

    it('opens inline detail from history state when a detail template is projected', async () => {
        const item: UnifiedCollectionItem = {
            uid: 'xtream::xtream-1::77',
            name: 'Inline Movie',
            contentType: 'movie',
            sourceType: 'xtream',
            playlistId: 'xtream-1',
            playlistName: 'Xtream One',
            xtreamId: 77,
            categoryId: 12,
        };
        window.history.replaceState(
            {
                [OPEN_COLLECTION_DETAIL_STATE_KEY]: {
                    item,
                },
            },
            document.title
        );

        const hostFixture = TestBed.createComponent(
            HostUnifiedCollectionPageComponent
        );

        hostFixture.detectChanges();
        await hostFixture.whenStable();
        hostFixture.detectChanges();

        expect(
            hostFixture.nativeElement.querySelector('.detail-probe')
                ?.textContent
        ).toContain('Inline Movie');
        expect(
            hostFixture.componentInstance.pageComponent?.selectedContentType()
        ).toBe('movie');
    });

    it('exposes a dashboard series resume target to the inline detail host', async () => {
        const item: UnifiedCollectionItem = {
            uid: 'xtream::xtream-1::series:103',
            name: 'Resume Series',
            contentType: 'series',
            sourceType: 'xtream',
            playlistId: 'xtream-1',
            playlistName: 'Xtream One',
            xtreamId: 103,
            categoryId: 3,
        };
        window.history.replaceState(
            {
                [OPEN_COLLECTION_DETAIL_STATE_KEY]: {
                    item,
                    seriesResume: {
                        seriesXtreamId: 103,
                        contentXtreamId: 2001,
                        seasonNumber: 2,
                        episodeNumber: 1,
                    },
                },
            },
            document.title
        );

        const hostFixture = TestBed.createComponent(
            HostUnifiedCollectionPageComponent
        );
        hostFixture.detectChanges();
        await hostFixture.whenStable();
        hostFixture.detectChanges();

        expect(
            hostFixture.nativeElement.querySelector('.resume-probe')
                ?.textContent
        ).toContain('2001');
        expect(
            hostFixture.componentInstance.pageComponent?.[
                'detailState'
            ].seriesResume()?.episodeNumber
        ).toBe(1);
        hostFixture.destroy();
    });

    it('redirects cross-provider detail selections with the resume target intact', async () => {
        const originalUrl = router.url;
        router.url = '/workspace/stalker/stalker-7/favorites';
        try {
            fixture.detectChanges();
            await fixture.whenStable();
            router.navigate.mockClear();

            const seriesResume = {
                seriesXtreamId: 103,
                contentXtreamId: 2001,
                seasonNumber: 2,
                episodeNumber: 1,
            };
            fixture.componentInstance['detailState'].seriesResume.set(
                seriesResume
            );
            fixture.componentInstance.selectedDetailItem.set({
                uid: 'xtream::xtream-1::series:103',
                name: 'Resume Series',
                contentType: 'series',
                sourceType: 'xtream',
                playlistId: 'xtream-1',
                playlistName: 'Xtream One',
                xtreamId: 103,
                categoryId: 3,
            } satisfies UnifiedCollectionItem);
            fixture.detectChanges();
            await fixture.whenStable();

            expect(router.navigate).toHaveBeenCalledWith(
                ['/workspace', 'global-favorites'],
                {
                    state: {
                        [COLLECTION_VIEW_STATE_KEY]: { scope: 'all' },
                        [OPEN_COLLECTION_DETAIL_STATE_KEY]: {
                            item: expect.objectContaining({ xtreamId: 103 }),
                            seriesResume,
                        },
                    },
                }
            );
            expect(fixture.componentInstance.selectedDetailItem()).toBeNull();
        } finally {
            router.url = originalUrl;
        }
    });

    it('restores collection scope and selected content type from history state', async () => {
        setRouteParams({ id: 'playlist-1' });
        playlistsLoaded.set(true);
        fixture.destroy();
        window.history.replaceState(
            {
                [COLLECTION_VIEW_STATE_KEY]: {
                    selectedContentType: 'movie',
                    scope: 'all',
                },
            },
            document.title
        );

        const restoredFixture = TestBed.createComponent(
            UnifiedCollectionPageComponent
        );
        restoredFixture.componentRef.setInput('mode', 'recent');
        restoredFixture.componentRef.setInput('portalType', 'stalker');
        restoredFixture.componentRef.setInput('defaultScope', 'playlist');

        restoredFixture.detectChanges();
        await restoredFixture.whenStable();

        expect(restoredFixture.componentInstance.scope()).toBe('all');
        expect(restoredFixture.componentInstance.selectedContentType()).toBe(
            'movie'
        );
        expect(recentData.getRecentItems).toHaveBeenLastCalledWith(
            'all',
            'playlist-1',
            'stalker'
        );
    });

    it('closes inline detail when popstate removes the detail state', async () => {
        const item: UnifiedCollectionItem = {
            uid: 'stalker::stalker-1::series-9',
            name: 'Inline Series',
            contentType: 'series',
            sourceType: 'stalker',
            playlistId: 'stalker-1',
            playlistName: 'Stalker One',
            stalkerId: 'series-9',
            categoryId: 'series',
        };
        const hostFixture = TestBed.createComponent(
            HostUnifiedCollectionPageComponent
        );

        hostFixture.detectChanges();
        await hostFixture.whenStable();
        hostFixture.componentInstance.pageComponent?.onGridItemSelected(item);
        hostFixture.detectChanges();

        expect(
            hostFixture.nativeElement.querySelector('.detail-probe')
                ?.textContent
        ).toContain('Inline Series');

        window.history.replaceState({}, document.title);
        window.dispatchEvent(new PopStateEvent('popstate'));
        await hostFixture.whenStable();
        hostFixture.detectChanges();

        expect(
            hostFixture.nativeElement.querySelector('.detail-probe')
        ).toBeNull();
    });

    describe('its own tab clicked while a title is open in place of the list', () => {
        const LIST = '/workspace/global-favorites';
        const title: UnifiedCollectionItem = {
            uid: 'xtream::xtream-1::series:103',
            name: 'Open Series',
            contentType: 'series',
            sourceType: 'xtream',
            playlistId: 'xtream-1',
            playlistName: 'Xtream One',
            xtreamId: 103,
            categoryId: 3,
        };
        const skipped = () =>
            new NavigationSkipped(
                2,
                LIST,
                '',
                NavigationSkippedCode.IgnoredSameUrlNavigation
            );
        let host: ComponentFixture<HostUnifiedCollectionPageComponent>;
        let back: jest.SpyInstance;

        const shown = () => {
            host.detectChanges();
            return !!host.nativeElement.querySelector('.detail-probe');
        };

        beforeEach(async () => {
            back = jest
                .spyOn(window.history, 'back')
                .mockImplementation(() => undefined);
            host = TestBed.createComponent(HostUnifiedCollectionPageComponent);
            host.detectChanges();
            await host.whenStable();
        });

        afterEach(() => {
            back.mockRestore();
            window.history.replaceState({}, document.title);
        });

        it('steps back to the list it was opened from', () => {
            host.componentInstance.pageComponent?.onGridItemSelected(title);
            expect(shown()).toBe(true);

            routerSays(skipped(), { trigger: 'imperative' });

            expect(back).toHaveBeenCalledTimes(1);
        });

        it('shows the list in place when the title came from elsewhere', () => {
            window.history.replaceState(
                { [OPEN_COLLECTION_DETAIL_STATE_KEY]: { item: title } },
                document.title
            );
            window.dispatchEvent(new PopStateEvent('popstate'));
            expect(shown()).toBe(true);

            routerSays(skipped(), { trigger: 'imperative' });

            expect(back).not.toHaveBeenCalled();
            expect(shown()).toBe(false);
        });

        it('shows the list when the tab only drops the typed filter, never as it is typed', () => {
            const page = host.componentInstance.pageComponent;
            page?.onGridItemSelected(title);
            const end = new NavigationEnd(2, LIST, LIST);

            routerSays(end, {
                trigger: 'imperative',
                extras: { replaceUrl: true },
            });
            expect(shown()).toBe(true);

            routerSays(end, { trigger: 'imperative' });
            expect(shown()).toBe(false);
            expect(back).not.toHaveBeenCalled();
        });

        it('keeps the title on Back or Forward, and when the navigation brings one', () => {
            host.componentInstance.pageComponent?.onGridItemSelected(title);

            routerSays(skipped(), { trigger: 'popstate' });
            routerSays(skipped(), {
                trigger: 'imperative',
                extras: {
                    state: {
                        [OPEN_COLLECTION_DETAIL_STATE_KEY]: { item: title },
                    },
                },
            });

            expect(back).not.toHaveBeenCalled();
            expect(shown()).toBe(true);
        });

        it('keeps the title, and its player, while the mini-player holds the page aside', async () => {
            const page = host.componentInstance.pageComponent;
            page?.onGridItemSelected(title);
            expect(shown()).toBe(true);
            // What the route strategy does: out of the document, alive.
            (host.nativeElement as HTMLElement).remove();

            // Back between two other pages, a row added to the history
            // meanwhile, then a click on the tab of the page on screen.
            window.history.replaceState({}, document.title);
            window.dispatchEvent(new PopStateEvent('popstate'));
            expect(shown()).toBe(true);
            window.dispatchEvent(new Event('iptvnator-history-changed'));
            await host.whenStable();
            expect(shown()).toBe(true);
            routerSays(skipped(), { trigger: 'imperative' });
            expect(shown()).toBe(true);
            expect(back).not.toHaveBeenCalled();
        });
    });

    describe('a title closed while its player plays', () => {
        const LIST = '/workspace/global-favorites';
        const title = (id: number): UnifiedCollectionItem => ({
            uid: `xtream::xtream-1::movie:${id}`,
            name: `Film ${id}`,
            contentType: 'movie',
            sourceType: 'xtream',
            playlistId: 'xtream-1',
            playlistName: 'Xtream One',
            xtreamId: id,
            categoryId: 3,
        });
        let host: ComponentFixture<HostUnifiedCollectionPageComponent>;
        let mini: MiniPlayerService;

        const probe = (): Element | null => {
            host.detectChanges();
            return host.nativeElement.querySelector('.detail-probe');
        };
        const open = (id: number): Element | null => {
            host.componentInstance.pageComponent?.onGridItemSelected(title(id));
            return probe();
        };
        /** The page's own tab, Android's Back: the list's entry again. */
        const back = (): Element | null => {
            window.history.replaceState({}, document.title);
            window.dispatchEvent(new PopStateEvent('popstate'));
            return probe();
        };
        const play = (
            sheet: Element | null,
            desktop = true
        ): MiniPlayerClient => {
            const element = document.createElement('app-portal-inline-player');
            const video = element.appendChild(document.createElement('video'));
            Object.defineProperty(video, 'readyState', { value: 2 });
            sheet?.appendChild(element);
            const client: MiniPlayerClient = {
                element,
                desktop: () => desktop,
                close: jest.fn(),
                seekBy: jest.fn(),
                togglePlay: jest.fn(),
            };
            mini.open(client);
            return client;
        };
        /**
         * Another page opened, as the route strategy does it: this one out of
         * the document, alive, its player small. Then back, on the entry
         * `state` (none: its tab, or « Agrandir »).
         */
        const leave = (desktop = true) => {
            const page = host.nativeElement as HTMLElement;
            const home = page.parentNode;
            const films = '/workspace/xtreams/1/vod';
            if (desktop) mini.leavePage();
            else mini.shrink(true);
            page.remove();
            window.history.replaceState({}, document.title);
            routerSays(new NavigationEnd(3, films, films), {
                trigger: 'imperative',
            });
            return (
                state: unknown = {},
                trigger: Navigation['trigger'] = 'imperative'
            ): Element | null => {
                window.history.replaceState(state, document.title);
                home?.appendChild(page);
                routerSays(new NavigationEnd(4, LIST, LIST), { trigger });
                const sheet = probe();
                // The strategy again, once the page is drawn.
                mini.settle();
                return sheet;
            };
        };

        beforeEach(async () => {
            mini = TestBed.inject(MiniPlayerService);
            host = TestBed.createComponent(HostUnifiedCollectionPageComponent);
            host.detectChanges();
            await host.whenStable();
        });

        afterEach(() => {
            // Small first: a phone's full player takes its own entry back.
            mini.shrink(true);
            mini.close();
            window.history.replaceState({}, document.title);
        });

        it.each([
            ['on a PC, by its tab', true],
            ['on a phone, by a second Back', false],
        ])(
            'shows the list with the player small, then the same title again with « Agrandir », %s',
            async (_, desktop) => {
                const sheet = open(1);
                const player = play(sheet, desktop);
                // The first Back of a phone: small, over its own sheet.
                if (!desktop) mini.shrink(true);

                expect(back()).toBeNull();
                expect(mini.state()).toBe('mini');
                expect(player.close).not.toHaveBeenCalled();

                mini.expand();
                expect(probe()).toBe(sheet);
                await host.whenStable();
                expect(sheet?.contains(player.element)).toBe(true);
                expect(
                    (
                        window.history.state as Record<
                            string,
                            { item: UnifiedCollectionItem }
                        >
                    )[OPEN_COLLECTION_DETAIL_STATE_KEY].item.uid
                ).toBe(title(1).uid);
                // Closed again, chosen again in the list: its own sheet, with it.
                expect(back()).toBeNull();
                expect(open(1)).toBe(sheet);
                await host.whenStable();
                // A phone keeps it small until « Agrandir », as over any sheet.
                expect(mini.state()).toBe(desktop ? 'full' : 'mini');
                mini.expand();
                expect(sheet?.contains(player.element)).toBe(true);
            }
        );

        it.each([
            ['on a PC', true],
            ['on a phone', false],
        ])(
            'shows the list when its tab brings the page back, the player still small, %s',
            async (_, desktop) => {
                const sheet = open(1);
                const player = play(sheet, desktop);
                const comeBack = leave(desktop);
                // The film played is a new row: the list is being read again.
                window.dispatchEvent(new Event('iptvnator-history-changed'));

                expect(comeBack()).toBeNull();
                await host.whenStable();
                expect(probe()).toBeNull();
                expect(mini.state()).toBe('mini');
                expect(player.close).not.toHaveBeenCalled();

                mini.expand();
                expect(probe()).toBe(sheet);
                await host.whenStable();
                expect(sheet?.contains(player.element)).toBe(true);
            }
        );

        it('comes back with its title by « Agrandir », even when the rows are read again', async () => {
            const sheet = open(1);
            const player = play(sheet);
            const comeBack = leave();
            mini.expand();
            expect(router.navigateByUrl).toHaveBeenCalledWith(LIST);
            expect(comeBack()).toBe(sheet);
            expect(sheet?.contains(player.element)).toBe(true);

            // A heart clicked.
            window.dispatchEvent(new Event('iptvnator-favorites-changed'));
            await host.whenStable();
            expect(probe()).toBe(sheet);

            // Back, then, to an entry without a title, while the rows are
            // being read: the list.
            window.dispatchEvent(new Event('iptvnator-favorites-changed'));
            window.dispatchEvent(new PopStateEvent('popstate'));
            await host.whenStable();
            expect(probe()).toBeNull();
        });

        it('shows what the entry says when Back or a link brings the page back', async () => {
            const page = host.componentInstance.pageComponent;
            const sheet = open(1);
            const player = play(sheet);
            const own = window.history.state as unknown;
            const item = page?.selectedDetailItem();

            // Its own entry: the same title, nothing of it opened again.
            expect(leave()(own, 'popstate')).toBe(sheet);
            expect(page?.selectedDetailItem()).toBe(item);
            expect(mini.state()).toBe('full');

            // The list's, further back: on the pill it was left on.
            const list = {
                [COLLECTION_VIEW_STATE_KEY]: {
                    selectedContentType: 'series',
                    scope: 'all',
                },
            };
            expect(leave()(list, 'popstate')).toBeNull();
            expect(page?.selectedContentType()).toBe('series');
            expect(mini.state()).toBe('mini');

            // Another title's: in its own sheet, the first one still aside.
            expect(open(1)).toBe(sheet);
            await host.whenStable();
            const other = leave()({
                [OPEN_COLLECTION_DETAIL_STATE_KEY]: { item: title(2) },
            });
            expect(other?.textContent).toBe('Film 2');
            expect(other).not.toBe(sheet);
            expect(mini.state()).toBe('mini');
            expect(player.close).not.toHaveBeenCalled();
        });

        it('lets the title go with its player, and one that never played at once', () => {
            const page = host.componentInstance.pageComponent;
            const first = open(1);
            play(first);
            back();

            // Another title read meanwhile, then left: the first still waits.
            expect(open(2)).not.toBe(first);
            expect(back()).toBeNull();
            expect(page?.detailSheets().map((sheet) => sheet.aside)).toEqual([
                true,
            ]);

            mini.close();
            host.detectChanges();
            expect(page?.detailSheets()).toEqual([]);

            open(3);
            back();
            expect(page?.detailSheets()).toEqual([]);
        });
    });

    it('routes cross-provider collection detail opens through the global collection route', async () => {
        const item: UnifiedCollectionItem = {
            uid: 'xtream::xtream-1::77',
            name: 'Cross Provider Movie',
            contentType: 'movie',
            sourceType: 'xtream',
            playlistId: 'xtream-1',
            playlistName: 'Xtream One',
            xtreamId: 77,
            categoryId: 12,
        };
        const hostFixture = TestBed.createComponent(
            HostUnifiedCollectionPageComponent
        );
        setRouteParams({ id: 'host-playlist' });
        router.url = '/workspace/stalker/host/recent';
        hostFixture.componentInstance.mode = 'recent';
        hostFixture.componentInstance.portalType = 'stalker';

        hostFixture.detectChanges();
        await hostFixture.whenStable();
        hostFixture.componentInstance.pageComponent?.onScopeChange('all');
        // The history's « Films » pill (T16), IPTVnator's tab under it.
        hostFixture.componentInstance.pageComponent?.favorites.choose('movie');

        hostFixture.componentInstance.pageComponent?.onGridItemSelected(item);

        expect(window.history.state).toEqual(
            expect.objectContaining({
                [COLLECTION_VIEW_STATE_KEY]: {
                    selectedContentType: 'movie',
                    scope: 'all',
                },
            })
        );
        expect(router.navigate).toHaveBeenCalledWith(
            ['/workspace', 'global-recent'],
            {
                state: {
                    [COLLECTION_VIEW_STATE_KEY]: { scope: 'all' },
                    [OPEN_COLLECTION_DETAIL_STATE_KEY]: {
                        item: expect.objectContaining({
                            uid: item.uid,
                            name: item.name,
                            contentType: item.contentType,
                            sourceType: item.sourceType,
                            playlistId: item.playlistId,
                            playlistName: item.playlistName,
                            xtreamId: item.xtreamId,
                            categoryId: String(item.categoryId),
                        }),
                    },
                },
            }
        );
    });
});
