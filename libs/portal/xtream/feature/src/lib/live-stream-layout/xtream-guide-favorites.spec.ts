import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { NEVER, type Observable, of } from 'rxjs';
import { LivePageHeaderComponent } from '@iptvnator/portal/shared/ui';
import {
    FavoritesService,
    XtreamSeenFavorites,
} from '@iptvnator/portal/xtream/data-access';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import { setupLiveStreamLayoutNativeFixture } from './live-stream-layout-native.test-fixture';
import { injectXtreamLiveFavoriteCount } from './xtream-guide-favorites';

/**
 * T12 D2: « · 12 dans tes favoris » of the old Direct's header
 * (`notes/ecrans-ancien/direct.md` § 1). The header only draws it; an Xtream
 * account's page counts it.
 */
@Component({ template: '' })
class HostComponent {
    readonly playlistId = signal<string | undefined>('account-1');
    readonly count = injectXtreamLiveFavoriteCount(() => this.playlistId());
}

describe('injectXtreamLiveFavoriteCount', () => {
    let fixture: ComponentFixture<HostComponent>;
    let favorites: unknown[];
    const getFavorites = jest.fn((): Observable<unknown[]> => of(favorites));

    const settle = async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
    };
    const count = () => fixture.componentInstance.count();

    beforeEach(() => {
        favorites = [];
        getFavorites.mockClear();
        TestBed.configureTestingModule({
            imports: [HostComponent],
            providers: [
                { provide: FavoritesService, useValue: { getFavorites } },
            ],
        });
        fixture = TestBed.createComponent(HostComponent);
    });

    it('counts the live channels still in the catalogue, the same stream once', async () => {
        favorites = [
            { type: 'live', content_id: 1, xtream_id: 11, category_id: 1 },
            { type: 'live', content_id: 2, xtream_id: 12, category_id: 1 },
            // The same stream twice (two copies) counts once.
            { type: 'live', content_id: 3, xtream_id: 12, category_id: 2 },
            { type: 'movie', content_id: 4, xtream_id: 13, category_id: 1 },
            {
                type: 'live',
                content_id: 5,
                xtream_id: 14,
                category_id: 1,
                catalog_status: 'missing',
            },
        ];
        await settle();

        expect(getFavorites).toHaveBeenCalledWith('account-1', false);
        expect(count()).toBe(2);
    });

    // 5-DIRECT-ETOILES-RETOUR-VIDES-F3: Direct is built again at each visit,
    // and its header said nothing of them until the base had answered.
    it('has the count of the last visit in its first image, a star turned since included', async () => {
        favorites = [
            { type: 'live', content_id: 1, xtream_id: 11, category_id: 1 },
            { type: 'live', content_id: null, xtream_id: 12, category_id: 1 },
        ];
        await settle();
        expect(count()).toBe(1);

        const visit = () => {
            fixture.destroy();
            getFavorites.mockReturnValueOnce(NEVER);
            fixture = TestBed.createComponent(HostComponent);
            fixture.detectChanges();
            return count();
        };
        expect(visit()).toBe(1);
        TestBed.inject(XtreamSeenFavorites).turn(
            'account-1',
            'live',
            '13',
            true
        );
        expect(visit()).toBe(2);

        // Changed elsewhere, it waits for the base.
        window.dispatchEvent(new Event('iptvnator-favorites-changed'));
        expect(visit()).toBe(0);
    });

    it('reads the favourites again when one changes', async () => {
        await settle();
        expect(count()).toBe(0);

        favorites = [
            { type: 'live', content_id: 1, xtream_id: 11, category_id: 1 },
        ];
        window.dispatchEvent(new Event('iptvnator-favorites-changed'));
        await settle();
        expect(count()).toBe(1);

        // Until that reading answers, the account's last count stays.
        getFavorites.mockReturnValueOnce(NEVER);
        window.dispatchEvent(new Event('iptvnator-favorites-changed'));
        await settle();
        expect(count()).toBe(1);

        // Another account's is not known yet: not this one's.
        getFavorites.mockReturnValueOnce(NEVER);
        fixture.componentInstance.playlistId.set('account-2');
        await settle();
        expect(getFavorites).toHaveBeenLastCalledWith('account-2', false);
        expect(count()).toBe(0);
    });

    it('counts none without an account, nor after leaving one', async () => {
        fixture.componentInstance.playlistId.set(undefined);
        favorites = [
            { type: 'live', content_id: 1, xtream_id: 11, category_id: 1 },
        ];
        await settle();
        expect(getFavorites).not.toHaveBeenCalled();
        expect(count()).toBe(0);

        fixture.componentInstance.playlistId.set('account-1');
        await settle();
        expect(count()).toBe(1);
        fixture.componentInstance.playlistId.set(undefined);
        await settle();
        expect(count()).toBe(0);
    });
});

describe("LiveStreamLayoutComponent — its header's favourites", () => {
    const { emptyList, restoreElectron, xtreamStore } =
        setupLiveStreamLayoutNativeFixture();

    afterEach(restoreElectron);

    it("gives Direct's header the account's favourite channels", async () => {
        const favorites = TestBed.inject(FavoritesService);
        (favorites.getFavorites as jest.Mock).mockReturnValue(
            of([
                { type: 'live', content_id: 1, xtream_id: 11, category_id: 1 },
                { type: 'live', content_id: 2, xtream_id: 12, category_id: 1 },
            ])
        );
        xtreamStore.selectedItem.set(null);
        xtreamStore.selectedCategoryId.set(null);
        emptyList.set([{ xtream_id: 11, name: 'TF1', category_id: '1' }]);
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        const header = fixture.debugElement.query(
            By.directive(LivePageHeaderComponent)
        ).componentInstance as LivePageHeaderComponent;
        expect(header.favorites()).toBe(2);
        fixture.destroy();
    });
});
