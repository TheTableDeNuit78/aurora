import { ComponentFixture, TestBed } from '@angular/core/testing';
import { convertToParamMap, ParamMap } from '@angular/router';
import { ReplaySubject } from 'rxjs';
import { CatalogShowcaseLayoutService } from '@iptvnator/portal/shared/util';
import { CategoryContentViewComponent } from '../category-content-view.component';

/**
 * C276 a (Hugo, 1 Dec 2026 at 17:49, « 276 A »): no showcase above the title
 * during a search — its top is watched, so the bar rests until the title goes
 * under it; never while the showcase heads the page, whose own report rules
 * the bar there. And the lead's foot, where the shell starts the categories
 * (3R-FILMS-CATEGORIES-SUR-VITRINE-AU-DEMARRAGE-F4). Registered inside the
 * showcase's block, its loader set.
 */
export function registerShowcaseTopCases({
    getFixture,
    render,
    query,
    queryParamMap$,
}: {
    getFixture(): ComponentFixture<CategoryContentViewComponent>;
    render(): Promise<void>;
    query(selector: string): HTMLElement | null;
    queryParamMap$: ReplaySubject<ParamMap> | ReplaySubject<unknown>;
}) {
    it('watches the top of the title while no showcase heads the page (C276 a)', async () => {
        const layout = TestBed.inject(CatalogShowcaseLayoutService);
        const watchTop = jest
            .spyOn(layout, 'watchTop')
            .mockImplementation((owner) => {
                layout.setTopClear(owner, true);
                return () => layout.setTopClear(owner, false);
            });
        await render();
        expect(query('.test-showcase')).not.toBeNull();
        expect(query('.catalog-page-title-mark')).toBeNull();
        expect(layout.topClear()).toBe(false);

        watchTop.mockClear();
        queryParamMap$.next(convertToParamMap({ q: 'fresh' }));
        await render();
        const mark = query('.catalog-page-title-mark');
        expect(mark).not.toBeNull();
        expect(mark?.getAttribute('aria-hidden')).toBe('true');
        // A pixel at the title's top, in the lead the column follows.
        expect(mark?.nextElementSibling?.matches('h1.catalog-page-title')).toBe(
            true
        );
        expect(mark?.parentElement?.dataset['testId']).toBe(
            'catalog-showcase-lead'
        );
        expect(watchTop).toHaveBeenCalledTimes(1);
        expect(watchTop.mock.calls[0][1]).toBe(mark);
        expect(layout.topClear()).toBe(true);

        // The search cleared: the showcase back, the report gone.
        queryParamMap$.next(convertToParamMap({}));
        await render();
        expect(query('.test-showcase')).not.toBeNull();
        expect(query('.catalog-page-title-mark')).toBeNull();
        expect(layout.topClear()).toBe(false);

        // Searching again, then leaving the page: cleared too.
        queryParamMap$.next(convertToParamMap({ q: 'fresh' }));
        await render();
        expect(layout.topClear()).toBe(true);
        getFixture().destroy();
        expect(layout.topClear()).toBe(false);
        watchTop.mockRestore();
    });

    // 3R-FILMS-CATEGORIES-SUR-VITRINE-AU-DEMARRAGE-F4: an app start that
    // reopens Films drew the column at the top, over the showcase fading in,
    // until the next detection; the measure now lands on the shell's element
    // in the ResizeObserver's own callback, where the same frame lays it out.
    it("places the shell's column in the frame of the lead's measure, before any detection", async () => {
        const layout = TestBed.inject(CatalogShowcaseLayoutService);
        const original = globalThis.ResizeObserver;
        const observed: { callback: () => void; target?: Element }[] = [];
        // jsdom has no ResizeObserver: one that reports when told to.
        globalThis.ResizeObserver = class {
            private readonly entry: { callback: () => void; target?: Element };
            constructor(callback: () => void) {
                this.entry = { callback };
                observed.push(this.entry);
            }
            observe(target: Element) {
                this.entry.target = target;
            }
            unobserve() {
                return undefined;
            }
            disconnect() {
                this.entry.target = undefined;
            }
        } as unknown as typeof ResizeObserver;
        const shell = document.createElement('div');
        const handBack = layout.attachShell(shell);
        try {
            await render();
            const lead = query('[data-test-id="catalog-showcase-lead"]');
            const entry = observed.find((e) => e.target === lead);
            expect(entry).toBeDefined();
            Object.defineProperty(lead, 'offsetHeight', {
                configurable: true,
                value: 450,
            });
            entry?.callback();

            expect(shell.style.getPropertyValue('--catalog-lead-height')).toBe(
                '450px'
            );
            expect(layout.leadHeight()).toBe(450);
        } finally {
            handBack();
            globalThis.ResizeObserver = original;
        }
    });
}
