import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
    COLLECTION_VIEW_STATE_KEY,
    matchesOpenLiveCollectionItem,
    OPEN_LIVE_COLLECTION_ITEM_STATE_KEY,
    OpenLiveCollectionItemState,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { PicturesKept } from '@iptvnator/ui/components';
import { UnifiedCollectionPageComponent } from './unified-collection-page.component';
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
