import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { NavigationStart } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import {
    type ListedTitle,
    TitleListsService,
} from '@iptvnator/portal/shared/data-access/title-lists';
import {
    type CollectionScope,
    COLLECTION_VIEW_STATE_KEY,
    matchesOpenLiveCollectionItem,
    OPEN_LIVE_COLLECTION_ITEM_STATE_KEY,
    OpenLiveCollectionItemState,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { PicturesKept } from '@iptvnator/ui/components';
import { SettingsStore } from '@iptvnator/services';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { TitleListGesturesService } from '../../title-lists/title-list-gestures.service';
import { ContentCardComponent } from '../content-card/content-card.component';
import { UnifiedCollectionPageComponent } from './unified-collection-page.component';
import { createTitleListsScreen } from './unified-collection-title-lists';
import { unifiedCollectionPageBed } from './testing/unified-collection-page.bed';
import {
    StubUnifiedFavoritesFamiliesComponent,
    StubUnifiedGridTabComponent,
    StubUnifiedLiveTabComponent,
} from './testing/unified-collection-tab-stubs';

/**
 * Favourites' « Tout » and the old app's pills (T14 F3–F5,
 * `notes/ecrans-ancien/favoris.md`): the families first, each kind's pill
 * giving IPTVnator's own tab back, a tile playing its channel there.
 */
describe('UnifiedCollectionPageComponent — Favourites « Tout »', () => {
    const bed = unifiedCollectionPageBed();
    const { favoritesData, recentData } = bed;
    let fixture: ComponentFixture<UnifiedCollectionPageComponent>;

    const row = (
        uid: string,
        contentType: 'live' | 'movie' | 'series'
    ): UnifiedCollectionItem => ({
        uid: `m3u::playlist-1::${uid}`,
        name: uid,
        contentType,
        sourceType: 'm3u',
        playlistId: 'playlist-1',
        playlistName: 'Playlist One',
        streamUrl: `https://example.com/${uid}.m3u8`,
    });
    const arte = row('Arte', 'live');
    const dune = row('Dune', 'movie');

    beforeEach(async () => {
        fixture = await bed.setUp();
    });

    afterEach(() => window.history.replaceState({}, document.title));

    async function show(
        items: UnifiedCollectionItem[],
        target = fixture
    ): Promise<void> {
        target.detectChanges();
        await target.whenStable();
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        target.componentInstance.isLoading.set(false);
        target.componentInstance.allItems.set(items);
        target.detectChanges();
    }

    const host = () => fixture.nativeElement as HTMLElement;
    const pill = (key: string) =>
        host().querySelector<HTMLButtonElement>(
            `.fav-pill[data-pill="${key}"]`
        );
    const families = () =>
        fixture.debugElement.query(
            By.directive(StubUnifiedFavoritesFamiliesComponent)
        )?.componentInstance as
            StubUnifiedFavoritesFamiliesComponent | undefined;
    const liveTab = () =>
        fixture.debugElement.query(By.directive(StubUnifiedLiveTabComponent))
            ?.componentInstance as StubUnifiedLiveTabComponent | undefined;
    const gridTab = () =>
        fixture.debugElement.query(By.directive(StubUnifiedGridTabComponent))
            ?.componentInstance as StubUnifiedGridTabComponent | undefined;
    function choose(key: string): void {
        pill(key)?.click();
        fixture.detectChanges();
    }

    it('opens filled Favourites on « Tout »: every family, no Clear nor rail button, the order kept', async () => {
        await show([arte, dune]);

        expect(pill('all')?.getAttribute('aria-pressed')).toBe('true');
        expect(families()?.items()).toEqual([arte, dune]);
        expect(families()?.sortMode()).toBe(
            fixture.componentInstance.favoritesSort.mode()
        );
        expect(liveTab()).toBeUndefined();
        expect(gridTab()).toBeUndefined();
        expect(host().querySelector('.content-toggle')).toBeNull();
        // The tiles follow IPTVnator's sort; Clear and the rail wait for a
        // kind's own pill, where they act on that kind only.
        expect(host().querySelector('.favorites-sort-button')).not.toBeNull();
        expect(host().querySelector('.collection-sidebar-toggle')).toBeNull();
        // The registry's icon name (C99 A: no icon font, so no ligature text).
        expect(
            host().querySelector(
                '.collection-header-actions mat-icon[data-mat-icon-name="delete_sweep"]'
            )
        ).toBeNull();

        // Another order: the tiles have it at once, nothing read again.
        const sort = fixture.componentInstance.favoritesSort;
        const order = sort.mode();
        sort.setMode('name-desc');
        fixture.detectChanges();
        expect(families()?.sortMode()).toBe('name-desc');
        expect(fixture.componentInstance.isLoading()).toBe(false);
        sort.setMode(order);
    });

    // 5-GRILLES-IMAGES-GARDEES-RETOUR-F8: back here, they draw at once.
    it('keeps the pictures it drew once he leaves, Favourites’ and the history’s apart', async () => {
        await show([dune]);
        const draw = (url: string) => {
            const poster = document.createElement('img');
            poster.src = url;
            host().append(poster);
            poster.dispatchEvent(new Event('load'));
        };
        draw('https://posters.example/dune.jpg');
        fixture.componentRef.setInput('mode', 'recent');
        draw('https://posters.example/ran.jpg');
        const kept = TestBed.inject(PicturesKept);
        fixture.destroy();

        const favorites = kept.of('favorites');
        expect(favorites.has('https://posters.example/dune.jpg')).toBe(true);
        expect(favorites.size).toBe(1);
        expect(kept.of('recent').has('https://posters.example/ran.jpg')).toBe(
            true
        );
    });

    it('keeps the pills’ place while loading, never IPTVnator’s switch; the history its bar’s', () => {
        fixture.detectChanges();

        expect(fixture.componentInstance.isLoading()).toBe(true);
        // The switch Favourites no longer have flashed here, then the pills
        // took its place (and an e2e helper clicked the ghost).
        expect(host().querySelector('.content-toggle')).toBeNull();
        expect(host().querySelector('.fav-pills')).toBeNull();
        const placeholder = host().querySelector('.fav-pills-placeholder');
        expect(placeholder?.getAttribute('aria-hidden')).toBe('true');
        expect(placeholder?.hasAttribute('inert')).toBe(true);
        expect(
            [...host().querySelectorAll('.fav-pill-placeholder')].map(
                (shown) => [
                    shown.textContent?.trim(),
                    shown.classList.contains('fav-pill--on'),
                ]
            )
        ).toEqual(
            fixture.componentInstance.favorites.pills.map((shown) => [
                shown.labelKey,
                shown.key === 'all',
            ])
        );

        // T16: the history's field and pills, inert, and grey rows.
        fixture.componentRef.setInput('mode', 'recent');
        fixture.detectChanges();
        expect(host().querySelector('.content-toggle')).toBeNull();
        expect(host().querySelector('.fav-pills-placeholder')).toBeNull();
        const bar = host().querySelector('.hist-toolbar');
        expect(bar?.getAttribute('aria-hidden')).toBe('true');
        expect(bar?.hasAttribute('inert')).toBe(true);
        expect(
            host().querySelectorAll('.hist-list--skeleton .hist-row')
        ).toHaveLength(6);
    });

    it('gives each kind’s pill IPTVnator’s tab back, and « Tout » the families again', async () => {
        await show([arte, dune]);

        choose('live');
        expect(pill('live')?.getAttribute('aria-pressed')).toBe('true');
        expect(pill('all')?.getAttribute('aria-pressed')).toBe('false');
        expect(liveTab()?.items()).toEqual([arte]);
        expect(families()).toBeUndefined();
        expect(
            host().querySelector('.collection-sidebar-toggle')
        ).not.toBeNull();
        expect(
            host().querySelector(
                '.collection-header-actions mat-icon[data-mat-icon-name="delete_sweep"]'
            )
        ).not.toBeNull();

        choose('movie');
        expect(gridTab()?.items()).toEqual([dune]);
        expect(gridTab()?.contentType()).toBe('movie');

        choose('all');
        expect(families()?.items()).toEqual([arte, dune]);
        expect(gridTab()).toBeUndefined();
    });

    it('shows the old empty screen on a kind’s pill that holds nothing', async () => {
        await show([arte]);

        choose('series');

        expect(pill('series')?.getAttribute('aria-pressed')).toBe('true');
        expect(host().querySelector('.fav-empty')).not.toBeNull();
        expect(gridTab()).toBeUndefined();
        expect(families()).toBeUndefined();
    });

    it('plays a tile’s channel in IPTVnator’s live tab, on its pill', async () => {
        await show([arte, dune]);

        families()?.channelOpened.emit(arte);
        fixture.detectChanges();

        expect(fixture.componentInstance.favorites.showingAll()).toBe(false);
        expect(fixture.componentInstance.selectedContentType()).toBe('live');
        expect(pill('live')?.getAttribute('aria-pressed')).toBe('true');
        const target = liveTab()?.autoOpenItem() as OpenLiveCollectionItemState;
        expect(target).toEqual(
            expect.objectContaining({
                contentType: 'live',
                sourceType: 'm3u',
                playlistId: 'playlist-1',
                title: 'Arte',
            })
        );
        expect(matchesOpenLiveCollectionItem(arte, target)).toBe(true);

        liveTab()?.autoOpenHandled.emit();
        expect(fixture.componentInstance.pendingAutoOpenLiveItem()).toBeNull();
    });

    it('keeps « Tout » in the history entry, and a kind’s pill without it', async () => {
        await show([arte, dune]);
        const entry = () =>
            (window.history.state as Record<string, Record<string, unknown>>)[
                COLLECTION_VIEW_STATE_KEY
            ];

        expect(entry()?.['showAll']).toBe(true);
        choose('movie');
        expect(entry()?.['showAll']).toBeUndefined();
        expect(entry()?.['selectedContentType']).toBe('movie');
    });

    it.each([
        [{ selectedContentType: 'movie' }, false, 'movie'],
        [{ selectedContentType: 'movie', showAll: true }, true, 'all'],
    ])(
        'lands on the pill the history entry %j left',
        async (viewState, showingAll, pressed) => {
            fixture.destroy();
            window.history.replaceState(
                { [COLLECTION_VIEW_STATE_KEY]: viewState },
                document.title
            );
            fixture = TestBed.createComponent(UnifiedCollectionPageComponent);
            fixture.componentRef.setInput('mode', 'favorites');
            fixture.componentRef.setInput('defaultScope', 'all');

            await show([arte, dune]);

            expect(fixture.componentInstance.favorites.showingAll()).toBe(
                showingAll
            );
            expect(pill(pressed)?.getAttribute('aria-pressed')).toBe('true');
        }
    );

    it('starts on « Chaînes » when a channel was sent here to play', async () => {
        fixture.destroy();
        window.history.replaceState(
            {
                [OPEN_LIVE_COLLECTION_ITEM_STATE_KEY]: {
                    contentType: 'live',
                    sourceType: 'm3u',
                    playlistId: 'playlist-1',
                    itemId: arte.streamUrl,
                    title: 'Arte',
                },
            },
            document.title
        );
        fixture = TestBed.createComponent(UnifiedCollectionPageComponent);
        fixture.componentRef.setInput('mode', 'favorites');
        fixture.componentRef.setInput('defaultScope', 'all');

        await show([arte, dune]);

        expect(fixture.componentInstance.favorites.showingAll()).toBe(false);
        expect(liveTab()?.autoOpenItem()).not.toBeNull();
    });

    it('gives the history « Tout » too, kept in its entry, its rows day by day, and each kind IPTVnator’s tab', async () => {
        recentData.getRecentItems.mockResolvedValue([]);
        favoritesData.getFavorites.mockResolvedValue([]);
        fixture.componentRef.setInput('mode', 'recent');
        await show([arte, dune]);
        const shown = () =>
            (window.history.state as Record<string, Record<string, unknown>>)[
                COLLECTION_VIEW_STATE_KEY
            ]?.['showAll'];
        const chip = (key: string) =>
            host().querySelector<HTMLButtonElement>(
                `.hist-chip[data-pill="${key}"]`
            );

        expect(host().querySelector('.fav-pills')).toBeNull();
        expect(host().querySelector('.content-toggle')).toBeNull();
        expect(families()).toBeUndefined();
        expect(chip('all')?.getAttribute('aria-pressed')).toBe('true');
        expect(
            [...host().querySelectorAll('.hist-title')].map((title) =>
                title.textContent?.trim()
            )
        ).toEqual(['Arte', 'Dune']);
        await fixture.whenStable();
        expect(shown()).toBe(true);

        // « Films » with films: IPTVnator's grid, its heart and its menu, as
        // Favourites' pills give it (T14 F3).
        chip('movie')?.click();
        fixture.detectChanges();
        await fixture.whenStable();
        expect(chip('movie')?.getAttribute('aria-pressed')).toBe('true');
        expect(host().querySelector('app-unified-history-days')).toBeNull();
        expect(gridTab()?.items()).toEqual([dune]);
        expect(gridTab()?.contentType()).toBe('movie');
        expect(shown()).toBeUndefined();

        // « Chaînes » with channels: IPTVnator's list and player.
        chip('live')?.click();
        fixture.detectChanges();
        expect(host().querySelector('app-unified-history-days')).toBeNull();
        expect(liveTab()?.items()).toEqual([arte]);

        // « Séries » without any: the old app's words, not an empty grid.
        chip('series')?.click();
        fixture.detectChanges();
        expect(gridTab()).toBeUndefined();
        expect(
            host().querySelector('app-unified-history-days .hist-empty__title')
                ?.textContent
        ).toContain('WORKSPACE.HISTORY.NONE_SERIES');
    });
});

const listed = (
    id: string,
    name: string,
    account = 'maison',
    type: 'movie' | 'series' = 'movie'
): ListedTitle => ({
    account,
    type,
    id,
    name,
    poster: `https://example.com/${id}.jpg`,
});
const xtreamAccount = (id: string) =>
    ({
        _id: id,
        title: `Compte ${id}`,
        serverUrl: `http://${id}.example`,
    }) as unknown as PlaylistMeta;
const alien: UnifiedCollectionItem = {
    uid: 'xtream::maison::movie:99',
    name: 'Alien',
    contentType: 'movie',
    sourceType: 'xtream',
    playlistId: 'maison',
    playlistName: 'Compte maison',
    xtreamId: 99,
};

/**
 * Idea 122 (Hugo, 22 Dec 2026): « Tu crées tes listes (« À voir plus tard »,
 * « Avec les potes »…), un titre peut être dans plusieurs, et Favoris les
 * montre à gauche ».
 */
describe('UnifiedCollectionPageComponent — his own lists beside the favourites', () => {
    const bed = unifiedCollectionPageBed(
        [],
        [
            {
                provide: SettingsStore,
                useValue: { showCoverTitles: signal(false) },
            },
        ]
    );
    let fixture: ComponentFixture<UnifiedCollectionPageComponent>;
    const arte: UnifiedCollectionItem = {
        ...alien,
        uid: 'xtream::maison::live:7',
        name: 'Arte',
        contentType: 'live',
        xtreamId: 7,
    };

    beforeEach(async () => {
        localStorage.setItem(
            'aurora-title-lists',
            JSON.stringify([
                {
                    id: 'later',
                    name: '',
                    made: 0,
                    named: 0,
                    titles: [{ ...listed('11', 'Dune'), at: 10 }],
                },
                {
                    id: 'potes',
                    name: 'Avec les potes',
                    made: 5,
                    named: 5,
                    titles: [
                        // Of an account this PC does not have.
                        { ...listed('12', 'Parti', 'vendu'), at: 40 },
                        {
                            ...listed('30', 'Dark', 'maison', 'series'),
                            at: 30,
                        },
                        { ...listed('11', 'Dune'), at: 20 },
                    ],
                },
            ])
        );
        fixture = await bed.setUp();
        bed.playlists.set([xtreamAccount('maison'), xtreamAccount('mer')]);
        bed.playlistsLoaded.set(true);
    });

    afterEach(() => {
        window.history.replaceState({}, document.title);
        localStorage.clear();
    });

    async function show(items = [alien, arte]): Promise<void> {
        fixture.detectChanges();
        await fixture.whenStable();
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        fixture.componentInstance.isLoading.set(false);
        fixture.componentInstance.allItems.set(items);
        fixture.detectChanges();
    }

    const host = () => fixture.nativeElement as HTMLElement;
    const words = (element: Element | null) =>
        (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const entries = () => [
        ...host().querySelectorAll<HTMLButtonElement>('.title-lists__one'),
    ];
    const pill = (key: string) =>
        host().querySelector<HTMLButtonElement>(
            `.fav-pill[data-pill="${key}"]`
        );
    const lit = (buttons: Iterable<Element>) =>
        [...buttons].map((button) => button.getAttribute('aria-pressed'));
    function press(button: HTMLElement | null | undefined): void {
        button?.click();
        fixture.detectChanges();
    }
    const cards = () =>
        fixture.debugElement
            .queryAll(By.directive(ContentCardComponent))
            .map((card) => card.componentInstance as ContentCardComponent);
    const names = () => cards().map((card) => card.title());
    const entry = () =>
        (window.history.state as Record<string, Record<string, unknown>>)[
            COLLECTION_VIEW_STATE_KEY
        ];

    it('shows them under the pills, « Mes favoris » first, each with its number', async () => {
        // There from the first moment: nothing moves once the favourites are read.
        fixture.detectChanges();
        expect(fixture.componentInstance.isLoading()).toBe(true);
        expect(entries()).toHaveLength(4);

        await show();
        expect(
            entries().map((one) => [
                words(one.querySelector('.title-lists__name')),
                words(one.querySelector('.title-lists__count')),
            ])
        ).toEqual([
            ['TITLE_LISTS.ALL', '2'],
            ['TITLE_LISTS.LATER', '1'],
            ['Avec les potes', '2'],
            ['TITLE_LISTS.NEW', ''],
        ]);
        expect(lit(entries())).toEqual(['true', 'false', 'false', null]);
        expect(host().classList).toContain('has-title-lists');
        // The four pills keep their place: the lists come after them.
        const pills = host().querySelector('.fav-pills') as Element;
        expect(
            pills.compareDocumentPosition(entries()[0]) &
                Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
    });

    it('opens a list in the favourites’ place, the latest title first, and a pill leaves it', async () => {
        await show();
        press(entries()[2]);

        expect(names()).toEqual(['Dark', 'Dune']);
        expect(words(host().querySelector('.fav-family__title'))).toBe(
            'Avec les potes'
        );
        expect(lit(entries())).toEqual(['false', 'false', 'true', null]);
        expect(lit(host().querySelectorAll('.fav-pill'))).toEqual([
            'false',
            'false',
            'false',
            'false',
        ]);
        // Neither the order of the favourites nor their « Tout vider » there.
        const clear = () =>
            host().querySelector(
                '.collection-header-actions mat-icon[data-mat-icon-name="delete_sweep"]'
            );
        expect(host().querySelector('.favorites-sort-button')).toBeNull();
        expect(clear()).toBeNull();
        // Even opened from « Films », whose own favourites have that button.
        press(pill('movie'));
        expect(clear()).not.toBeNull();
        press(entries()[2]);
        expect(names()).toEqual(['Dark', 'Dune']);
        expect(clear()).toBeNull();

        press(pill('all'));
        expect(host().querySelector('app-title-list-view')).toBeNull();
        expect(
            fixture.debugElement.query(
                By.directive(StubUnifiedFavoritesFamiliesComponent)
            )
        ).not.toBeNull();
        expect(lit(entries())).toEqual(['true', 'false', 'false', null]);
    });

    it('opens a list while he has no favourite at all', async () => {
        await show([]);
        expect(host().classList).toContain('is-fav-empty');
        press(entries()[2]);
        expect(names()).toEqual(['Dark', 'Dune']);
        expect(host().classList).not.toContain('is-fav-empty');
        expect(host().querySelector('app-title-list-view')).not.toBeNull();
    });

    it('leaves « Chaînes » its whole page, and comes back on « Tout »', async () => {
        await show();
        press(pill('live'));
        expect(entries()).toHaveLength(0);
        expect(host().classList).not.toContain('has-title-lists');

        press(pill('all'));
        expect(entries()).toHaveLength(4);
    });

    it('takes a title off by its lit bookmark, his favourites and his other lists left alone', async () => {
        await show();
        press(entries()[2]);
        const bookmark = host().querySelectorAll<HTMLElement>(
            'app-title-list-view .remove-button'
        )[1];
        expect(bookmark.getAttribute('aria-label')).toBe('TITLE_LISTS.REMOVE');
        press(bookmark);

        expect(names()).toEqual(['Dark']);
        expect(
            TestBed.inject(TitleListsService)
                .lists()
                .map(({ titles }) => titles.map(({ name }) => name))
        ).toEqual([['Dune'], ['Parti', 'Dark']]);
        expect(bed.favoritesData.removeFavorite).not.toHaveBeenCalled();
    });

    it('opens a card as a favourite’s, and as no favourite: its sheet stays without a star', async () => {
        await show();
        press(entries()[2]);
        const opened = jest
            .spyOn(fixture.componentInstance, 'onGridItemSelected')
            .mockImplementation(() => undefined);

        cards()[0].cardClick.emit();

        const [item] = opened.mock.calls[0];
        expect(item).toEqual(
            expect.objectContaining({
                name: 'Dark',
                contentType: 'series',
                sourceType: 'xtream',
                playlistId: 'maison',
                playlistName: 'Compte maison',
                xtreamId: 30,
                posterUrl: 'https://example.com/30.jpg',
            })
        );
        expect(item.favoriteId).toBeUndefined();
    });

    it('filters the open list by what he types', async () => {
        await show();
        press(entries()[2]);
        bed.setRouteQueryParams({ q: 'dun' });
        fixture.detectChanges();
        expect(names()).toEqual(['Dune']);

        bed.setRouteQueryParams({ q: 'rien' });
        fixture.detectChanges();
        expect(names()).toEqual([]);
        expect(
            host().querySelector('app-title-list-view .fav-family__none')
        ).not.toBeNull();
    });

    it('opens the list he just made', async () => {
        await show();
        jest.spyOn(
            TestBed.inject(TitleListGesturesService),
            'name'
        ).mockResolvedValue('potes');
        press(entries()[3]);
        await fixture.whenStable();
        fixture.detectChanges();
        expect(names()).toEqual(['Dark', 'Dune']);
    });

    it('comes back to the list he left for a sheet', async () => {
        await show();
        press(entries()[2]);
        expect(entry()?.['list']).toBe('potes');
        const left = window.history.state;
        press(pill('all'));
        expect(entry()?.['list']).toBeUndefined();

        fixture.destroy();
        window.history.replaceState(left, document.title);
        fixture = TestBed.createComponent(UnifiedCollectionPageComponent);
        fixture.componentRef.setInput('mode', 'favorites');
        fixture.componentRef.setInput('defaultScope', 'all');
        // There at once, his favourites still being read.
        fixture.detectChanges();
        expect(fixture.componentInstance.isLoading()).toBe(true);
        expect(names()).toEqual(['Dark', 'Dune']);
        await show();
        expect(names()).toEqual(['Dark', 'Dune']);
    });

    it('opens each list at its top, and a sheet closed by Back gives it back where it was left', async () => {
        const list = () =>
            host().querySelector('[data-collection-list]') as HTMLElement;
        await show();
        press(entries()[2]);
        expect(list().tagName).toBe('APP-TITLE-LIST-VIEW');
        list().scrollTop = 420;
        press(entries()[1]);
        expect(names()).toEqual(['Dune']);
        expect(list().scrollTop).toBe(0);

        // Renamed or filled, the same list never moves under him.
        press(entries()[2]);
        list().scrollTop = 420;
        TestBed.inject(TitleListsService).set(
            'potes',
            listed('9', 'Heat'),
            true
        );
        fixture.detectChanges();
        expect(names()).toEqual(['Heat', 'Dark', 'Dune']);
        expect(list().scrollTop).toBe(420);

        // Left for another page, then Back: there in the first image, his
        // favourites still being read.
        bed.routerSays(new NavigationStart(3, '/workspace/dashboard'), {});
        fixture.destroy();
        fixture = TestBed.createComponent(UnifiedCollectionPageComponent);
        fixture.componentRef.setInput('mode', 'favorites');
        fixture.componentRef.setInput('defaultScope', 'all');
        fixture.detectChanges();
        expect(fixture.componentInstance.isLoading()).toBe(true);
        expect(list().scrollTop).toBe(420);
    });

    it('shows none of it in the history, nor without an Xtream account', async () => {
        await show();
        bed.playlists.set([
            { _id: 'm3u', title: 'M3U' } as unknown as PlaylistMeta,
        ]);
        fixture.detectChanges();
        expect(entries()).toHaveLength(0);

        bed.playlists.set([xtreamAccount('maison')]);
        fixture.detectChanges();
        expect(entries()).toHaveLength(4);
        fixture.componentRef.setInput('mode', 'recent');
        fixture.detectChanges();
        expect(entries()).toHaveLength(0);
    });
});

describe('createTitleListsScreen', () => {
    const scope = signal<CollectionScope>('all');
    const accounts = signal<PlaylistMeta[]>([]);
    const items = signal<readonly UnifiedCollectionItem[]>([]);
    const isLoading = signal(false);
    const portalType = signal<string | undefined>('xtream');
    let lists: TitleListsService;
    const create = () =>
        TestBed.runInInjectionContext(() =>
            createTitleListsScreen({
                isFavorites: signal(true),
                portalType,
                playlistId: signal('maison'),
                scope,
                accounts,
                items,
                isLoading,
                onChannels: signal(false),
                searchTerm: signal(''),
                left: undefined,
            })
        );

    beforeEach(() => {
        localStorage.clear();
        scope.set('all');
        accounts.set([xtreamAccount('maison'), xtreamAccount('mer')]);
        items.set([]);
        isLoading.set(false);
        portalType.set('xtream');
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
        });
        lists = TestBed.inject(TitleListsService);
    });

    afterEach(() => localStorage.clear());

    it('shows the titles of the accounts on screen, and says how many wait in the others', () => {
        for (const account of ['maison', 'mer', 'vendu'])
            lists.set('later', listed('11', account, account), true);
        const screen = create();
        screen.open('later');
        const shown = () => ({
            count: screen.entries()[0].count,
            names: screen
                .opened()
                ?.items.map(({ name }) => name)
                .sort(),
            elsewhere: screen.opened()?.elsewhere,
        });

        // « Tous les comptes »: all but the one this PC does not have.
        expect(shown()).toEqual({
            count: 2,
            names: ['maison', 'mer'],
            elsewhere: 0,
        });
        scope.set('playlist');
        expect(shown()).toEqual({ count: 1, names: ['maison'], elsewhere: 1 });
    });

    it('waits for something to put in a list, or a list of his', () => {
        const screen = create();
        expect(screen.shown()).toBe(false);
        isLoading.set(true);
        expect(screen.shown()).toBe(true);
        isLoading.set(false);
        items.set([alien]);
        expect(screen.shown()).toBe(true);
        items.set([]);
        lists.create('Avec les potes');
        expect(screen.shown()).toBe(true);

        // An M3U account's own favourites: nothing of it can be listed.
        scope.set('playlist');
        portalType.set('m3u');
        expect(screen.shown()).toBe(false);
    });

    it('goes back to the favourites once the open list is deleted', () => {
        const id = lists.create('Avec les potes') ?? '';
        const screen = create();
        screen.open(id);
        expect(screen.opened()?.name).toBe('Avec les potes');
        screen.remove();
        expect(screen.opened()).toBeNull();
        expect(lists.lists().map((list) => list.id)).toEqual(['later']);
    });
});
