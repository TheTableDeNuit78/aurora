import { signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { SettingsStore } from '@iptvnator/services';
import type { CoverSize, Settings } from '@iptvnator/shared/interfaces';
import { CategoryContentViewComponent } from '../category-content-view.component';
import { registerCatalogCategoryPillCases } from './category-catalog-category-pills.cases';

/** The cover-size setting the toolbar's size pill reads and writes. */
export function createFakeCoverSizeSettings() {
    const coverSize = signal<CoverSize | undefined>(undefined);
    const updateSettings = jest.fn(async (patch: Partial<Settings>) => {
        coverSize.set(patch.coverSize);
    });
    return {
        coverSize,
        updateSettings,
        reset(): void {
            coverSize.set(undefined);
            updateSettings.mockClear();
        },
    };
}

/**
 * The old toolbar's two pills (C61 2 B, Hugo, 18 Nov 2026 at 12:55;
 * `notes/ecrans-ancien/films.md` § 2.2 points 5 and 6): grid / list, kept for
 * Films and Series apart, then the four cover sizes, hidden in the list view.
 * Registered inside the showcase block, its loader set.
 */
export function registerCatalogPillCases({
    getFixture,
    render,
    query,
    catalog,
}: {
    getFixture(): ComponentFixture<CategoryContentViewComponent>;
    render(): Promise<void>;
    query(selector: string): HTMLElement | null;
    catalog: {
        contentType: WritableSignal<string>;
        selectedCategoryTitle: WritableSignal<string | null>;
    };
}) {
    it('turns the cards into rows from the toolbar pill, kept per screen', async () => {
        localStorage.clear();
        const listRows = () =>
            (
                getFixture().debugElement.query(By.css('app-grid-list'))
                    .componentInstance as { listRows(): boolean }
            ).listRows();
        const pill = (view: 'grid' | 'list') =>
            query(`[data-test-id="catalog-view-${view}"]`) as HTMLButtonElement;
        try {
            await render();
            expect(listRows()).toBe(false);
            expect(pill('grid').getAttribute('aria-pressed')).toBe('true');

            pill('list').click();
            await render();
            expect(listRows()).toBe(true);
            expect(pill('list').classList).toContain('is-on');
            expect(pill('grid').getAttribute('aria-pressed')).toBe('false');

            // Series keeps its own; Films finds its rows again.
            catalog.contentType.set('series');
            await render();
            expect(listRows()).toBe(false);
            catalog.contentType.set('vod');
            await render();
            expect(listRows()).toBe(true);

            pill('grid').click();
            await render();
            expect(listRows()).toBe(false);
        } finally {
            catalog.contentType.set('vod');
            localStorage.clear();
        }
    });

    // T-CATALOGUE-B (Hugo, 7 Dec 2026 at 21:10, #2184: « termine aussi toute
    // la maquette du téléphone »): the tools in one box, so a phone can slide
    // them sideways; the field before it and the count after it stay out.
    it('holds the tools in one box, between the field and the count', async () => {
        await render();
        const tools = query('[data-test-id="catalog-toolbar-tools"]');
        expect(tools).not.toBeNull();
        const header = tools?.parentElement;
        expect(header?.classList).toContain('catalog-toolbar');
        // Every button and list of the toolbar is in the box; the field is
        // not (it heads the header, `category-content-view.component.spec`).
        const controls = [
            ...(header?.querySelectorAll('button, select') ?? []),
        ];
        expect(controls.length).toBeGreaterThanOrEqual(3);
        expect(controls.every((control) => tools?.contains(control))).toBe(
            true
        );
        expect(
            tools?.querySelector('[data-test-id="catalog-refresh"]')
        ).not.toBeNull();
        expect(
            tools?.querySelector('[data-test-id="catalog-view-toggle"]')
        ).not.toBeNull();
        expect(tools?.querySelector('.category-meta')).toBeNull();
        expect(tools?.nextElementSibling?.matches('.category-meta')).toBe(true);
    });

    it('sets the cover size from the toolbar, its pill hidden in the list view', async () => {
        localStorage.clear();
        const settings = TestBed.inject(SettingsStore) as unknown as ReturnType<
            typeof createFakeCoverSizeSettings
        >;
        const size = (value: CoverSize) =>
            query(
                `[data-test-id="catalog-size-${value}"]`
            ) as HTMLButtonElement;
        try {
            await render();
            const group = query(
                '[data-test-id="catalog-size-toggle"]'
            ) as HTMLElement;
            expect(group.getAttribute('aria-label')).toBe(
                'WORKSPACE.SHOWCASE_TOOLBAR.SIZES'
            );
            // Right after the grid / list pill, smallest first.
            expect(
                query('[data-test-id="catalog-view-toggle"]')
                    ?.nextElementSibling
            ).toBe(group);
            expect(
                [...group.querySelectorAll('button')].map((button) => [
                    button.dataset['testId'],
                    button.getAttribute('aria-label'),
                    button.querySelector<HTMLElement>('.catalog-toolbar__cover')
                        ?.style.height,
                ])
            ).toEqual([
                [
                    'catalog-size-xsmall',
                    'WORKSPACE.SHOWCASE_TOOLBAR.SIZE_XSMALL',
                    '8px',
                ],
                [
                    'catalog-size-small',
                    'WORKSPACE.SHOWCASE_TOOLBAR.SIZE_SMALL',
                    '11px',
                ],
                [
                    'catalog-size-medium',
                    'WORKSPACE.SHOWCASE_TOOLBAR.SIZE_MEDIUM',
                    '13px',
                ],
                [
                    'catalog-size-large',
                    'WORKSPACE.SHOWCASE_TOOLBAR.SIZE_LARGE',
                    '16px',
                ],
            ]);
            expect(size('medium').getAttribute('aria-pressed')).toBe('true');

            size('xsmall').click();
            await render();
            expect(settings.updateSettings).toHaveBeenCalledWith({
                coverSize: 'xsmall',
            });
            expect(size('xsmall').classList).toContain('is-on');
            expect(size('medium').getAttribute('aria-pressed')).toBe('false');

            // Rows have no covers to size: the pill leaves.
            (
                query('[data-test-id="catalog-view-list"]') as HTMLButtonElement
            ).click();
            await render();
            expect(query('[data-test-id="catalog-size-toggle"]')).toBeNull();
        } finally {
            settings.reset();
            localStorage.clear();
        }
    });

    it("offers the facade's « Sans doublons » after the size pill, and none without it", async () => {
        await render();
        expect(query('[data-test-id="catalog-merge-duplicates"]')).toBeNull();

        const enabled = signal(false);
        const setEnabled = jest.fn((value: boolean) => enabled.set(value));
        const facade = catalog as unknown as { mergeDuplicates?: unknown };
        facade.mergeDuplicates = {
            supported: signal(true),
            enabled,
            setEnabled,
        };
        const own = TestBed.createComponent(CategoryContentViewComponent);
        try {
            own.detectChanges();
            await own.whenStable();
            own.detectChanges();
            const host = own.nativeElement as HTMLElement;
            const button = host.querySelector(
                '[data-test-id="catalog-merge-duplicates"]'
            ) as HTMLButtonElement;
            expect(
                host.querySelector('[data-test-id="catalog-size-toggle"]')
                    ?.nextElementSibling
            ).toBe(button);
            expect(button.textContent).toContain(
                'WORKSPACE.SHOWCASE_TOOLBAR.MERGE_DUPLICATES'
            );
            expect(
                button
                    .querySelector('mat-icon')
                    ?.getAttribute('data-mat-icon-name')
            ).toBe('folder_sync'); // the old `sync`: lucide FolderSync
            expect(button.getAttribute('aria-pressed')).toBe('false');

            button.click();
            own.detectChanges();
            expect(setEnabled).toHaveBeenCalledWith(true);
            expect(button.classList).toContain('is-on');
            expect(button.getAttribute('aria-pressed')).toBe('true');
        } finally {
            own.destroy();
            delete facade.mergeDuplicates;
        }
    });

    // C72 A (Hugo, 18 Nov 2026 at 20:05; films.md § 2.2): the old
    // « Masquer ceux qui ne répondent pas (N) », there once a film is muted.
    it("offers the facade's muted films switch before « Sans doublons », and fades them in the grid", async () => {
        const supported = signal(true);
        const count = signal(0);
        const ids = signal<ReadonlySet<string>>(new Set());
        const enabled = signal(false);
        const setEnabled = jest.fn((value: boolean) => enabled.set(value));
        const facade = catalog as unknown as {
            mutedTitles?: unknown;
            mergeDuplicates?: unknown;
        };
        facade.mutedTitles = { supported, count, ids, enabled, setEnabled };
        facade.mergeDuplicates = {
            supported: signal(true),
            enabled: signal(false),
            setEnabled: jest.fn(),
        };
        const own = TestBed.createComponent(CategoryContentViewComponent);
        const host = own.nativeElement as HTMLElement;
        const button = () =>
            host.querySelector<HTMLButtonElement>(
                '[data-test-id="catalog-hide-muted"]'
            );
        const gridMuted = () =>
            (
                own.debugElement.query(By.css('app-grid-list'))
                    .componentInstance as {
                    mutedIds(): ReadonlySet<string> | null;
                }
            ).mutedIds();
        try {
            own.detectChanges();
            await own.whenStable();
            own.detectChanges();
            // No film page has answered without a byte yet.
            expect(button()).toBeNull();

            count.set(2);
            ids.set(new Set(['11', '12']));
            own.detectChanges();
            expect(button()?.nextElementSibling).toBe(
                host.querySelector('[data-test-id="catalog-merge-duplicates"]')
            );
            expect(button()?.textContent).toContain(
                'WORKSPACE.SHOWCASE_TOOLBAR.HIDE_MUTED'
            );
            expect(
                button()
                    ?.querySelector('mat-icon')
                    ?.getAttribute('data-mat-icon-name')
            ).toBe('warning');
            expect(button()?.getAttribute('aria-pressed')).toBe('false');
            expect([...(gridMuted() ?? [])]).toEqual(['11', '12']);

            button()?.click();
            own.detectChanges();
            expect(setEnabled).toHaveBeenCalledWith(true);
            expect(button()?.classList).toContain('is-on');
            expect(button()?.getAttribute('aria-pressed')).toBe('true');

            // Series: neither the switch nor a faded card.
            supported.set(false);
            own.detectChanges();
            expect(button()).toBeNull();
            expect(gridMuted()).toBeNull();
        } finally {
            own.destroy();
            delete facade.mutedTitles;
            delete facade.mergeDuplicates;
        }
    });

    // T-CATEGORIES-PASTILLES: on a phone held upright, the column's
    // categories as one row of pills above these tools (a file of their own:
    // this one stays under its 400 lines).
    registerCatalogCategoryPillCases({ getFixture, render, query, catalog });
}
