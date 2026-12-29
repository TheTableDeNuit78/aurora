import { Type } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NavigationStart } from '@angular/router';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { UnifiedCollectionPageComponent } from '../unified-collection-page.component';
import { unifiedCollectionPageBed } from './unified-collection-page.bed';

/**
 * A title closed by Back, and the list where it was left. Kept apart so the
 * page suite stays under the file-length budget.
 */
export function registerListPlaceCases(
    getFixture: () => ComponentFixture<UnifiedCollectionPageComponent>,
    host: Type<{ pageComponent?: UnifiedCollectionPageComponent }>,
    bed: Pick<
        ReturnType<typeof unifiedCollectionPageBed>,
        'favoritesData' | 'router' | 'routerSays'
    >
): void {
    it('closes inline detail on a Back, its list where it was left (DEFAUT-FAVORIS-HISTORIQUE-TELECHARGEMENTS-PLACE)', async () => {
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
        const openPage = async () => {
            bed.favoritesData.getFavorites.mockResolvedValueOnce([item]);
            const page = TestBed.createComponent(host);
            page.detectChanges();
            await page.whenStable();
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
            page.detectChanges();
            return page;
        };
        // It would read these rows first, and hear every Back.
        getFixture().destroy();
        let hostFixture = await openPage();
        const sheet = () =>
            hostFixture.nativeElement.querySelector('.detail-probe');
        const list = (): HTMLElement =>
            hostFixture.nativeElement.querySelector('[data-collection-list]');
        const openTitle = () => {
            hostFixture.componentInstance.pageComponent?.onGridItemSelected(
                item
            );
            hostFixture.detectChanges();
        };
        const goBack = async () => {
            const arrived = new Promise((resolve) =>
                window.addEventListener('popstate', resolve, { once: true })
            );
            window.history.back();
            await arrived;
            await hostFixture.whenStable();
            hostFixture.detectChanges();
        };

        list().scrollTop = 420;
        openTitle();
        expect(sheet()?.textContent).toContain('Inline Series');
        expect(list()).toBeNull();

        await goBack();
        expect(sheet()).toBeNull();
        expect(list().scrollTop).toBe(420);

        // Gone up again before the next title: at its top on the next Back.
        list().scrollTop = 0;
        openTitle();
        await goBack();
        expect(list().scrollTop).toBe(0);

        // Left for another page: a page born on that same entry, and a Back,
        // already on the entry it shows, writes nothing there.
        list().scrollTop = 300;
        bed.routerSays(new NavigationStart(3, '/workspace/dashboard'), {});
        list().scrollTop = 80;
        bed.routerSays(new NavigationStart(4, bed.router.url, 'popstate'), {});
        hostFixture.destroy();
        hostFixture = await openPage();
        expect(list().scrollTop).toBe(300);
        window.history.replaceState({}, document.title);
    });
}
