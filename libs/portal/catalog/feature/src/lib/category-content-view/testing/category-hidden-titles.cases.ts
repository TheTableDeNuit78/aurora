import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { CatalogCardMenuComponent } from '../catalog-card-menu/catalog-card-menu.component';
import { CategoryContentViewComponent } from '../category-content-view.component';

/**
 * C73 B (Hugo, 18 Nov 2026 at 20:05; `films.md` § 2.2 point 10): « Masquer
 * ce titre » from a card's menu, and the old ghost chip « N titre(s)
 * masqué(s) · réafficher » at the end of the toolbar. Registered inside the
 * showcase block, its loader set.
 */
export function registerHiddenTitlesCases({ catalog }: { catalog: object }) {
    const facade = catalog as {
        hiddenTitles?: unknown;
        mergeDuplicates?: unknown;
    };
    const titles = () => {
        const count = signal(0);
        return {
            supported: signal(true),
            count,
            hide: jest.fn(),
            unhide: jest.fn(),
            unhideShown: jest.fn(() => count.set(0)),
        };
    };
    const create = async () => {
        const own = TestBed.createComponent(CategoryContentViewComponent);
        own.detectChanges();
        await own.whenStable();
        own.detectChanges();
        return own;
    };

    it("offers the facade's « N titre(s) masqué(s) · réafficher » after « Sans doublons »", async () => {
        const hidden = titles();
        facade.hiddenTitles = hidden;
        facade.mergeDuplicates = {
            supported: signal(true),
            enabled: signal(false),
            setEnabled: jest.fn(),
        };
        const own = await create();
        const host = own.nativeElement as HTMLElement;
        const chip = () =>
            host.querySelector<HTMLButtonElement>(
                '[data-test-id="catalog-hidden-titles"]'
            );
        try {
            // Nothing hidden from this screen yet.
            expect(chip()).toBeNull();

            hidden.count.set(3);
            own.detectChanges();
            expect(
                host.querySelector('[data-test-id="catalog-merge-duplicates"]')
                    ?.nextElementSibling
            ).toBe(chip());
            expect(chip()?.classList).toContain('catalog-toolbar__chip');
            expect(chip()?.textContent).toContain(
                'WORKSPACE.SHOWCASE_TOOLBAR.HIDDEN_TITLES'
            );
            // The old chip's `offline` icon (lucide WifiOff), 12px.
            expect(
                chip()
                    ?.querySelector('mat-icon')
                    ?.getAttribute('data-mat-icon-name')
            ).toBe('wifi_off');

            chip()?.click();
            own.detectChanges();
            expect(hidden.unhideShown).toHaveBeenCalledTimes(1);
            expect(chip()).toBeNull();

            // Live: no chip, whatever Films and Series hold.
            hidden.count.set(2);
            hidden.supported.set(false);
            own.detectChanges();
            expect(chip()).toBeNull();
        } finally {
            own.destroy();
            delete facade.hiddenTitles;
            delete facade.mergeDuplicates;
        }
    });

    it('opens the card menu where the grid asks, with what the facade can hide', async () => {
        const hidden = titles();
        facade.hiddenTitles = hidden;
        const own = await create();
        try {
            const menu = own.debugElement.query(
                By.directive(CatalogCardMenuComponent)
            ).componentInstance as CatalogCardMenuComponent;
            expect(menu.hiddenTitles()).toBe(hidden);
            const open = jest.spyOn(menu, 'open').mockImplementation(() => {
                /* the menu's own spec opens it */
            });
            const request = {
                item: { title: 'Dune' },
                clientX: 140,
                clientY: 220,
                event: new MouseEvent('contextmenu'),
            };
            (
                own.debugElement.query(By.css('app-grid-list'))
                    .componentInstance as {
                    cardMenuRequested: { emit(value: unknown): void };
                }
            ).cardMenuRequested.emit(request);
            expect(open).toHaveBeenCalledWith(request);
        } finally {
            own.destroy();
            delete facade.hiddenTitles;
        }
    });
}
