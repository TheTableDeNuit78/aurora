import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatButtonToggleGroup } from '@angular/material/button-toggle';
import { By } from '@angular/platform-browser';
import {
    CollectionScope,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { COLLECTION_RELOAD_INDICATOR_DELAY_MS } from '@iptvnator/portal/shared/data-access';
import { SettingsStore } from '@iptvnator/services';
import { patchState } from '@ngrx/signals';
import { unprotected } from '@ngrx/signals/testing';
import { UnifiedCollectionPageComponent } from './unified-collection-page.component';
import { unifiedCollectionPageBed } from './testing/unified-collection-page.bed';
import { StubUnifiedLiveTabComponent } from './testing/unified-collection-tab-stubs';

/**
 * The page suite's reload feedback, split off
 * `unified-collection-page.component.spec.ts` to keep both under the
 * file-length budget: the same bed, the same tests, the same names.
 */
describe('UnifiedCollectionPageComponent', () => {
    const bed = unifiedCollectionPageBed();
    const {
        playlistsLoaded,
        favoritesData,
        dialogService,
        setRouteParams,
        setRouteQueryParams,
    } = bed;
    let fixture: ComponentFixture<UnifiedCollectionPageComponent>;

    beforeEach(async () => {
        fixture = await bed.setUp();
    });

    describe('reload feedback while items stay on screen', () => {
        const liveItem = {
            uid: 'm3u::playlist-1::https://example.com/one.m3u8',
            name: 'Channel One',
            contentType: 'live',
            sourceType: 'm3u',
            playlistId: 'playlist-1',
            playlistName: 'Playlist One',
            streamUrl: 'https://example.com/one.m3u8',
        } satisfies UnifiedCollectionItem;
        const otherLiveItem = {
            ...liveItem,
            uid: 'm3u::playlist-2::https://example.com/two.m3u8',
            name: 'Channel Two',
            playlistId: 'playlist-2',
            playlistName: 'Playlist Two',
            streamUrl: 'https://example.com/two.m3u8',
        } satisfies UnifiedCollectionItem;

        function deferred<T>(): {
            promise: Promise<T>;
            resolve: (value: T) => void;
        } {
            let resolve!: (value: T) => void;
            const promise = new Promise<T>((r) => {
                resolve = r;
            });
            return { promise, resolve };
        }

        async function flushMicrotasks(): Promise<void> {
            for (let i = 0; i < 8; i++) {
                await Promise.resolve();
            }
        }

        function liveTab(): StubUnifiedLiveTabComponent | null {
            return (
                fixture.debugElement.query(
                    By.directive(StubUnifiedLiveTabComponent)
                )?.componentInstance ?? null
            );
        }

        function reloadBar(): HTMLElement | null {
            return fixture.nativeElement.querySelector(
                '.collection-reload-bar'
            );
        }

        function contentRegion(): HTMLElement {
            return fixture.nativeElement.querySelector('.collection-content');
        }

        function scopeToggleValue(): CollectionScope {
            return fixture.debugElement
                .query(By.css('.scope-toggle'))
                .injector.get(MatButtonToggleGroup).value;
        }

        async function mountWithLiveItems(
            scope: CollectionScope = 'playlist',
            items: UnifiedCollectionItem[] = [liveItem]
        ): Promise<void> {
            setRouteParams({ id: 'playlist-1' });
            setRouteQueryParams({ scope });
            playlistsLoaded.set(true);
            fixture.componentRef.setInput('portalType', 'm3u');
            fixture.componentRef.setInput('defaultScope', undefined);
            favoritesData.getFavorites.mockResolvedValueOnce(items);

            fixture.detectChanges();
            await fixture.whenStable();
            // Favourites open on « Tout » (T14 F4): the « Chaînes » pill gives
            // IPTVnator's live tab, whose reload feedback is measured here.
            fixture.componentInstance.favorites.choose('live');
            fixture.detectChanges();

            expect(fixture.componentInstance.isLoading()).toBe(false);
            expect(fixture.componentInstance.isReloading()).toBe(false);
            expect(liveTab()?.items()).toEqual(items);
            expect(scopeToggleValue()).toBe(scope);
        }

        afterEach(() => {
            jest.useRealTimers();
        });

        it('keeps the previous items and live tab mounted and shows the bar only after the grace period', async () => {
            await mountWithLiveItems();
            jest.useFakeTimers();
            const pending = deferred<UnifiedCollectionItem[]>();
            favoritesData.getFavorites.mockReturnValueOnce(pending.promise);

            fixture.componentInstance.onScopeChange('all');
            fixture.detectChanges();

            expect(favoritesData.getFavorites).toHaveBeenLastCalledWith(
                'all',
                'playlist-1',
                'm3u'
            );
            expect(fixture.componentInstance.isReloading()).toBe(true);
            expect(fixture.componentInstance.isLoading()).toBe(false);
            expect(fixture.componentInstance.showReloadIndicator()).toBe(false);
            expect(reloadBar()).toBeNull();
            expect(
                fixture.nativeElement.querySelector('.skeleton-list')
            ).toBeNull();
            expect(liveTab()?.items()).toEqual([liveItem]);
            expect(liveTab()?.reloading()).toBe(false);
            expect(contentRegion().getAttribute('aria-busy')).toBe('true');
            expect(scopeToggleValue()).toBe('all');

            jest.advanceTimersByTime(COLLECTION_RELOAD_INDICATOR_DELAY_MS);
            fixture.detectChanges();

            expect(reloadBar()).not.toBeNull();
            expect(reloadBar()?.getAttribute('mode')).toBe('indeterminate');
            expect(contentRegion().classList).toContain(
                'collection-content--reloading'
            );
            expect(liveTab()?.items()).toEqual([liveItem]);
            expect(liveTab()?.reloading()).toBe(true);

            pending.resolve([liveItem, otherLiveItem]);
            await flushMicrotasks();
            fixture.detectChanges();

            expect(fixture.componentInstance.isReloading()).toBe(false);
            expect(reloadBar()).toBeNull();
            expect(contentRegion().getAttribute('aria-busy')).toBeNull();
            expect(contentRegion().classList).not.toContain(
                'collection-content--reloading'
            );
            expect(liveTab()?.items()).toEqual([liveItem, otherLiveItem]);
            expect(liveTab()?.reloading()).toBe(false);
        });

        it('does not clear the indicator when a superseded reload settles', async () => {
            await mountWithLiveItems();
            jest.useFakeTimers();
            const first = deferred<UnifiedCollectionItem[]>();
            const second = deferred<UnifiedCollectionItem[]>();
            favoritesData.getFavorites
                .mockReturnValueOnce(first.promise)
                .mockReturnValueOnce(second.promise);

            fixture.componentInstance.onScopeChange('all');
            fixture.detectChanges();
            fixture.componentInstance.onScopeChange('playlist');
            fixture.detectChanges();

            expect(favoritesData.getFavorites).toHaveBeenCalledTimes(3);
            jest.advanceTimersByTime(COLLECTION_RELOAD_INDICATOR_DELAY_MS);
            fixture.detectChanges();
            expect(reloadBar()).not.toBeNull();

            first.resolve([]);
            await flushMicrotasks();
            fixture.detectChanges();

            expect(fixture.componentInstance.isReloading()).toBe(true);
            expect(reloadBar()).not.toBeNull();
            expect(liveTab()?.items()).toEqual([liveItem]);

            second.resolve([otherLiveItem]);
            await flushMicrotasks();
            fixture.detectChanges();

            expect(fixture.componentInstance.isReloading()).toBe(false);
            expect(reloadBar()).toBeNull();
            expect(liveTab()?.items()).toEqual([otherLiveItem]);
        });

        it('never shows the bar for a reload that settles inside the grace period', async () => {
            await mountWithLiveItems();
            jest.useFakeTimers();
            const pending = deferred<UnifiedCollectionItem[]>();
            favoritesData.getFavorites.mockReturnValueOnce(pending.promise);

            fixture.componentInstance.onScopeChange('all');
            fixture.detectChanges();
            pending.resolve([otherLiveItem]);
            await flushMicrotasks();
            fixture.detectChanges();
            jest.advanceTimersByTime(COLLECTION_RELOAD_INDICATOR_DELAY_MS * 2);
            fixture.detectChanges();

            expect(fixture.componentInstance.isReloading()).toBe(false);
            expect(fixture.componentInstance.showReloadIndicator()).toBe(false);
            expect(reloadBar()).toBeNull();
            expect(liveTab()?.items()).toEqual([otherLiveItem]);
        });

        it('binds Clear and reorder to the scope that loaded the rows still on screen', async () => {
            await mountWithLiveItems('all', [liveItem, otherLiveItem]);
            const pending = deferred<UnifiedCollectionItem[]>();
            favoritesData.getFavorites.mockReturnValueOnce(pending.promise);

            fixture.componentInstance.onScopeChange('playlist');
            fixture.detectChanges();

            expect(scopeToggleValue()).toBe('playlist');
            expect(liveTab()?.items()).toEqual([liveItem, otherLiveItem]);

            fixture.componentInstance.clearAllCurrent();
            const [dialogConfig] =
                dialogService.openConfirmDialog.mock.calls.at(-1) ?? [null];
            expect(dialogConfig.message).toContain(
                'CLEAR_FAVORITES_DIALOG_MESSAGE_ALL'
            );

            await fixture.componentInstance.onReorder([
                otherLiveItem,
                liveItem,
            ]);
            expect(favoritesData.reorder).toHaveBeenLastCalledWith(
                [otherLiveItem, liveItem],
                { scope: 'all', playlistId: 'playlist-1', portalType: 'm3u' }
            );

            pending.resolve([liveItem]);
            await flushMicrotasks();
            fixture.detectChanges();

            await fixture.componentInstance.onReorder([liveItem]);
            expect(favoritesData.reorder).toHaveBeenLastCalledWith([liveItem], {
                scope: 'playlist',
                playlistId: 'playlist-1',
                portalType: 'm3u',
            });
            fixture.componentInstance.clearAllCurrent();
            const [playlistDialogConfig] =
                dialogService.openConfirmDialog.mock.calls.at(-1) ?? [null];
            expect(playlistDialogConfig.message).toContain(
                'CLEAR_FAVORITES_DIALOG_MESSAGE_PLAYLIST'
            );
        });

        // Choice C56 B (Hugo, 18 Nov 2026 at 01:07: « Tu peux me cacher les
        // favoris, les reprises, etc. »): hidden from view, never removed.
        it('hides a favorite of another language under "French only", keeps it through a drag and Clear, and shows it again unticked', async () => {
            const foreignItem = {
                ...liveItem,
                uid: 'm3u::playlist-1::https://example.com/de.m3u8',
                name: '|DE| Das Erste',
                streamUrl: 'https://example.com/de.m3u8',
            } satisfies UnifiedCollectionItem;
            const settings = TestBed.inject(SettingsStore);
            patchState(unprotected(settings), { showFrenchContentOnly: true });
            setRouteParams({ id: 'playlist-1' });
            setRouteQueryParams({ scope: 'all' });
            playlistsLoaded.set(true);
            fixture.componentRef.setInput('portalType', 'm3u');
            fixture.componentRef.setInput('defaultScope', undefined);
            favoritesData.getFavorites.mockResolvedValueOnce([
                liveItem,
                foreignItem,
                otherLiveItem,
            ]);
            fixture.detectChanges();
            await fixture.whenStable();
            // « Chaînes », IPTVnator's live tab (Favourites open on « Tout »).
            fixture.componentInstance.favorites.choose('live');
            fixture.detectChanges();

            expect(liveTab()?.items()).toEqual([liveItem, otherLiveItem]);

            // The drag gives the shown rows; the hidden one keeps its slot.
            await fixture.componentInstance.onReorder([
                otherLiveItem,
                liveItem,
            ]);
            expect(favoritesData.reorder).toHaveBeenLastCalledWith(
                [otherLiveItem, foreignItem, liveItem],
                { scope: 'all', playlistId: 'playlist-1', portalType: 'm3u' }
            );

            // Clear empties what is shown only.
            fixture.componentInstance.clearAllCurrent();
            const [dialogConfig] =
                dialogService.openConfirmDialog.mock.calls.at(-1) ?? [null];
            await dialogConfig.onConfirm();
            expect(favoritesData.clearFavorites).toHaveBeenLastCalledWith([
                otherLiveItem,
                liveItem,
            ]);
            fixture.detectChanges();
            expect(fixture.componentInstance.allItems()).toEqual([foreignItem]);

            patchState(unprotected(settings), { showFrenchContentOnly: false });
            fixture.detectChanges();
            expect(liveTab()?.items()).toEqual([foreignItem]);
        });

        // C142 a (Hugo, 25 Nov 2026 at 16:15: « je ne veux pas cacher un film
        // en fr »): a foreign film the listening heard in French shows in the
        // catalog, so its favorite shows too — under the title it was heard as.
        it('keeps a foreign film the listening heard in French under "French only"', async () => {
            const film = (xtreamId: number, name: string) =>
                ({
                    uid: `xtream::playlist-1::movie::${xtreamId}`,
                    name,
                    contentType: 'movie',
                    sourceType: 'xtream',
                    playlistId: 'playlist-1',
                    playlistName: 'Playlist One',
                    xtreamId,
                }) satisfies UnifiedCollectionItem;
            const heard = film(71, 'EN - Minimum Security (MULTI) (2026) (FR)');
            const renamed = film(72, 'DE - Das Boot');
            const unheard = film(73, 'AR - Ohh My Dog');
            const host = window as { electron?: unknown };
            const saved = host.electron;
            host.electron = {
                ...(saved as object),
                dbGetAppState: jest.fn(async (key: string) =>
                    key === 'aurora:heard-french:playlist-1'
                        ? JSON.stringify({
                              'movie:71': {
                                  f: true,
                                  v: 'french',
                                  n: heard.name,
                                  t: 1,
                              },
                              'movie:72': {
                                  f: true,
                                  v: 'french',
                                  n: 'DE - Das U-Boot',
                                  t: 1,
                              },
                          })
                        : null
                ),
            };
            try {
                const settings = TestBed.inject(SettingsStore);
                patchState(unprotected(settings), {
                    showFrenchContentOnly: true,
                });
                favoritesData.getFavorites.mockResolvedValue([
                    heard,
                    renamed,
                    unheard,
                ]);
                for (let i = 0; i < 6; i++) {
                    fixture.detectChanges();
                    await fixture.whenStable();
                    await new Promise<void>((resolve) =>
                        setTimeout(resolve, 0)
                    );
                }

                expect(fixture.componentInstance.allItems()).toHaveLength(3);
                // Only the film heard under its own name is shown.
                expect(fixture.componentInstance.visibleItems()).toEqual([
                    heard,
                ]);
            } finally {
                host.electron = saved;
            }
        });

        it('keeps the empty first load on the skeleton instead of the reload indicator', async () => {
            const pending = deferred<UnifiedCollectionItem[]>();
            favoritesData.getFavorites.mockReturnValueOnce(pending.promise);

            fixture.detectChanges();

            expect(fixture.componentInstance.isLoading()).toBe(true);
            expect(fixture.componentInstance.isReloading()).toBe(false);
            expect(
                fixture.nativeElement.querySelector('.skeleton-list')
            ).not.toBeNull();

            pending.resolve([]);
            await flushMicrotasks();
            fixture.detectChanges();

            expect(fixture.componentInstance.isLoading()).toBe(false);
        });
    });
});
