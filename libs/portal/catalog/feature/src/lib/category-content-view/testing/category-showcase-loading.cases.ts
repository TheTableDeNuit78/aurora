import { WritableSignal } from '@angular/core';
import { ComponentFixture } from '@angular/core/testing';
import { CategoryContentViewComponent } from '../category-content-view.component';

/**
 * 3R-TEL-FILMS-SAUT-IMPORT-F5 (10 Dec 2026): Films opened on a phone while the
 * account imports — the showcase's place is kept until its code lands, and
 * the showcase is told the catalogue still loads, to keep its skeleton.
 * Registered inside the showcase's block, its loader set.
 */
export function registerShowcaseLoadingCases({
    getFixture,
    render,
    query,
    isPaginatedContentLoading,
}: {
    getFixture(): ComponentFixture<CategoryContentViewComponent>;
    render(): Promise<void>;
    query(selector: string): HTMLElement | null;
    isPaginatedContentLoading: WritableSignal<boolean>;
}) {
    // The app opened on Films, the showcase's code lands after the first
    // frame — its place kept meanwhile (the phone draws it: the stylesheet),
    // then the showcase in it, the place gone.
    it('keeps the showcase’s place while its code loads, then the showcase in it', async () => {
        getFixture().detectChanges();
        const place = query(
            '[data-test-id="catalog-showcase-lead"] > [data-test-id="catalog-showcase-placeholder"]'
        );
        expect(place).not.toBeNull();
        expect(place?.getAttribute('aria-hidden')).toBe('true');
        expect(
            place?.querySelectorAll(
                '.catalog-showcase-placeholder__track > .catalog-showcase-placeholder__card'
            ).length
        ).toBe(2);
        expect(
            place?.querySelector('.catalog-showcase-placeholder__points')
        ).not.toBeNull();
        expect(query('lib-catalog-hero')).toBeNull();

        await render();
        expect(
            query('[data-test-id="catalog-showcase-placeholder"]')
        ).toBeNull();
        expect(query('lib-catalog-hero .test-showcase')).not.toBeNull();
    });

    // An account being imported has no title yet — the showcase is told, to
    // keep its skeleton.
    it('tells the showcase while the catalogue is still loading', async () => {
        isPaginatedContentLoading.set(true);
        await render();
        const importing = () =>
            query('.test-showcase')?.getAttribute('data-importing');
        expect(importing()).toBe('true');

        isPaginatedContentLoading.set(false);
        await render();
        expect(importing()).toBe('false');
    });
}
