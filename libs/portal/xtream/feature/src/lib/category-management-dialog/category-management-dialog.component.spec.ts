import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateModule } from '@ngx-translate/core';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import {
    contentLanguageRevision,
    DatabaseService,
    observeContentLanguageChanges,
    RuntimeCapabilitiesService,
    SettingsStore,
    XtreamPendingRestoreService,
    XCategoryFromDb,
} from '@iptvnator/services';
import { XtreamDeferredCatalogRestoreService } from '@iptvnator/services/xtream-catalog-restore';
import {
    CategoryManagementDialogComponent,
    CategoryManagementDialogData,
} from './category-management-dialog.component';

// Local database IDs deliberately differ from provider IDs.
const categories: XCategoryFromDb[] = [
    { id: 11, xtream_id: 101, name: 'FR News', hidden: false },
    { id: 12, xtream_id: 102, name: 'FR Sports', hidden: true },
    { id: 13, xtream_id: 103, name: 'DE News', hidden: false },
    { id: 14, xtream_id: 104, name: 'DE Sports', hidden: true },
].map((category) => ({
    ...category,
    playlist_id: 'mock-playlist',
    type: 'live',
}));

describe('CategoryManagementDialogComponent', () => {
    let fixture: ComponentFixture<CategoryManagementDialogComponent>;
    let component: CategoryManagementDialogComponent;
    const db = {
        updateCategoryVisibility: jest.fn(),
        getAppState: jest.fn(),
        setAppState: jest.fn(),
    };
    // Off for the base behavior; the French-only cases turn it on.
    const settings = { showFrenchContentOnly: signal(false) };
    const dataSource = {
        getAllCategories: jest.fn(),
    };
    const dialogRef = { close: jest.fn() };
    const snackBar = { open: jest.fn() };
    const data: CategoryManagementDialogData = {
        playlistId: 'mock-playlist',
        contentType: 'live',
        itemCounts: new Map(),
    };

    /** `supportsVisibility` false is the PWA: no SQLite hide/show. */
    async function createDialog(supportsVisibility: boolean): Promise<void> {
        await TestBed.configureTestingModule({
            imports: [
                CategoryManagementDialogComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                { provide: DatabaseService, useValue: db },
                { provide: XTREAM_DATA_SOURCE, useValue: dataSource },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        supportsXtreamSqliteDataSource: supportsVisibility,
                    },
                },
                { provide: MatDialogRef, useValue: dialogRef },
                { provide: MAT_DIALOG_DATA, useValue: data },
                { provide: MatSnackBar, useValue: snackBar },
                { provide: SettingsStore, useValue: settings },
            ],
        }).compileComponents();
        fixture = TestBed.createComponent(CategoryManagementDialogComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
    }

    beforeEach(async () => {
        jest.clearAllMocks();
        dataSource.getAllCategories.mockResolvedValue(categories);
        db.updateCategoryVisibility.mockResolvedValue(true);
        db.getAppState.mockResolvedValue(null);
        db.setAppState.mockResolvedValue(true);
        settings.showFrenchContentOnly.set(false);
        data.contentType = 'live';
        await createDialog(true);
    });

    // Choice C40 B (Hugo, 17 Nov 2026 at 11:12): with "Show French content
    // only" on, a foreign category can still be shown by hand, never blocked.
    describe('with "Show French content only" on', () => {
        const mixed: XCategoryFromDb[] = [
            { id: 21, xtream_id: 201, name: 'FR | Info', hidden: false },
            { id: 22, xtream_id: 202, name: 'DE | Sport', hidden: false },
            { id: 23, xtream_id: 203, name: 'IT | Cinema', hidden: false },
            { id: 24, xtream_id: 204, name: 'PL | Kino', hidden: true },
        ].map((category) => ({
            ...category,
            playlist_id: 'mock-playlist',
            type: 'live',
        }));

        beforeEach(async () => {
            TestBed.resetTestingModule();
            settings.showFrenchContentOnly.set(true);
            dataSource.getAllCategories.mockResolvedValue(mixed);
            db.getAppState.mockResolvedValue(
                JSON.stringify({
                    version: 1,
                    categories: [
                        { categoryType: 'live', xtreamId: 203 },
                        { categoryType: 'movies', xtreamId: 999 },
                    ],
                })
            );
            await createDialog(true);
        });

        it('checks a foreign category only while it is shown by hand', () => {
            expect(
                component.categories().map((c) => [c.id, c.foreign, c.selected])
            ).toEqual([
                [21, false, true],
                [22, true, false],
                [23, true, true],
                [24, true, false],
            ]);
            fixture.detectChanges();
            const marked = Array.from(
                fixture.nativeElement.querySelectorAll('.category-item'),
                (item: HTMLElement) =>
                    item.querySelector('.category-language') !== null
            );
            expect(marked).toEqual([false, true, true, true]);
        });

        it('saves the categories shown by hand first, and never hides a foreign one left unchecked', async () => {
            component.toggleCategory(component.categories()[1]); // DE: shown
            component.toggleCategory(component.categories()[2]); // IT: off
            await component.save();

            expect(db.setAppState).toHaveBeenCalledTimes(1);
            const [key, value] = db.setAppState.mock.calls[0];
            expect(key).toBe(
                'xtream-category-language-exceptions:mock-playlist'
            );
            // The other types stay; this type's list is what is checked now.
            expect(JSON.parse(value)).toEqual({
                version: 1,
                categories: [
                    { categoryType: 'movies', xtreamId: 999 },
                    { categoryType: 'live', xtreamId: 202 },
                ],
            });
            // IT was visible: left to the option, so turning it off brings
            // it back; PL was hidden by hand and stays hidden.
            expect(db.updateCategoryVisibility.mock.calls).toEqual([
                [[24], true, true],
                [[21, 22], false, true],
            ]);
            expect(db.setAppState.mock.invocationCallOrder[0]).toBeLessThan(
                db.updateCategoryVisibility.mock.invocationCallOrder[0]
            );
            expect(dialogRef.close).toHaveBeenCalledWith(true);
        });

        it('reads and writes no exception once the option is off', async () => {
            TestBed.resetTestingModule();
            settings.showFrenchContentOnly.set(false);
            db.getAppState.mockClear();
            await createDialog(true);
            expect(component.categories().map((c) => c.selected)).toEqual([
                true,
                true,
                true,
                false,
            ]);
            expect(
                fixture.nativeElement.querySelector('.category-language')
            ).toBeNull();
            const before = contentLanguageRevision();
            await component.save();
            expect(db.getAppState).not.toHaveBeenCalled();
            expect(db.setAppState).not.toHaveBeenCalled();
            expect(contentLanguageRevision()).toBe(before);
        });

        // The worker applies a category shown by hand at once; the rows the
        // stores keep, and the home page's country index, were read under
        // the old list: every screen reads them again, as when the option
        // itself changes (`xtream.store.ts`, `dashboard-rail-countries.ts`).
        it('tells every screen once the categories shown by hand change, after both writes', async () => {
            const before = contentLanguageRevision();
            const writesSeen: number[] = [];
            const stop = observeContentLanguageChanges(() =>
                writesSeen.push(db.updateCategoryVisibility.mock.calls.length)
            );
            try {
                component.toggleCategory(component.categories()[1]); // DE: shown
                await component.save();
            } finally {
                stop();
            }
            expect(contentLanguageRevision()).toBe(before + 1);
            expect(writesSeen).toEqual([2]);
        });

        it('tells nothing when the categories shown by hand stay the same', async () => {
            const before = contentLanguageRevision();
            component.toggleCategory(component.categories()[0]); // FR: hidden
            await component.save();
            expect(db.setAppState).toHaveBeenCalledTimes(1);
            expect(contentLanguageRevision()).toBe(before);
        });

        it('tells every screen even when the visibility write then fails', async () => {
            const before = contentLanguageRevision();
            db.updateCategoryVisibility.mockRejectedValueOnce(new Error('db'));
            component.toggleCategory(component.categories()[2]); // IT: off
            await component.save();
            expect(dialogRef.close).not.toHaveBeenCalled();
            expect(contentLanguageRevision()).toBe(before + 1);
        });

        it('stays open when the categories shown by hand cannot be saved', async () => {
            db.setAppState.mockResolvedValue(false);
            await component.save();
            expect(db.updateCategoryVisibility).not.toHaveBeenCalled();
            expect(snackBar.open).toHaveBeenCalled();
            expect(dialogRef.close).not.toHaveBeenCalled();
        });

        // C126 a (Hugo, 24 Nov 2026 at 19:14): « All » checks the kept
        // languages only, and says so; a foreign category keeps its state.
        it('checks only the kept languages with « All », and says so', () => {
            const all = () => bulkButtons()[0];
            expect(all().title).toBe(
                'XTREAM.CATEGORY_MANAGEMENT.SELECT_ALL_KEPT'
            );
            // FR shown, IT shown by hand: nothing kept is left to check.
            expect(all().disabled).toBe(true);
            component.deselectAll();
            expect(all().disabled).toBe(false);
            component.selectAll();
            expect(selectedIds()).toEqual([21]);
            expect(all().disabled).toBe(true);

            // IT shown by hand again, then « All »: it stays shown.
            component.toggleCategory(component.categories()[2]);
            component.toggleCategory(component.categories()[0]);
            component.selectAll();
            expect(selectedIds()).toEqual([21, 23]);

            // Only another language listed: « All » has nothing to check.
            component.searchTerm.set('Kino');
            expect(all().title).toBe(
                'XTREAM.CATEGORY_MANAGEMENT.SELECT_FILTERED_KEPT'
            );
            expect(all().disabled).toBe(true);
        });
    });

    function selectedIds() {
        return component
            .categories()
            .filter((c) => c.selected)
            .map((c) => c.id);
    }

    function bulkButtons(): HTMLButtonElement[] {
        fixture.detectChanges();
        return Array.from(
            fixture.nativeElement.querySelectorAll('.bulk-actions button')
        );
    }

    // C112 (Hugo, 24 Nov 2026 at 16:00): the list by the provider's tags, a
    // box per group, the fullest first and the untagged last.
    it('lists the categories by their tag, a box per group that checks it all', () => {
        component.categories.set(
            [
                { id: 31, name: 'FR | Info', selected: true },
                { id: 32, name: 'EN | News', selected: false },
                { id: 33, name: 'FR | Sport', selected: false },
                { id: 34, name: 'Sci-Fi', selected: true },
                { id: 35, name: 'EN | Kids', selected: false },
                { id: 36, name: 'DE | Krimi', selected: false },
            ].map((category) => ({
                ...category,
                xtream_id: category.id + 100,
                hidden: !category.selected,
                foreign: false,
                playlist_id: 'mock-playlist',
                type: 'live',
            }))
        );
        fixture.detectChanges();
        const element = fixture.nativeElement as HTMLElement;
        const groups = () =>
            Array.from(element.querySelectorAll('.category-tag-group')).map(
                (group) => [
                    group.querySelector('.category-tag-head strong')
                        ?.textContent,
                    group.querySelector('.category-tag-count')?.textContent,
                    Array.from(
                        group.querySelectorAll('.category-item .category-name')
                    ).map((name) => name.textContent?.trim()),
                ]
            );
        // « DE » alone joins the untagged.
        expect(groups()).toEqual([
            ['FR', '1/2', ['FR | Info', 'FR | Sport']],
            ['EN', '0/2', ['EN | News', 'EN | Kids']],
            [
                'XTREAM.CATEGORY_MANAGEMENT.OTHERS',
                '1/2',
                ['Sci-Fi', 'DE | Krimi'],
            ],
        ]);
        const head = (index: number) =>
            element
                .querySelectorAll('.category-tag-head')
                [index].querySelector<HTMLInputElement>('mat-checkbox input');
        expect(head(0)?.indeterminate).toBe(true);
        expect(head(1)?.checked).toBe(false);
        expect(head(1)?.indeterminate).toBe(false);

        // Partly checked: the box checks the whole group; full, it clears it.
        head(0)?.click();
        fixture.detectChanges();
        expect(selectedIds()).toEqual([31, 33, 34]);
        head(0)?.click();
        fixture.detectChanges();
        expect(selectedIds()).toEqual([34]);
    });

    it('keeps a list without any shared tag flat, with no « OTHERS » over it', () => {
        // The base categories (« FR News »…) carry no tag.
        fixture.detectChanges();
        const element = fixture.nativeElement as HTMLElement;
        expect(element.querySelectorAll('.category-item')).toHaveLength(4);
        expect(element.querySelector('.category-tag-head')).toBeNull();
    });

    it('hides the header close while a save is in flight, so the caller always gets a result', () => {
        const headerClose = () =>
            (fixture.nativeElement as HTMLElement).querySelector(
                '.app-dialog__close'
            );
        expect(headerClose()).not.toBeNull();

        component.isSaving.set(true);
        fixture.detectChanges();

        expect(headerClose()).toBeNull();
    });

    it('selects only matches and preserves both states outside the filter', () => {
        component.searchTerm.set('fr');
        component.selectAll();
        expect(selectedIds()).toEqual([11, 12, 13]);
        component.clearSearch();
        expect(selectedIds()).toEqual([11, 12, 13]);
    });

    it('deselects only matches and keeps edits when the filter changes', () => {
        component.searchTerm.set('FR');
        component.deselectAll();
        expect(selectedIds()).toEqual([13]);
        component.searchTerm.set('DE');
        component.selectAll();
        expect(selectedIds()).toEqual([13, 14]);
        component.clearSearch();
        expect(selectedIds()).toEqual([13, 14]);
    });

    it('uses the matching group for action states and the whole list for the counter', () => {
        component.searchTerm.set('FR');
        expect(bulkButtons().map((button) => button.disabled)).toEqual([
            false,
            false,
        ]);
        component.selectAll();
        expect(bulkButtons().map((button) => button.disabled)).toEqual([
            true,
            false,
        ]);
        expect(component.selectedCount()).toBe(3);
        expect(component.totalCount()).toBe(4);
        component.deselectAll();
        expect(bulkButtons().map((button) => button.disabled)).toEqual([
            false,
            true,
        ]);
        expect(component.selectedCount()).toBe(1);
        // The old « Tout » and « Rien »; their tip says what they take.
        expect(
            bulkButtons().map((button) => button.textContent?.trim())
        ).toEqual([
            'XTREAM.CATEGORY_MANAGEMENT.ALL',
            'XTREAM.CATEGORY_MANAGEMENT.NONE',
        ]);
        expect(bulkButtons().map((button) => button.title)).toEqual([
            'XTREAM.CATEGORY_MANAGEMENT.SELECT_FILTERED',
            'XTREAM.CATEGORY_MANAGEMENT.DESELECT_FILTERED',
        ]);
    });

    it('disables both actions with no matches and leaves every selection intact', () => {
        component.searchTerm.set('no matches');
        expect(bulkButtons().map((button) => button.disabled)).toEqual([
            true,
            true,
        ]);
        expect(
            fixture.nativeElement.querySelector('.empty-message').textContent
        ).toContain('NO_RESULTS');
        component.selectAll();
        component.deselectAll();
        expect(selectedIds()).toEqual([11, 13]);
    });

    it('applies bulk actions to the entire list with an empty filter', () => {
        component.selectAll();
        expect(selectedIds()).toEqual([11, 12, 13, 14]);
        expect(bulkButtons()[0].disabled).toBe(true);
        component.deselectAll();
        expect(selectedIds()).toEqual([]);
        expect(bulkButtons()[1].disabled).toBe(true);
        expect(bulkButtons()[0].title).toBe(
            'XTREAM.CATEGORY_MANAGEMENT.SELECT_ALL'
        );
    });

    it('disables both actions for an empty catalog', () => {
        component.categories.set([]);
        expect(bulkButtons().map((button) => button.disabled)).toEqual([
            true,
            true,
        ]);
    });

    it('renders the actual partial selection as individually checked categories', () => {
        component.searchTerm.set('FR');
        fixture.detectChanges();
        // The categories' own boxes, not their group's (C112).
        const checkboxes: HTMLInputElement[] = Array.from(
            fixture.nativeElement.querySelectorAll(
                '.category-item mat-checkbox input'
            )
        );
        expect(checkboxes.map((checkbox) => checkbox.checked)).toEqual([
            true,
            false,
        ]);
        checkboxes[1].click();
        fixture.detectChanges();
        expect(selectedIds()).toEqual([11, 12, 13]);
        expect(bulkButtons()[0].disabled).toBe(true);
    });

    it('saves the full selection using local IDs even while filtered', async () => {
        component.searchTerm.set('FR');
        component.deselectAll();
        await component.save();
        expect(db.updateCategoryVisibility.mock.calls).toEqual([
            [[11, 12, 14], true, true],
            [[13], false, true],
        ]);
        expect(dialogRef.close).toHaveBeenCalledWith(true);
    });

    it.each([false, true])(
        'records explicit native intent without changing dormant DOM data (failed=%s)',
        async (failed) => {
            localStorage.clear();
            try {
                const pending = new XtreamPendingRestoreService();
                const deferred = new XtreamDeferredCatalogRestoreService();
                const state = {
                    favorites: [],
                    playbackPositions: [],
                    hiddenCategories: [102, 999].map((xtreamId) => ({
                        categoryType: 'live' as const,
                        xtreamId,
                    })),
                    recentlyViewed: [
                        {
                            contentType: 'movie' as const,
                            xtreamId: 800,
                            viewedAt: 'synthetic',
                        },
                    ],
                };
                pending.set(data.playlistId, state);
                deferred.prepare(data.playlistId, state, []);
                db.updateCategoryVisibility.mockResolvedValue(!failed);
                component.selectAll();
                await component.save();
                const expected = state.hiddenCategories;
                expect(
                    deferred.getSnapshot(data.playlistId).state.hiddenCategories
                ).toEqual(expected);
                expect(
                    pending.getOrThrow(data.playlistId)?.hiddenCategories
                ).toEqual(expected);
                expect(
                    deferred.getSnapshot(data.playlistId).state.recentlyViewed
                ).toEqual(state.recentlyViewed);
                if (failed) expect(dialogRef.close).not.toHaveBeenCalled();
                else {
                    expect(db.updateCategoryVisibility).toHaveBeenCalledWith(
                        [11, 12, 13, 14],
                        false,
                        true
                    );
                    expect(dialogRef.close).toHaveBeenCalledWith(true);
                }
            } finally {
                localStorage.clear();
            }
        }
    );

    it('discards pending bulk changes on cancel', () => {
        component.searchTerm.set('FR');
        component.selectAll();
        component.cancel();
        expect(db.updateCategoryVisibility).not.toHaveBeenCalled();
        expect(dialogRef.close).toHaveBeenCalledWith(false);
        expect(categories.map((c) => c.hidden)).toEqual([
            false,
            true,
            false,
            true,
        ]);
    });

    it('reports a failed visibility write and stays open', async () => {
        db.updateCategoryVisibility.mockRejectedValueOnce(new Error('db'));

        await component.save();

        expect(snackBar.open).toHaveBeenCalledWith(
            'XTREAM.CATEGORY_MANAGEMENT.SAVE_FAILED',
            'CLOSE',
            { duration: 3000 }
        );
        expect(dialogRef.close).not.toHaveBeenCalled();
        expect(component.isSaving()).toBe(false);
    });

    it('labels the clear-search button', () => {
        component.searchTerm.set('fr');
        fixture.detectChanges();

        const clear: HTMLButtonElement = fixture.nativeElement.querySelector(
            '.search-inline__clear'
        );
        expect(clear.getAttribute('aria-label')).toBe(
            'EMBEDDED_MPV.PLAYER.CLEAR_SEARCH'
        );
    });

    // The parental lock left Aurora (Hugo, 17 Nov 2026 at 03:19): without
    // SQLite hide/show, the dialog has nothing left to change.
    describe('in the PWA, where hide/show is unavailable', () => {
        beforeEach(async () => {
            TestBed.resetTestingModule();
            await createDialog(false);
        });

        function text(): string {
            fixture.detectChanges();
            return fixture.nativeElement.textContent;
        }

        it('shows no header, selection count, bulk actions or lock toggles', () => {
            expect(bulkButtons()).toEqual([]);
            expect(text()).not.toContain('XTREAM.CATEGORY_MANAGEMENT.SHOWN');
            expect(text()).not.toContain('XTREAM.CATEGORY_MANAGEMENT.HINT');
            expect(
                fixture.nativeElement.querySelector('mat-checkbox')
            ).toBeNull();
            expect(
                fixture.nativeElement.querySelector('.header-actions')
            ).toBeNull();
            expect(
                fixture.nativeElement.querySelectorAll('.lock-toggle')
            ).toHaveLength(0);
        });

        it('writes no visibility on save', async () => {
            await component.save();

            expect(db.updateCategoryVisibility).not.toHaveBeenCalled();
            expect(dialogRef.close).toHaveBeenCalledWith(true);
        });
    });

    it.each([
        ['live', 'live'],
        ['vod', 'movies'],
        ['series', 'series'],
    ] as const)(
        'loads all %s categories including hidden categories',
        async (contentType, dbType) => {
            data.contentType = contentType;
            await component.ngOnInit();
            expect(dataSource.getAllCategories).toHaveBeenLastCalledWith(
                'mock-playlist',
                dbType
            );
            expect(selectedIds()).toEqual([11, 13]);
        }
    );
});
