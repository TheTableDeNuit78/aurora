import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Router } from '@angular/router';
import { CatalogCardMenuComponent } from '../catalog-card-menu/catalog-card-menu.component';
import { CategoryContentViewComponent } from '../category-content-view.component';

/**
 * C75 A (Hugo, 19 Nov 2026 at 14:29; `films.md` § 3.2): the old card's other
 * rows. The page hands its menu the star its cards show and the facade's
 * film rows; « Ouvrir la fiche » opens the card as a click does, and
 * « Télécharger » opens it asking its page to download it once. Registered
 * inside the showcase block, its loader set.
 */
export function registerCardMenuCases({ catalog }: { catalog: object }) {
    const facade = catalog as {
        hiddenTitles?: unknown;
        createGridFavorites?: unknown;
        createCardActions?: unknown;
        selectItem: jest.Mock;
    };

    it('gives the card menu the star and the film rows, and opens the card from it', async () => {
        const favorites = { ids: signal(new Set(['42'])), toggle: jest.fn() };
        const actions = {
            supported: signal(true),
            canDownload: signal(true),
            isWatched: jest.fn(() => false),
            canToggleWatched: jest.fn(() => true),
            toggleWatched: jest.fn(),
            copyLink: jest.fn(),
        };
        facade.hiddenTitles = {
            supported: signal(true),
            count: signal(0),
            hide: jest.fn(),
            unhide: jest.fn(),
            unhideShown: jest.fn(),
        };
        facade.createGridFavorites = jest.fn(() => favorites);
        facade.createCardActions = jest.fn(() => actions);
        facade.selectItem.mockReturnValue(['42']);
        const own = TestBed.createComponent(CategoryContentViewComponent);
        try {
            own.detectChanges();
            await own.whenStable();
            own.detectChanges();
            const menu = own.debugElement.query(
                By.directive(CatalogCardMenuComponent)
            ).componentInstance as CatalogCardMenuComponent;
            expect(facade.createCardActions).toHaveBeenCalledTimes(1);
            expect(menu.favorites()).toBe(favorites);
            expect(menu.actions()).toBe(actions);

            const router = TestBed.inject(Router) as unknown as {
                navigate: jest.Mock;
            };
            const dune = { xtream_id: 42, title: 'Dune' };
            menu.opened.emit(dune);
            expect(facade.selectItem).toHaveBeenLastCalledWith(dune);
            expect(router.navigate).toHaveBeenLastCalledWith(['42'], {
                relativeTo: expect.any(Object),
                queryParamsHandling: 'preserve',
            });

            menu.downloadRequested.emit(dune);
            expect(router.navigate).toHaveBeenLastCalledWith(['42'], {
                relativeTo: expect.any(Object),
                queryParamsHandling: 'preserve',
                state: { downloadOnArrival: true },
            });
            expect(router.navigate).toHaveBeenCalledTimes(2);
        } finally {
            own.destroy();
            delete facade.hiddenTitles;
            delete facade.createGridFavorites;
            delete facade.createCardActions;
        }
    });
}
