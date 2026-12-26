import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { CatalogShowcaseLayoutService } from '@iptvnator/portal/shared/util';
import { CategoryContentViewComponent } from '../category-content-view.component';
import type { MockGridListComponent } from './mock-grid-list.test-stubs';

/**
 * The account's strip over Films and Series, coming and going. On the
 * showcase cases' own page: kept apart for the file-length budget.
 */
export function registerShowcaseStripCases({
    getFixture,
    render,
    query,
}: {
    getFixture(): ComponentFixture<CategoryContentViewComponent>;
    render(): Promise<void>;
    query(selector: string): HTMLElement | null;
}) {
    // The account's "saved catalog" strip heads the page: under the
    // bar it would hide, so the page stays IPTVnator's meanwhile.
    it("keeps IPTVnator's page while the account's warning strip shows", async () => {
        const layout = TestBed.inject(CatalogShowcaseLayoutService);
        const strip = {};
        const frames: FrameRequestCallback[] = [];
        const frame = jest
            .spyOn(window, 'requestAnimationFrame')
            .mockImplementation((run) => frames.push(run));
        layout.showNotice(strip, true);
        try {
            await render();
            expect(query('[data-test-id="catalog-showcase-lead"]')).toBeNull();
            expect(
                query('.category-content-layout > .category-content-header')
            ).not.toBeNull();
            expect(layout.active()).toBe(false);

            // The provider is back: the showcase comes above the
            // cards, which went down (C676 A). The title at the top is
            // read before, put back in the render that draws the page,
            // then once the browser has laid it out.
            const { topTitle } = getFixture().debugElement.query(
                By.css('app-grid-list')
            ).componentInstance as MockGridListComponent;
            const lead = () =>
                query('[data-test-id="catalog-showcase-lead"]') !== null;
            let title: ReturnType<typeof topTitle.anchor> = {
                key: '1',
                layout: '6x190',
                fromLine: 0,
            };
            const steps: unknown[] = [];
            jest.spyOn(topTitle, 'anchor').mockImplementation(() => {
                steps.push({ read: title, lead: lead() });
                return title;
            });
            jest.spyOn(topTitle, 'restore').mockImplementation((back) => {
                steps.push({ back, lead: lead() });
                return true;
            });
            frames.length = 0;
            layout.showNotice(strip, false);
            await render();
            expect(lead()).toBe(true);
            expect(layout.active()).toBe(true);
            const back = { back: title, lead: true };
            expect(steps).toEqual([{ read: title, lead: false }, back]);
            while (frames.length) frames.shift()?.(0);
            expect(steps.slice(2)).toEqual([back]);

            // Cut again, the page at its top: it stays there.
            title = null;
            steps.length = 0;
            layout.showNotice(strip, true);
            await render();
            expect(lead()).toBe(false);
            expect(steps).toEqual([{ read: null, lead: true }]);
        } finally {
            frame.mockRestore();
            layout.showNotice(strip, false);
        }
    });
}
