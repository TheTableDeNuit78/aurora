import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
import { CHECK_LIST_SIZES } from '@iptvnator/ui/components';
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
    // The phone's data source: the PC's lists, loaded with the dialog.
    const pcLists = { read: jest.fn(), save: jest.fn() };
    const dataSource = {
        getAllCategories: jest.fn(),
        pcCategoryLists: jest.fn(),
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
        // A PWA fed by the provider alone, unless a case gives the PC's list.
        dataSource.pcCategoryLists.mockResolvedValue(pcLists);
        pcLists.read.mockResolvedValue(null);
        pcLists.save.mockResolvedValue(true);
        db.updateCategoryVisibility.mockResolvedValue(true);
        db.getAppState.mockResolvedValue(null);
        db.setAppState.mockResolvedValue(true);
        settings.showFrenchContentOnly.set(false);
        data.contentType = 'live';
        data.known = null;
        data.phoneList = null;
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

        // 5-CATEGORIES-OUVRE-SUR-LA-LISTE-DEJA-LUE-F3: the page under the
        // dialog had read the list to count it; the dialog opened on a
        // spinner and read it again.
        describe('on the list its page has read', () => {
            let answer: (read: XCategoryFromDb[]) => void;
            const checked = () =>
                component.categories().map((c) => [c.id, c.selected]);
            const rows = () =>
                fixture.nativeElement.querySelectorAll('.category-item').length;

            async function openKnown(sqlite: boolean): Promise<void> {
                TestBed.resetTestingModule();
                dataSource.getAllCategories.mockReturnValue(
                    new Promise((resolve) => (answer = resolve))
                );
                data.known = { categories: mixed, shown: new Set([21, 23]) };
                await createDialog(sqlite);
            }

            it('opens on it, then the base has the last word, but for the boxes changed meanwhile', async () => {
                await openKnown(true);
                expect(rows()).toBe(4);
                expect(
                    fixture.nativeElement.querySelector('mat-spinner')
                ).toBeNull();
                expect(checked()).toEqual([
                    [21, true],
                    [22, false],
                    [23, true],
                    [24, false],
                ]);

                component.toggleCategory(component.categories()[1]); // DE: shown
                const saved = component.save();
                await new Promise((resolve) => setTimeout(resolve));
                expect(db.setAppState).not.toHaveBeenCalled();
                expect(db.updateCategoryVisibility).not.toHaveBeenCalled();

                // Hidden from another PC, and one more at the provider.
                answer([
                    { ...mixed[0], hidden: true },
                    ...mixed.slice(1),
                    { ...mixed[0], id: 25, xtream_id: 205, name: 'FR | Kids' },
                ]);
                await saved;
                expect(checked()).toEqual([
                    [21, false],
                    [22, true],
                    [23, true],
                    [24, false],
                    [25, true],
                ]);
                expect(db.updateCategoryVisibility.mock.calls).toEqual([
                    [[21, 24], true, true],
                    [[22, 23, 25], false, true],
                ]);
            });

            it("reads first where the PC's base is not at hand", async () => {
                await openKnown(false);
                expect(rows()).toBe(0);
                answer(mixed);
                await new Promise((resolve) => setTimeout(resolve));
                fixture.detectChanges();
                expect(rows()).toBe(4);
            });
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
            expect(saveFailure()).toBe(
                'XTREAM.CATEGORY_MANAGEMENT.SAVE_FAILED'
            );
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

        // 4-3 (C119 4; the old « Tout », CatalogBrowser.tsx:566-572), said
        // in the dialog (4-3-TOAST-SUR-ENREGISTRER-F1: a snack-bar sat on
        // « Save » on a phone for seven seconds).
        it('says in the dialog how many of another language « All » leaves hidden', () => {
            // The region is there, empty, before it says anything.
            expect(foreignNote()).toBe('');
            const note: HTMLElement = fixture.nativeElement.querySelector(
                '.category-foreign-note'
            );
            expect(note.getAttribute('role')).toBe('status');

            component.selectAll();
            // DE and PL unchecked; IT is shown by hand.
            expect(foreignNote()).toBe(
                'XTREAM.CATEGORY_MANAGEMENT.FOREIGN_LEFT_MANY'
            );
            expect(component.foreignNote.left()).toBe(2);
            // Never a snack-bar over « Save ».
            expect(snackBar.open).not.toHaveBeenCalled();

            // Its number follows the boxes: DE checked by hand, one left.
            component.toggleCategory(component.categories()[1]);
            expect(foreignNote()).toBe(
                'XTREAM.CATEGORY_MANAGEMENT.FOREIGN_LEFT_ONE'
            );
            // PL too: none left, the note goes — and stays gone.
            component.toggleCategory(component.categories()[3]);
            expect(foreignNote()).toBe('');
            component.toggleCategory(component.categories()[3]);
            expect(foreignNote()).toBe('');
        });

        it('speaks of the listed ones only, and of nothing when none is left', () => {
            // « Kino » alone listed: one left.
            component.search('Kino');
            component.selectAll();
            expect(foreignNote()).toBe(
                'XTREAM.CATEGORY_MANAGEMENT.FOREIGN_LEFT_ONE'
            );
            // All of them checked by hand: nothing to say.
            component.search('');
            component.toggleCategory(component.categories()[1]);
            component.toggleCategory(component.categories()[3]);
            component.selectAll();
            expect(foreignNote()).toBe('');
            expect(snackBar.open).not.toHaveBeenCalled();
        });

        it('« None » and another search take the note away', () => {
            expect(foreignNote()).toBe('');
            component.selectAll();
            expect(foreignNote()).not.toBe('');
            component.deselectAll();
            expect(foreignNote()).toBe('');

            component.selectAll();
            expect(foreignNote()).not.toBe('');
            component.search('Kino');
            expect(foreignNote()).toBe('');
            // Back to the same list: the old note does not come back.
            component.clearSearch();
            expect(foreignNote()).toBe('');
        });
    });

    function foreignNote(): string {
        fixture.detectChanges();
        return (
            fixture.nativeElement.querySelector('.category-foreign-note')
                ?.textContent ?? ''
        ).trim();
    }

    function saveFailure(): string {
        fixture.detectChanges();
        return (
            fixture.nativeElement.querySelector('.category-save-failure')
                ?.textContent ?? ''
        ).trim();
    }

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

    // 4-3-TOAST-SUR-ENREGISTRER-F1: in the dialog, above « Save » — a
    // snack-bar sat on it on a phone.
    it('reports a failed visibility write in the dialog and stays open', async () => {
        expect(saveFailure()).toBe('');
        db.updateCategoryVisibility.mockRejectedValueOnce(new Error('db'));

        await component.save();

        expect(saveFailure()).toBe('XTREAM.CATEGORY_MANAGEMENT.SAVE_FAILED');
        expect(
            fixture.nativeElement
                .querySelector('.category-save-failure')
                .getAttribute('role')
        ).toBe('alert');
        expect(snackBar.open).not.toHaveBeenCalled();
        expect(dialogRef.close).not.toHaveBeenCalled();
        expect(component.isSaving()).toBe(false);

        // The next try takes it away as soon as it starts.
        const seen: (string | null)[] = [];
        db.updateCategoryVisibility.mockImplementationOnce(async () => {
            seen.push(component.saveFailureKey());
            return true;
        });
        await component.save();
        expect(seen).toEqual([null]);
        expect(dialogRef.close).toHaveBeenCalledWith(true);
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
            expect(pcLists.save).not.toHaveBeenCalled();
            expect(dialogRef.close).toHaveBeenCalledWith(true);
        });
    });

    it('in Electron, never asks for a PC list: its own base is the PC', () => {
        // Not even the PC lists' code is loaded.
        expect(dataSource.pcCategoryLists).not.toHaveBeenCalled();
        expect(dataSource.getAllCategories).toHaveBeenCalled();
    });

    // 3R-TEL-CATEGORIES-GERER-F5 (Hugo, 8 Dec 2026: « je ne peux pas coche
    // ce que je veux dans les categories comme sur le pc » ; « impossible de
    // cache ou montre une ou des categoris » ; 19:17, « B »): on a phone its
    // PC feeds, the dialog is the PC's — its list, its boxes, its save.
    describe('on a phone its PC feeds', () => {
        // fr: 1 kept (French, or shown by hand on the PC), 0 another language.
        const pcList = [
            { xtreamId: 301, name: 'FR | Info', hidden: false, fr: 1 },
            { xtreamId: 302, name: 'DE | Sport', hidden: false, fr: 0 },
            { xtreamId: 303, name: 'IT | Cinema', hidden: false, fr: 1 },
            { xtreamId: 304, name: 'FR | Kids', hidden: true, fr: 1 },
            { xtreamId: 305, name: 'PL | Kino', hidden: true, fr: 0 },
        ];

        /** The phone asks its PC first: one more wait before the list. */
        async function settle(): Promise<void> {
            await new Promise((resolve) => setTimeout(resolve, 0));
            fixture.detectChanges();
        }

        async function createPhoneDialog(frenchOnly: boolean): Promise<void> {
            TestBed.resetTestingModule();
            settings.showFrenchContentOnly.set(frenchOnly);
            pcLists.read.mockResolvedValue(pcList);
            // The Electron dialog of the outer `beforeEach` read its own.
            dataSource.getAllCategories.mockClear();
            await createDialog(false);
            await settle();
        }

        const rows = () =>
            component
                .categories()
                .map((c) => [
                    c.id,
                    c.xtream_id,
                    c.hidden,
                    c.foreign,
                    c.selected,
                ]);

        it('lists the PC’s categories, hidden ones too, checked as on the PC', async () => {
            await createPhoneDialog(true);

            expect(pcLists.read).toHaveBeenCalledWith('mock-playlist', 'live');
            expect(dataSource.getAllCategories).not.toHaveBeenCalled();
            expect(rows()).toEqual([
                [301, 301, false, false, true],
                [302, 302, false, true, false],
                // Shown by hand on the PC: checked, as there.
                [303, 303, false, true, true],
                [304, 304, true, false, false],
                [305, 305, true, true, false],
            ]);
            expect(component.supportsVisibility()).toBe(true);
            fixture.detectChanges();
            expect(
                fixture.nativeElement.querySelectorAll(
                    '.category-item mat-checkbox'
                )
            ).toHaveLength(5);
            expect(bulkButtons()).toHaveLength(2);
        });

        // 5-TEL-FILMS-BOITE-CATEGORIES-177MS-F6: it opened on a spinner,
        // read a list already in memory, then drew itself again.
        it.each([
            ['the PC’s list, with its boxes', { pc: pcList, all: [] }, 5, 5],
            ['the provider’s, without', { pc: null, all: categories }, 4, 0],
        ])(
            'its first image has the list its page has just read: %s',
            async (_name, phoneList, listed, boxes) => {
                await createPhoneDialog(true);
                const read = rows();
                pcLists.read.mockClear();
                dataSource.getAllCategories.mockClear();

                data.phoneList = phoneList;
                fixture = TestBed.createComponent(
                    CategoryManagementDialogComponent
                );
                component = fixture.componentInstance;
                fixture.detectChanges();
                const count = (selector: string) =>
                    fixture.nativeElement.querySelectorAll(selector).length;
                expect(count('mat-spinner')).toBe(0);
                expect(count('.category-item')).toBe(listed);
                expect(count('.category-item mat-checkbox')).toBe(boxes);
                if (phoneList.pc) expect(rows()).toEqual(read);

                await settle();
                expect(pcLists.read).not.toHaveBeenCalled();
                expect(dataSource.getAllCategories).not.toHaveBeenCalled();
                await component.save();
                expect(pcLists.save).toHaveBeenCalledTimes(boxes ? 1 : 0);
            }
        );

        it('says no count of a category whose titles are not loaded, never « (0) »', async () => {
            // Shown by hand, 303 is loaded; the hidden and the foreign, not.
            data.itemCounts.set(303, 12);
            await createPhoneDialog(true);
            data.itemCounts.clear();

            const text = (row: Element, part: string) =>
                row.querySelector(part)?.textContent?.trim() ?? null;
            const rows: Element[] = Array.from(
                fixture.nativeElement.querySelectorAll('.category-item')
            );
            expect(
                Object.fromEntries(
                    rows.map((row) => [
                        text(row, '.category-name'),
                        text(row, '.item-count'),
                    ])
                )
            ).toEqual({
                // On the screen, and truly empty.
                'FR | Info': '(0)',
                'DE | Sport': null,
                'IT | Cinema': '(12)',
                'FR | Kids': null,
                'PL | Kino': null,
            });
        });

        it('sends the PC what its own dialog would write, in the provider’s ids', async () => {
            await createPhoneDialog(true);
            component.toggleCategory(component.categories()[0]); // FR Info: off
            component.toggleCategory(component.categories()[1]); // DE: by hand
            component.toggleCategory(component.categories()[3]); // FR Kids: on

            await component.save();

            expect(pcLists.save).toHaveBeenCalledTimes(1);
            expect(pcLists.save).toHaveBeenCalledWith('mock-playlist', 'live', {
                // A foreign one left unchecked keeps its own state.
                hide: [301, 305],
                show: [302, 303, 304],
                shownByHand: [302, 303],
            });
            expect(db.updateCategoryVisibility).not.toHaveBeenCalled();
            expect(db.setAppState).not.toHaveBeenCalled();
            expect(dialogRef.close).toHaveBeenCalledWith(true);
        });

        it('with « French only » off, every box is its own and the PC’s list by hand stays', async () => {
            await createPhoneDialog(false);
            expect(rows().map((row) => row[4])).toEqual([
                true,
                true,
                true,
                false,
                false,
            ]);
            component.toggleCategory(component.categories()[1]); // DE: off

            await component.save();

            expect(pcLists.save).toHaveBeenCalledWith('mock-playlist', 'live', {
                hide: [302, 304, 305],
                show: [301, 303],
            });
        });

        it.each([
            ['the PC away or refusing', () => Promise.resolve(false)],
            ['a throw', () => Promise.reject(new Error('network'))],
        ])('%s: says it failed and stays open', async (_name, answer) => {
            await createPhoneDialog(true);
            pcLists.save.mockImplementation(answer);

            await component.save();

            expect(saveFailure()).toBe(
                'XTREAM.CATEGORY_MANAGEMENT.SAVE_FAILED'
            );
            expect(snackBar.open).not.toHaveBeenCalled();
            expect(dialogRef.close).not.toHaveBeenCalled();
            expect(component.isSaving()).toBe(false);
        });

        it('a PC list that cannot be read: the provider’s list, without boxes', async () => {
            TestBed.resetTestingModule();
            pcLists.read.mockRejectedValue(new Error('offline'));
            await createDialog(false);
            await settle();

            expect(component.supportsVisibility()).toBe(false);
            expect(dataSource.getAllCategories).toHaveBeenCalled();
            expect(component.categories()).toHaveLength(4);
        });

        it.each([
            ['live', 'live'],
            ['vod', 'movies'],
            ['series', 'series'],
        ] as const)(
            'asks the PC for its %s list',
            async (contentType, type) => {
                data.contentType = contentType;
                await createPhoneDialog(true);
                await component.save();
                expect(pcLists.read).toHaveBeenLastCalledWith(
                    'mock-playlist',
                    type
                );
                expect(pcLists.save.mock.calls[0][1]).toBe(type);
            }
        );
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

    // 5-CATEGORIES-F7 — the lock of the cause: the window built every row, 369
    // on Hugo's Live TV, before its first image.
    describe('the rows it builds first (5-CATEGORIES-F7)', () => {
        /** A window 750 px high: its list shows 420 px of rows. */
        const SHOWN = 15;
        const height = window.innerHeight;
        let frames: FrameRequestCallback[];

        beforeEach(() => {
            TestBed.resetTestingModule();
            frames = [];
            jest.spyOn(window, 'requestAnimationFrame').mockImplementation(
                (callback) => frames.push(callback)
            );
            setHeight(750);
            // 40 « FR », then 20 « EN ».
            dataSource.getAllCategories.mockResolvedValue(
                Array.from({ length: 60 }, (_, index) => ({
                    id: index + 1,
                    xtream_id: index + 1001,
                    name: `${index < 40 ? 'FR' : 'EN'} | Titre ${index + 1}`,
                    hidden: false,
                    playlist_id: 'mock-playlist',
                    type: 'live',
                }))
            );
        });

        afterEach(() => {
            jest.restoreAllMocks();
            setHeight(height);
            document.documentElement.classList.remove('tv-shell');
        });

        function setHeight(value: number): void {
            Object.defineProperty(window, 'innerHeight', {
                configurable: true,
                writable: true,
                value,
            });
        }

        /** The rows of each group, always its first ones; and the room kept. */
        function built(): [string, number][] {
            fixture.detectChanges();
            const groups: HTMLElement[] = Array.from(
                fixture.nativeElement.querySelectorAll('.category-tag-group')
            );
            return groups.map((group) => {
                const names = Array.from(
                    group.querySelectorAll('.category-name'),
                    (name) => name.textContent
                );
                const tag = group.querySelector('strong')?.textContent ?? '';
                expect(names).toEqual(
                    component
                        .filteredCategories()
                        .map((category) => category.name)
                        .filter((name) => name.startsWith(tag))
                        .slice(0, names.length)
                );
                return [tag, names.length];
            });
        }
        const room = () =>
            fixture.nativeElement.querySelector('.rows-to-come')?.style.height;

        /** The frame's callbacks, which run before the image is drawn. */
        function runFrame(): void {
            frames.splice(0).forEach((frame) => frame(0));
        }
        async function drawImage(): Promise<void> {
            runFrame();
            await new Promise((done) => setTimeout(done, 0));
            fixture.detectChanges();
        }

        it('those its list shows, then the others a few at a time, each lot after an image, under heads that tell the whole group', async () => {
            await createDialog(true);
            expect(built()).toEqual([['FR', SHOWN]]);
            expect(
                fixture.nativeElement.querySelector('.category-tag-count')
                    .textContent
            ).toBe('40/40');
            // The scroll bar is already that of the whole list.
            expect(room()).toBe(`${(60 - SHOWN) * 29.5}px`);

            runFrame();
            expect(built()).toEqual([['FR', SHOWN]]);
            await drawImage();
            expect(built()).toEqual([['FR', SHOWN + 24]]);
            // A box checked meanwhile does not start them again.
            component.toggleCategory(component.categories()[0]);
            expect(built()).toEqual([['FR', SHOWN + 24]]);
            await drawImage();
            expect(built()).toEqual([
                ['FR', 40],
                ['EN', 20],
            ]);
            expect(room()).toBeUndefined();
            await drawImage();
            expect(frames).toEqual([]);
        });

        // 5-TEL-FILMS-BOITE-CATEGORIES-177MS-F6: a phone lays out its page
        // to answer `innerHeight`; Material's overlay has just read it.
        it('asks the window its height no more than Material did', async () => {
            await createDialog(true);
            const asked = jest.fn(() => 750);
            Object.defineProperty(window, 'innerHeight', {
                configurable: true,
                get: asked,
            });
            const { firstRows } = TestBed.createComponent(
                CategoryManagementDialogComponent
            ).componentInstance;
            expect(firstRows.built()).toBe(SHOWN);
            expect(asked).not.toHaveBeenCalled();
        });

        it('« None » and the save take the ones not built yet too', async () => {
            await createDialog(true);
            component.deselectAll();
            await component.save();
            expect(db.updateCategoryVisibility.mock.calls).toEqual([
                [
                    Array.from({ length: 60 }, (_, index) => index + 1),
                    true,
                    true,
                ],
            ]);
        });

        it('a search finds one not built yet; the whole list back starts with as many rows as the search showed', async () => {
            await createDialog(true);
            component.search('Titre 60');
            expect(built()).toEqual([['', 1]]);
            expect(room()).toBeUndefined();
            component.clearSearch();
            expect(built()).toEqual([['FR', SHOWN]]);
            await drawImage();
            await drawImage();
            // Shorter, it keeps the rows it has; longer again, those stay: a
            // list scrolled down to them shows no hole.
            component.search('FR');
            expect(built()).toEqual([['FR', 40]]);
            component.clearSearch();
            expect(built()).toEqual([['FR', 40]]);
            expect(room()).toBe(`${20 * 29.5}px`);
        });

        it('all of them at once on the TV', async () => {
            document.documentElement.classList.add('tv-shell');
            await createDialog(true);
            expect(built()).toEqual([
                ['FR', 40],
                ['EN', 20],
            ]);
        });

        it('knows the sizes the sheet gives a row and the list', () => {
            const sheet = readFileSync(
                resolve(
                    __dirname,
                    '../../../../../../ui/styles/_check-list.scss'
                ),
                'utf8'
            ).replace(/\s+/g, ' ');
            const { row, list } = CHECK_LIST_SIZES;
            expect(sheet).toContain(`max-height: ${Math.round(list * 100)}vh;`);
            expect(sheet).toContain(
                'padding: 5px 7px; border-radius: 9px; color: var(--app-muted-color, #9494a4); font-size: 13px; line-height: 1.5;'
            );
            expect(row).toBe(29.5);
            // Off screen it is neither laid out nor drawn: 8,700 elements were
            // gone through at each notch of the wheel (window 3, 24 Dec 2026).
            // It counts for that same height, its two paddings of 5px added by
            // the browser: `${row}px` made 300 rows 2,520px too tall.
            expect(sheet).toContain(
                `content-visibility: auto; contain-intrinsic-size: auto ${row - 10}px;`
            );
        });
    });
});
