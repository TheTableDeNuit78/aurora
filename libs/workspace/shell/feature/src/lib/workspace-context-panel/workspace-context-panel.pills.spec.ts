import { computed, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { of, Subject } from 'rxjs';
import { WORKSPACE_CATEGORY_SORT_STORAGE_KEY } from '@iptvnator/portal/shared/util';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    TOUCH_PHONE_MEDIA,
    WorkspaceShellContextDrawerService,
} from '@iptvnator/workspace/shell/util';

import { WorkspaceContextPanelComponent } from './workspace-context-panel.component';
import { WorkspaceShellSearchSyncService } from '../workspace-shell/services/workspace-shell-search-sync.service';

interface Category {
    readonly id: number;
    readonly category_id: number | string;
    readonly name: string;
    readonly labelKey?: string;
}

/**
 * T-CATEGORIES-PASTILLES (Hugo, 7 Dec 2026 at 21:10, #2184: « termine aussi
 * toute la maquette du téléphone »): on a phone held upright, the Films page
 * shows this column's categories as a row of pills. The same categories, in
 * the same order, without « Tout » (the row has its own) and without the
 * column's search, which filters the column alone.
 */
describe('WorkspaceContextPanelComponent: the categories as pills', () => {
    let fixture: ComponentFixture<WorkspaceContextPanelComponent>;
    const categories = signal<Category[]>([]);
    const ready = signal('ready');

    const panel = () => fixture.componentInstance;
    const pillIds = () =>
        panel()
            .xtreamCategoryPills()
            .map((pill) => pill.id);
    /** What the column shows, its « Tout » left out, as pill ids. */
    const columnIds = () =>
        (panel().filteredXtreamCategories() as readonly Category[])
            .filter((category) => String(category.category_id) !== '*')
            .map((category) => String(category.category_id));

    beforeEach(async () => {
        localStorage.removeItem(WORKSPACE_CATEGORY_SORT_STORAGE_KEY);
        categories.set([
            { id: 0, category_id: '*', name: 'All' },
            { id: 3, category_id: 3, name: 'Sports' },
            { id: 1, category_id: 1, name: 'News' },
            { id: 12, category_id: '12', name: 'Kids' },
        ]);
        ready.set('ready');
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
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        onLangChange: new Subject(),
                        onTranslationChange: new Subject(),
                        onDefaultLangChange: new Subject(),
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
                {
                    provide: XtreamStore,
                    useValue: {
                        getCategoriesBySelectedType: categories,
                        liveStreams: signal([]),
                        getCategoryItemCounts: signal(new Map()),
                        selectedCategoryId: signal(null),
                        selectedTypeContentState: ready,
                        selectedTypeContentReady: computed(
                            () => ready() === 'ready'
                        ),
                        selectedTypeCountsReady: computed(
                            () => ready() === 'ready'
                        ),
                        isImporting: signal(false),
                        currentImportPhase: signal<string | null>(null),
                        isLoadingCategories: signal(false),
                        isContentBlocked: signal(false),
                        setSelectedItem: jest.fn(),
                        setSelectedCategory: jest.fn(),
                        reloadCategories: jest.fn(),
                    },
                },
                { provide: StalkerStore, useValue: {} },
                { provide: Router, useValue: { navigate: jest.fn() } },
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
        fixture.componentRef.setInput('showcase', true);
        fixture.detectChanges();
    });

    afterEach(() => {
        localStorage.removeItem(WORKSPACE_CATEGORY_SORT_STORAGE_KEY);
    });

    it("gives the column's categories in its order, without « Tout »", () => {
        panel().setCategorySortMode('server');
        expect(pillIds()).toEqual(['3', '1', '12']);
        expect(pillIds()).toEqual(columnIds());

        panel().setCategorySortMode('name-asc');
        expect(pillIds()).toEqual(['12', '1', '3']);
        expect(pillIds()).toEqual(columnIds());

        panel().setCategorySortMode('name-desc');
        expect(pillIds()).toEqual(['3', '1', '12']);
        expect(pillIds()).toEqual(columnIds());
    });

    it("ignores the column's search: a term filters the column alone", () => {
        panel().setCategorySortMode('server');
        panel().categorySearchTerm.set('spo');
        expect(columnIds()).toEqual(['3']);
        expect(pillIds()).toEqual(['3', '1', '12']);
    });

    it('gives each id as text and the name the column shows', () => {
        panel().setCategorySortMode('server');
        categories.update((list) => [
            ...list,
            {
                id: 40,
                category_id: 40,
                name: 'raw name',
                labelKey: 'WORKSPACE.CONTEXT.RECENTLY_ADDED',
            },
        ]);
        expect(panel().xtreamCategoryPills()).toEqual([
            { id: '3', label: 'Sports' },
            { id: '1', label: 'News' },
            { id: '12', label: 'Kids' },
            // The translated name, as the column's row reads it.
            { id: '40', label: 'WORKSPACE.CONTEXT.RECENTLY_ADDED' },
        ]);
    });

    it('gives none while the categories load, and follows them once loaded', () => {
        categories.set([]);
        expect(panel().xtreamCategoryPills()).toEqual([]);
        categories.set([
            { id: 0, category_id: '*', name: 'All' },
            { id: 5, category_id: 5, name: 'Drama' },
        ]);
        expect(pillIds()).toEqual(['5']);
    });

    it('keeps « Gérer les catégories » in the showcase on a phone held upright only', () => {
        const manage = (
            each: ComponentFixture<WorkspaceContextPanelComponent>
        ) =>
            (each.nativeElement as HTMLElement).querySelector(
                '[data-test-id="context-manage-categories"]'
            );
        // The PC, or the phone turned: Films' toolbar holds it.
        expect(manage(fixture)).toBeNull();

        // A phone held upright hides the toolbar's: the column, opened by
        // the pills' « Catégories (N) », keeps it.
        const kept = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
        Object.defineProperty(globalThis, 'matchMedia', {
            configurable: true,
            value: (query: string) => ({
                matches: query === TOUCH_PHONE_MEDIA,
                addEventListener: jest.fn(),
                removeEventListener: jest.fn(),
            }),
        });
        try {
            const onPhone = TestBed.createComponent(
                WorkspaceContextPanelComponent
            );
            onPhone.componentRef.setInput('context', {
                provider: 'xtreams',
                playlistId: 'playlist-1',
            });
            onPhone.componentRef.setInput('section', 'vod');
            onPhone.componentRef.setInput('showcase', true);
            onPhone.detectChanges();
            expect(manage(onPhone)).not.toBeNull();
        } finally {
            if (kept) {
                Object.defineProperty(globalThis, 'matchMedia', kept);
            } else {
                delete (globalThis as { matchMedia?: unknown }).matchMedia;
            }
        }
    });

    it("sends Direct's streaming platforms to the bottom, as the column", () => {
        panel().setCategorySortMode('server');
        fixture.componentRef.setInput('section', 'live');
        categories.set([
            { id: 0, category_id: '*', name: 'All' },
            { id: 7, category_id: 7, name: '|UK| NETFLIX PPV' },
            { id: 8, category_id: 8, name: 'News' },
        ]);
        fixture.detectChanges();
        expect(pillIds()).toEqual(['8', '7']);
        expect(pillIds()).toEqual(columnIds());
    });
});
