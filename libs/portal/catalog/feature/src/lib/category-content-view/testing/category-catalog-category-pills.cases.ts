import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
    signal,
    WritableSignal,
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import {
    CatalogShowcaseLayoutService,
    CatalogShowcaseNotice,
} from '@iptvnator/portal/shared/util';
import { CategoryContentViewComponent } from '../category-content-view.component';

/** What the workspace lends under the pills (4.64). */
@Component({
    selector: 'app-lent-notice-stub',
    template: '{{ section() }}',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
class LentNoticeStubComponent {
    readonly section = input('');
}

/**
 * T-CATEGORIES-PASTILLES (Hugo, 7 Dec 2026 at 21:10, #2184: « termine aussi
 * toute la maquette du téléphone »): on a phone held upright, the workspace
 * lends the column's categories, and the page shows them as one row of pills
 * between the field and the tools, the list named after the count. Nothing
 * is lent on the PC: nothing changes there. Registered by the toolbar's pill
 * cases (`category-catalog-pills.cases.ts`), inside the showcase block.
 */
export function registerCatalogCategoryPillCases({
    getFixture,
    render,
    query,
    catalog,
}: {
    getFixture(): ComponentFixture<CategoryContentViewComponent>;
    render(): Promise<void>;
    query(selector: string): HTMLElement | null;
    catalog: { selectedCategoryTitle: WritableSignal<string | null> };
}) {
    /** Three categories lent, A, B and C, `chosen` the chosen one's id. */
    function lendCategories(chosen: string | null) {
        const items = signal([
            { id: '1', label: 'A' },
            { id: '2', label: 'B' },
            { id: '3', label: 'C' },
        ]);
        const lent = {
            items,
            chosenId: signal<string | null>(chosen),
            count: computed(() => items().length),
            choose: jest.fn(),
            notice: signal<CatalogShowcaseNotice | null>(null),
        };
        // The box, lent with them: the PC's button runs the same command.
        const manage = { run: jest.fn(), enabled: signal(true) };
        const layout = TestBed.inject(CatalogShowcaseLayoutService);
        const giveBacks = [
            layout.lendCategories(lent),
            layout.lend('manageCategories', manage),
        ];
        const giveBack = () => giveBacks.forEach((back) => back());
        return { lent, manage, giveBack };
    }

    it('draws no category pill nor « · Tout » without a lender (the PC)', async () => {
        await render();
        const host = getFixture().nativeElement as HTMLElement;
        expect(
            host.querySelector('[data-test-id="catalog-category-pills"]')
        ).toBeNull();
        expect(
            host.querySelector('[data-test-id="catalog-result-scope"]')
        ).toBeNull();
        expect(
            host.querySelector('[data-test-id="catalog-result-count"]')
        ).not.toBeNull();
    });

    it('draws the lent categories as pills between the field and the tools', async () => {
        const get = jest.spyOn(TestBed.inject(TranslateService), 'get');
        const { lent, manage, giveBack } = lendCategories('2');
        const host = getFixture().nativeElement as HTMLElement;
        const pills = () => [
            ...host.querySelectorAll<HTMLButtonElement>(
                '[data-test-id="catalog-category-pill"]'
            ),
        ];
        try {
            await render();
            const row = host.querySelector(
                '[data-test-id="catalog-category-pills"]'
            );
            expect(row?.getAttribute('role')).toBe('list');
            expect(row?.parentElement?.classList).toContain('catalog-toolbar');
            expect(row?.nextElementSibling).toBe(
                query('[data-test-id="catalog-toolbar-tools"]')
            );
            // « Catégories (N) » first: the whole list, N the categories.
            const all = row?.querySelector<HTMLButtonElement>(
                '[data-test-id="catalog-category-pills-all-list"]'
            );
            expect(row?.querySelector('button')).toBe(all);
            expect(all?.textContent?.trim()).toBe(
                'WORKSPACE.SHOWCASE_TOOLBAR.CATEGORIES_SHOWN'
            );
            expect(get).toHaveBeenCalledWith(
                'WORKSPACE.SHOWCASE_TOOLBAR.CATEGORIES_SHOWN',
                { count: 3 }
            );
            expect(
                all
                    ?.querySelector('mat-icon')
                    ?.getAttribute('data-mat-icon-name')
            ).toBe('tune');
            // Then « Tout », then each category in the column's order.
            expect(
                [
                    ...host.querySelectorAll(
                        '[data-test-id="catalog-category-pill"]'
                    ),
                ].map((b) => b.textContent?.trim())
            ).toEqual(['WORKSPACE.CONTEXT.ALL', 'A', 'B', 'C']);
            expect(pills().map((b) => b.dataset['categoryId'])).toEqual([
                '',
                '1',
                '2',
                '3',
            ]);
            expect(pills().map((b) => b.getAttribute('aria-pressed'))).toEqual([
                'false',
                'false',
                'true',
                'false',
            ]);
            expect(pills()[2].classList).toContain('is-chosen');
            expect(pills()[1].classList).not.toContain('is-chosen');
            // Each pill an item of the list.
            expect(
                pills().every(
                    (b) => b.parentElement?.getAttribute('role') === 'listitem'
                )
            ).toBe(true);

            pills()[3].click();
            expect(lent.choose).toHaveBeenCalledWith('3');
            pills()[0].click();
            expect(lent.choose).toHaveBeenLastCalledWith(null);
            // « Catégories (N) » is the box at once, never a page before it
            // (DEFAUT-TELEPHONE-CATEGORIES-PAGE-EN-TROP-F1; Hugo, 29 Dec 2026
            // at 16:17); off while the box would not open.
            expect(all?.getAttribute('aria-haspopup')).toBe('dialog');
            expect(all?.disabled).toBe(false);
            all?.click();
            expect(manage.run).toHaveBeenCalledTimes(1);
            manage.enabled.set(false);
            await render();
            expect(all?.disabled).toBe(true);

            // « Tout » is the chosen one while no category is.
            lent.chosenId.set(null);
            await render();
            expect(pills().map((b) => b.getAttribute('aria-pressed'))).toEqual([
                'true',
                'false',
                'false',
                'false',
            ]);
            expect(pills()[0].classList).toContain('is-chosen');
        } finally {
            giveBack();
            get.mockRestore();
            await render();
        }
        expect(
            host.querySelector('[data-test-id="catalog-category-pills"]')
        ).toBeNull();
    });

    it('draws the word lent with them between the pills and the tools (4.64)', async () => {
        const { lent, giveBack } = lendCategories(null);
        const word = () => query('app-lent-notice-stub');
        try {
            await render();
            expect(word()).toBeNull();
            lent.notice.set({
                component: LentNoticeStubComponent,
                inputs: { section: 'vod' },
            });
            await render();
            expect(word()?.textContent).toBe('vod');
            expect(word()?.previousElementSibling).toBe(
                query('[data-test-id="catalog-category-pills"]')
            );
            expect(word()?.nextElementSibling).toBe(
                query('[data-test-id="catalog-toolbar-tools"]')
            );
        } finally {
            giveBack();
            await render();
        }
        expect(word()).toBeNull();
    });

    it('names the list after the count while the pills show', async () => {
        const title = catalog.selectedCategoryTitle();
        const { giveBack } = lendCategories('2');
        const host = getFixture().nativeElement as HTMLElement;
        const scope = () =>
            host.querySelector('[data-test-id="catalog-result-scope"]');
        try {
            catalog.selectedCategoryTitle.set('B');
            await render();
            expect(scope()?.parentElement?.getAttribute('data-test-id')).toBe(
                'catalog-result-count'
            );
            expect(scope()?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
                '· B'
            );
            // After the count: « 11 210 résultats · B ».
            expect(
                scope()?.parentElement?.textContent?.replace(/\s+/g, ' ').trim()
            ).toMatch(/^WORKSPACE\.SHOWCASE_TOOLBAR\.RESULTS · B$/);

            catalog.selectedCategoryTitle.set(null);
            await render();
            expect(scope()?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
                '· WORKSPACE.CONTEXT.ALL'
            );
        } finally {
            giveBack();
            catalog.selectedCategoryTitle.set(title);
            await render();
        }
        expect(scope()).toBeNull();
    });
}
