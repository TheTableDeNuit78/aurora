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

/**
 * T-CATEGORIES (Hugo, 7 Dec 2026 at 19:53, #2170: « fait les autres ecrans
 * de telephone »; 21:10, #2184: « termine aussi toute la maquette du
 * téléphone »): on a phone held upright, Films' column is their category
 * page, as `categories-tel.png` — ‹, « Catégories de films », « 25
 * catégories · 11 210 films », each row's count. The PC keeps its column.
 */
describe('WorkspaceContextPanelComponent: the phone category page', () => {
    const KEY = 'WORKSPACE.SHELL.AURORA_LOADING';
    const ready = signal('ready');
    const loading = signal(false);
    const counts = signal(
        new Map<number, number>([
            [3, 1000],
            [1, 200],
            [12, 34],
        ])
    );
    // An Xtream account's categories: no « * » (Stalker's every-item genre).
    const categories = signal([
        { id: 3, category_id: 3, name: 'Sports' },
        { id: 1, category_id: 1, name: 'News' },
        { id: 12, category_id: 12, name: 'Kids' },
    ]);
    const drawer = { close: jest.fn(), isOpen: signal(true) };
    let kept: PropertyDescriptor | undefined;

    function phoneHeld(upright: boolean): void {
        Object.defineProperty(globalThis, 'matchMedia', {
            configurable: true,
            value: (query: string) => ({
                matches: upright && query === TOUCH_PHONE_MEDIA,
                addEventListener: jest.fn(),
                removeEventListener: jest.fn(),
            }),
        });
    }

    function create(
        section = 'vod'
    ): ComponentFixture<WorkspaceContextPanelComponent> {
        const fixture = TestBed.createComponent(WorkspaceContextPanelComponent);
        fixture.componentRef.setInput('context', {
            provider: 'xtreams',
            playlistId: 'playlist-1',
        });
        fixture.componentRef.setInput('section', section);
        fixture.componentRef.setInput('showcase', true);
        fixture.detectChanges();
        return fixture;
    }

    const find = (
        fixture: ComponentFixture<WorkspaceContextPanelComponent>,
        selector: string
    ) => (fixture.nativeElement as HTMLElement).querySelector(selector);
    const back = '[data-test-id="context-category-page-back"]';
    const count = '[data-test-id="context-category-page-count"]';

    beforeEach(async () => {
        kept = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
        localStorage.removeItem(WORKSPACE_CATEGORY_SORT_STORAGE_KEY);
        ready.set('ready');
        drawer.close.mockClear();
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
                        // The key, then its number: what each word says.
                        instant: (key: string, params?: { n?: string }) =>
                            params?.n === undefined
                                ? key
                                : `${key}:${params.n}`,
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
                        getCategoryItemCounts: counts,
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
                        isLoadingCategories: loading,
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
                    useValue: drawer,
                },
            ],
        }).compileComponents();
    });

    afterEach(() => {
        localStorage.removeItem(WORKSPACE_CATEGORY_SORT_STORAGE_KEY);
        if (kept) {
            Object.defineProperty(globalThis, 'matchMedia', kept);
        } else {
            delete (globalThis as { matchMedia?: unknown }).matchMedia;
        }
    });

    it('heads the page with ‹, which goes back, and its title', () => {
        phoneHeld(true);
        const fixture = create();
        const button = find(fixture, back) as HTMLButtonElement | null;
        expect(button).not.toBeNull();
        expect(button?.getAttribute('aria-label')).toBe('BACK');
        button?.click();
        expect(drawer.close).toHaveBeenCalledTimes(1);

        const title = find(fixture, 'h2');
        expect(title?.textContent?.trim()).toBe(
            'WORKSPACE.CONTEXT.MOVIE_CATEGORIES'
        );
        expect(title?.classList.contains('visually-hidden')).toBe(false);
    });

    it('counts the categories and their films, in the number format of the language', () => {
        phoneHeld(true);
        const fixture = create();
        expect(find(fixture, count)?.textContent?.trim()).toBe(
            `${KEY}.CATEGORIES_MANY:3 · ${KEY}.COUNT_MOVIES_MANY:1,234`
        );
    });

    it('counts series on Séries, and says one category in the singular', () => {
        phoneHeld(true);
        categories.update((list) => list.slice(0, 1));
        try {
            const fixture = create('series');
            expect(find(fixture, count)?.textContent?.trim()).toBe(
                `${KEY}.CATEGORIES_ONE:1 · ${KEY}.COUNT_SERIES_MANY:1,000`
            );
        } finally {
            categories.set([
                { id: 3, category_id: 3, name: 'Sports' },
                { id: 1, category_id: 1, name: 'News' },
                { id: 12, category_id: 12, name: 'Kids' },
            ]);
        }
    });

    it('counts channels on Direct, the only one to open this page now', () => {
        phoneHeld(true);
        const fixture = create('live');
        expect(find(fixture, count)?.textContent?.trim()).toBe(
            `${KEY}.CATEGORIES_MANY:3 · ${KEY}.COUNT_CHANNELS_MANY:1,234`
        );
    });

    it('keeps the line of the count, empty, while the categories load', () => {
        phoneHeld(true);
        const all = categories();
        categories.set([]);
        loading.set(true);
        try {
            const fixture = create();
            expect(find(fixture, count)?.textContent?.trim()).toBe('');
            categories.set(all);
            loading.set(false);
            fixture.detectChanges();
            expect(find(fixture, count)?.textContent?.trim()).toBe(
                `${KEY}.CATEGORIES_MANY:3 · ${KEY}.COUNT_MOVIES_MANY:1,234`
            );
        } finally {
            categories.set(all);
            loading.set(false);
        }
    });

    it('leaves the films out while they are counted', () => {
        phoneHeld(true);
        ready.set('loading');
        const fixture = create();
        expect(find(fixture, count)?.textContent?.trim()).toBe(
            `${KEY}.CATEGORIES_MANY:3`
        );
    });

    it("shows each row's count on the phone, as the mock-up", () => {
        phoneHeld(true);
        const fixture = create();
        const shown = [
            ...(fixture.nativeElement as HTMLElement).querySelectorAll(
                '.category-item .item-count'
            ),
        ];
        expect(shown.map((each) => each.textContent?.trim())).toEqual([
            '1000',
            '200',
            '34',
        ]);
        expect(
            shown.filter((each) => each.classList.contains('visually-hidden'))
        ).toEqual([]);
    });

    it('keeps the PC column: no ‹, no count, the title and counts for screen readers', () => {
        phoneHeld(false);
        const fixture = create();
        expect(find(fixture, back)).toBeNull();
        expect(find(fixture, count)).toBeNull();
        expect(find(fixture, 'h2')?.classList.contains('visually-hidden')).toBe(
            true
        );
        const hidden = [
            ...(fixture.nativeElement as HTMLElement).querySelectorAll(
                '.category-item .item-count'
            ),
        ];
        expect(hidden).toHaveLength(3);
        expect(
            hidden.every((each) => each.classList.contains('visually-hidden'))
        ).toBe(true);
    });
});
