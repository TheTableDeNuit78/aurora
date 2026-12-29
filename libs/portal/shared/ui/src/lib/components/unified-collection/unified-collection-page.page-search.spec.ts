import { signal } from '@angular/core';
import { ComponentFixture } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
    CATALOG_LIST_SEARCH,
    CatalogListSearch,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { UnifiedCollectionPageComponent } from './unified-collection-page.component';
import { unifiedCollectionPageBed } from './testing/unified-collection-page.bed';
import { StubUnifiedFavoritesFamiliesComponent } from './testing/unified-collection-tab-stubs';

/**
 * Favourites' own field (C200 b, Hugo, 29 Nov 2026 at 18:05: « Q2, oui »):
 * while the bar's magnifier looks through the whole account, Favourites keep
 * « Rechercher dans cette liste… » for themselves, on the same `q`. History
 * keeps its « Filtrer… » alone, never a second field for the same `q`.
 */
describe('UnifiedCollectionPageComponent — the page’s own field (C200 b)', () => {
    const pageField = signal(true);
    const query = signal('dune');
    const input = jest.fn();
    const listSearch: CatalogListSearch = { query, input, pageField };
    const bed = unifiedCollectionPageBed(
        [],
        [{ provide: CATALOG_LIST_SEARCH, useValue: listSearch }]
    );
    let fixture: ComponentFixture<UnifiedCollectionPageComponent>;

    beforeEach(async () => {
        pageField.set(true);
        query.set('dune');
        fixture = await bed.setUp();
    });

    async function show(): Promise<void> {
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.componentInstance.isLoading.set(false);
        fixture.componentInstance.allItems.set([]);
        fixture.detectChanges();
    }

    const host = () => fixture.nativeElement as HTMLElement;
    const field = () =>
        host().querySelector<HTMLInputElement>(
            '.collection-header-actions [data-test-id="page-list-search"]'
        );

    it('gives Favourites the field while the bar looks through the account, and passes each keystroke on', async () => {
        await show();

        expect(field()?.value).toBe('dune');
        field()!.value = 'matrix';
        field()!.dispatchEvent(new Event('input'));
        expect(input).toHaveBeenCalledWith('matrix');

        pageField.set(false);
        fixture.detectChanges();
        expect(field()).toBeNull();
    });

    // 5-FAVORIS-HISTORIQUE-CHAQUE-LETTRE-F6: the rows read `q`, written 0.3 s
    // after the last letter.
    it('filters the rows at each letter, before the address has it', async () => {
        await show();
        fixture.componentInstance.allItems.set([
            {
                uid: 'xtream::playlist-1::dune',
                name: 'Dune',
                contentType: 'movie',
                sourceType: 'xtream',
                playlistId: 'playlist-1',
                playlistName: 'Playlist One',
            },
        ]);

        for (const typed of ['d', 'du', 'dun ']) {
            query.set(typed);
            fixture.detectChanges();
            const rows = fixture.debugElement.query(
                By.directive(StubUnifiedFavoritesFamiliesComponent)
            ).componentInstance as StubUnifiedFavoritesFamiliesComponent;
            expect(rows.searchTerm()).toBe(typed.trim());
        }
    });

    it('leaves History its own « Filtrer… » alone, showing what is typed, its last space too', async () => {
        fixture.componentRef.setInput('mode', 'recent');
        await show();

        const filter = () =>
            host().querySelector<HTMLInputElement>('.hist-search__box');
        expect(filter()).not.toBeNull();
        expect(
            host().querySelector('[data-test-id="page-list-search"]')
        ).toBeNull();

        // « dune 2 », the 2 deleted: the space went with it, and the next
        // letter stuck to « dune ».
        for (const typed of ['dune 2', 'dune ']) {
            filter()!.value = typed;
            query.set(typed);
            fixture.detectChanges();
            expect(filter()!.value).toBe(typed);
        }
    });

    /**
     * 3R-E2E-NAVIGATION-CONTEXT-INSTABLE-F4: on a playlist without favorites,
     * « All playlists » put the loading header in place of the real one for
     * the time of the read, so the field was built again and what was typed
     * meanwhile was lost (navigation-context.e2e.ts:107, red on 18 Dec 2026).
     */
    describe('an empty list that loads again', () => {
        // Nothing typed yet: « nothing here » could show.
        beforeEach(() => query.set(''));

        const dune: UnifiedCollectionItem = {
            uid: 'xtream::playlist-2::dune',
            name: 'Dune',
            contentType: 'movie',
            sourceType: 'xtream',
            playlistId: 'playlist-2',
            playlistName: 'Playlist Two',
        };

        async function settle(): Promise<void> {
            for (let i = 0; i < 4; i++) {
                fixture.detectChanges();
                await fixture.whenStable();
            }
            fixture.detectChanges();
        }

        /** « This playlist », read and empty; then « All playlists ». */
        async function switchToAll(
            read: jest.Mock,
            rows: UnifiedCollectionItem[]
        ): Promise<void> {
            bed.setRouteParams({ id: 'playlist-1' });
            bed.setRouteQueryParams({ scope: 'playlist' });
            bed.playlistsLoaded.set(true);
            await settle();
            expect(fixture.componentInstance.isLoading()).toBe(false);

            box()!.focus();
            const typedIn = box();
            expect(document.activeElement).toBe(typedIn);

            let answer!: (rows: UnifiedCollectionItem[]) => void;
            read.mockReturnValueOnce(
                new Promise((resolve) => (answer = resolve))
            );
            fixture.componentInstance.onScopeChange('all');
            fixture.detectChanges();

            expect(fixture.componentInstance.isLoading()).toBe(true);
            expect(box()).toBe(typedIn);
            expect(document.activeElement).toBe(typedIn);
            // The real switch, not its stand-in; the rows to come below,
            // never « nothing here » while nothing is known.
            expect(host().querySelector('.toggle-placeholder')).toBeNull();
            expect(
                host().querySelector('.collection-content[aria-busy]')
            ).not.toBeNull();
            expect(
                host().querySelector('.skeleton-list, .hist-list--skeleton')
            ).not.toBeNull();
            expect(host().querySelector('.fav-empty')).toBeNull();

            answer(rows);
            await settle();
            expect(fixture.componentInstance.isLoading()).toBe(false);
            expect(box()).toBe(typedIn);
            expect(document.activeElement).toBe(typedIn);
            expect(
                host().querySelector('.skeleton-list, .hist-list--skeleton')
            ).toBeNull();
        }

        const box = () =>
            field() ??
            host().querySelector<HTMLInputElement>('.hist-search__box');

        it('keeps Favourites’ field, what is typed and its focus', async () => {
            await switchToAll(bed.favoritesData.getFavorites, [dune]);
            expect(fixture.componentInstance.allItems()).toEqual([dune]);
        });

        it('keeps History’s « Filtrer… » too, even when nothing comes', async () => {
            fixture.componentRef.setInput('mode', 'recent');
            await switchToAll(bed.recentData.getRecentItems, []);
        });
    });
});
