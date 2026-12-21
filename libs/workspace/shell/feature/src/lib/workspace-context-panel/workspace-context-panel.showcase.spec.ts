import { computed, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { of, Subject } from 'rxjs';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access';
import { WORKSPACE_CATEGORY_SORT_STORAGE_KEY } from '@iptvnator/portal/shared/util';
import {
    XtreamContentLoadState,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { WorkspaceShellContextDrawerService } from '@iptvnator/workspace/shell/util';

import { WorkspaceContextPanelComponent } from './workspace-context-panel.component';
import { WorkspaceShellSearchSyncService } from '../workspace-shell/services/workspace-shell-search-sync.service';

const translations: Record<string, string> = {
    'WORKSPACE.CONTEXT.ALL': 'All',
    'WORKSPACE.CONTEXT.MANAGE_CATEGORIES': 'Manage categories',
    'WORKSPACE.CONTEXT.MOVIE_CATEGORIES': 'Movie Categories',
    'WORKSPACE.CONTEXT.SEARCH': 'Search',
    'WORKSPACE.CONTEXT.SHOWCASE_FILTER': 'Categories…',
    'WORKSPACE.CATEGORY_SORT_ARIA': 'Sort categories',
};

/**
 * The column of the Films showcase (T7a F3), the old Aurora's `aside.catList`
 * (notes/ecrans-ancien/films.md § 2.4, § 5.3): its filter field always open,
 * "All" first, the categories without their counts. Outside the showcase the
 * panel stays IPTVnator's.
 */
describe('WorkspaceContextPanelComponent in the Films showcase', () => {
    let fixture: ComponentFixture<WorkspaceContextPanelComponent>;
    let host: HTMLElement;
    const categories = signal([
        { id: 1, category_id: 1, name: 'News' },
        { id: 2, category_id: 2, name: 'Sports' },
        { id: 3, category_id: 3, name: 'Kids' },
    ]);
    const selectedCategoryId = signal<number | null>(null);
    const contentState = signal<XtreamContentLoadState>('ready');
    const xtreamStore = {
        getCategoriesBySelectedType: categories,
        getCategoryItemCounts: signal(
            new Map<number, number>([
                [1, 12],
                [2, 7],
                [3, 4],
            ])
        ),
        selectedCategoryId,
        selectedTypeContentState: contentState,
        selectedTypeContentReady: computed(() => contentState() === 'ready'),
        selectedTypeCountsReady: computed(() => contentState() === 'ready'),
        isImporting: signal(false),
        currentImportPhase: signal<string | null>(null),
        isLoadingCategories: signal(false),
        isContentBlocked: signal(false),
        setSelectedItem: jest.fn(),
        setSelectedCategory: jest.fn(),
        reloadCategories: jest.fn(),
    };
    const router = {
        routerState: {
            snapshot: {
                root: {
                    routeConfig: null,
                    url: [],
                    paramMap: { has: () => false },
                    children: [],
                },
            },
        },
        navigate: jest.fn(),
    };

    function query<T extends Element>(selector: string): T | null {
        return host.querySelector<T>(selector);
    }

    function labels(): string[] {
        return Array.from(
            host.querySelectorAll('.category-item .nav-item-label')
        ).map((element) => element.textContent?.trim() ?? '');
    }

    function render(showcase: boolean): void {
        fixture.componentRef.setInput('showcase', showcase);
        fixture.detectChanges();
    }

    beforeEach(async () => {
        localStorage.removeItem(WORKSPACE_CATEGORY_SORT_STORAGE_KEY);
        selectedCategoryId.set(null);
        contentState.set('ready');
        xtreamStore.setSelectedItem.mockClear();
        xtreamStore.setSelectedCategory.mockClear();
        router.navigate.mockClear();

        await TestBed.configureTestingModule({
            imports: [WorkspaceContextPanelComponent, NoopAnimationsModule],
            providers: [
                {
                    provide: WorkspaceShellSearchSyncService,
                    useValue: { searchQuery: signal('') },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => translations[key] ?? key,
                        get: (key: string) => of(translations[key] ?? key),
                        stream: (key: string) => of(translations[key] ?? key),
                        onLangChange: new Subject(),
                        onTranslationChange: new Subject(),
                        onDefaultLangChange: new Subject(),
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
                { provide: XtreamStore, useValue: xtreamStore },
                { provide: StalkerStore, useValue: {} },
                { provide: Router, useValue: router },
                { provide: MatDialog, useValue: { open: jest.fn() } },
                {
                    provide: WorkspaceShellContextDrawerService,
                    useValue: { close: jest.fn(), isOpen: signal(false) },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(WorkspaceContextPanelComponent);
        fixture.componentRef.setInput('context', {
            provider: 'xtreams',
            playlistId: 'playlist-1',
        });
        fixture.componentRef.setInput('section', 'vod');
        host = fixture.nativeElement as HTMLElement;
    });

    it('stays IPTVnator’s panel outside the showcase', () => {
        render(false);

        const heading = query<HTMLElement>('.context-header h2');
        expect(heading?.textContent?.trim()).toBe('Movie Categories');
        expect(heading?.classList).not.toContain('visually-hidden');
        expect(query('button[aria-label="Search"]')).not.toBeNull();
        expect(query('.context-divider')).not.toBeNull();
        expect(query('[data-test-id="context-showcase-filter"]')).toBeNull();
        expect(query('[data-test-id="context-show-all"]')).toBeNull();
        expect(host.querySelectorAll('.item-count')).toHaveLength(3);
        expect(
            host.querySelectorAll('.item-count.visually-hidden')
        ).toHaveLength(0);
        expect(host.querySelectorAll('.category-item.nav-item')).toHaveLength(
            3
        );
        expect(
            query('app-workspace-context-category-view')?.classList
        ).not.toContain('is-showcase');
    });

    it('opens on its filter field, without taking focus, the sort icon after it', () => {
        render(true);

        // The title stays for screen readers, hidden like the old column's.
        const heading = query<HTMLElement>('.context-header h2');
        expect(heading?.textContent?.trim()).toBe('Movie Categories');
        expect(heading?.classList).toContain('visually-hidden');
        // No magnifier to open the field: it is always there.
        expect(query('button[aria-label="Search"]')).toBeNull();
        expect(query('.context-divider')).toBeNull();

        const field = query<HTMLInputElement>(
            '[data-test-id="context-showcase-filter"]'
        );
        expect(field?.placeholder).toBe('Categories…');
        expect(field?.getAttribute('aria-label')).toBe('Categories…');
        expect(document.activeElement).not.toBe(field);

        // Tab order follows the eye: the field, then its sort icon.
        const sort = query('button[aria-label="Sort categories"]');
        expect(sort).not.toBeNull();
        expect(
            field &&
                sort &&
                field.compareDocumentPosition(sort) &
                    Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
        // "Manage" is Films' toolbar's "Categories" (T7a F4): the old
        // column's field had no icon for it.
        expect(query('[data-test-id="context-manage-categories"]')).toBeNull();
    });

    it('filters the categories as the user types', () => {
        render(true);
        const field = query<HTMLInputElement>(
            '[data-test-id="context-showcase-filter"]'
        );
        if (!field) throw new Error('no filter field');

        field.value = 'sp';
        field.dispatchEvent(new Event('input'));
        fixture.detectChanges();

        expect(labels()).toEqual(['Sports']);
    });

    it('lists the categories without their counts, "All" first and chosen', () => {
        render(true);

        expect(labels()).toEqual(['News', 'Sports', 'Kids']);
        // Out of sight, as in the old column; still read by screen readers.
        const counts = Array.from(host.querySelectorAll('.item-count'));
        expect(counts.map((count) => count.textContent?.trim())).toEqual([
            '12',
            '7',
            '4',
        ]);
        for (const count of counts) {
            expect(count.classList).toContain('visually-hidden');
        }
        // The old plain buttons, not IPTVnator's raised rows.
        expect(host.querySelectorAll('.category-item.nav-item')).toHaveLength(
            0
        );
        expect(
            query('app-workspace-context-category-view')?.classList
        ).toContain('is-showcase');

        const all = query<HTMLButtonElement>(
            '[data-test-id="context-show-all"]'
        );
        expect(all?.textContent?.trim()).toBe('All');
        expect(all?.getAttribute('aria-current')).toBe('true');
        expect(all?.classList).toContain('is-chosen');
        // Before the list, outside it: it stays put while the list scrolls.
        const list = query('app-workspace-context-category-view');
        expect(
            all &&
                list &&
                all.compareDocumentPosition(list) &
                    Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
        expect(list?.contains(all ?? null)).toBe(false);
    });

    it('"All" leaves the chosen category for the whole catalogue', () => {
        selectedCategoryId.set(2);
        render(true);

        const all = query<HTMLButtonElement>(
            '[data-test-id="context-show-all"]'
        );
        expect(all?.getAttribute('aria-current')).toBeNull();
        expect(all?.classList).not.toContain('is-chosen');

        all?.click();

        // The same way as clicking the chosen category again.
        expect(xtreamStore.setSelectedCategory).toHaveBeenCalledWith(null);
        expect(xtreamStore.setSelectedItem).toHaveBeenCalledWith(null);
        expect(router.navigate).toHaveBeenCalledWith(
            ['/workspace', 'xtreams', 'playlist-1', 'vod'],
            expect.objectContaining({ queryParamsHandling: 'merge' })
        );
    });

    it('"All" does nothing when no category is chosen', () => {
        render(true);

        query<HTMLButtonElement>('[data-test-id="context-show-all"]')?.click();

        expect(xtreamStore.setSelectedCategory).not.toHaveBeenCalled();
        expect(router.navigate).not.toHaveBeenCalled();
    });

    it('"All" waits, like the categories, while the movies load', () => {
        selectedCategoryId.set(2);
        contentState.set('loading');
        render(true);

        const all = query<HTMLButtonElement>(
            '[data-test-id="context-show-all"]'
        );
        expect(all?.disabled).toBe(true);
        all?.click();
        expect(router.navigate).not.toHaveBeenCalled();
    });
});
