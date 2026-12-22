import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    OnInit,
    signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import {
    MAT_DIALOG_DATA,
    MatDialogModule,
    MatDialogRef,
} from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import {
    announceContentLanguageChange,
    DatabaseService,
    RuntimeCapabilitiesService,
    SettingsStore,
    XCategoryFromDb,
} from '@iptvnator/services';
import { createLogger } from '@iptvnator/portal/shared/util';
import {
    foldSearchText,
    isForeignLanguageCategory,
} from '@iptvnator/shared/interfaces';
import {
    parseXtreamCategoryLanguageExceptions,
    serializeXtreamCategoryLanguageExceptions,
    xtreamCategoryLanguageExceptionsKey,
    type XtreamCategoryLanguageExceptions,
} from '@iptvnator/shared/interfaces/xtream-category-language-exceptions';
import {
    DialogFooterDirective,
    DialogShellComponent,
} from '@iptvnator/ui/components';

import { groupByTag, type CategoryTagGroup } from './category-tag-groups';

export interface CategoryManagementDialogData {
    playlistId: string;
    contentType: 'live' | 'vod' | 'series';
    itemCounts: Map<number, number>;
}

interface CategoryWithSelection extends XCategoryFromDb {
    selected: boolean;
    /**
     * Of another language while "Show French content only" is on: checked
     * only when Hugo shows it by hand (choice C40 B, 17 Nov 2026 at 11:12).
     */
    foreign: boolean;
}

@Component({
    selector: 'app-category-management-dialog',
    imports: [
        DialogFooterDirective,
        DialogShellComponent,
        MatDialogModule,
        MatButtonModule,
        MatCheckboxModule,
        MatIconModule,
        MatProgressSpinnerModule,
        TranslatePipe,
    ],
    templateUrl: './category-management-dialog.component.html',
    styleUrl: './category-management-dialog.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CategoryManagementDialogComponent implements OnInit {
    private readonly dbService = inject(DatabaseService);
    private readonly dataSource = inject(XTREAM_DATA_SOURCE);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    /**
     * Hide/show is SQLite-backed and Electron-only; the PWA data source lists
     * its raw categories.
     */
    readonly supportsVisibility = this.runtime.supportsXtreamSqliteDataSource;
    private readonly settingsStore = inject(SettingsStore);
    private readonly snackBar = inject(MatSnackBar);
    private readonly translate = inject(TranslateService);
    private readonly dialogRef = inject(
        MatDialogRef<CategoryManagementDialogComponent>
    );
    readonly data = inject<CategoryManagementDialogData>(MAT_DIALOG_DATA);
    private readonly logger = createLogger('CategoryManagementDialog');

    readonly isLoading = signal(true);
    readonly isSaving = signal(false);
    readonly categories = signal<CategoryWithSelection[]>([]);
    readonly searchTerm = signal('');

    readonly filteredCategories = computed(() => {
        const term = foldSearchText(this.searchTerm());
        if (!term) return this.categories();
        return this.categories().filter((c) =>
            foldSearchText(c.name).includes(term)
        );
    });

    /** The list as drawn: by the provider's tags (`groupByTag`). */
    readonly groups = computed(() => groupByTag(this.filteredCategories()));
    /** Headers only when some group has a tag: an untagged list stays flat. */
    readonly grouped = computed(() =>
        this.groups().some((group) => group.tag !== null)
    );

    readonly selectedCount = computed(
        () => this.categories().filter((c) => c.selected).length
    );

    readonly totalCount = computed(() => this.categories().length);

    readonly filteredSelectedCount = computed(
        () => this.filteredCategories().filter((c) => c.selected).length
    );

    /**
     * What « All » checks (C126 a, Hugo, 24 Nov 2026 at 19:14): the listed
     * categories of a kept language. With "Show French content only" on, one
     * of another language keeps its state — hidden stays hidden, shown by
     * hand stays shown; its own box, or its group's, shows it (C40 B).
     */
    readonly keptFiltered = computed(() =>
        this.filteredCategories().filter((c) => !c.foreign)
    );

    /** Nothing left for « All » to check. */
    readonly allKeptSelected = computed(() =>
        this.keptFiltered().every((c) => c.selected)
    );

    /** « All »'s title: what it checks, and that the other languages stay. */
    readonly selectAllTitle = computed(() => {
        const skips = this.filteredCategories().some((c) => c.foreign);
        if (this.searchTerm()) {
            return skips
                ? 'XTREAM.CATEGORY_MANAGEMENT.SELECT_FILTERED_KEPT'
                : 'XTREAM.CATEGORY_MANAGEMENT.SELECT_FILTERED';
        }
        return skips
            ? 'XTREAM.CATEGORY_MANAGEMENT.SELECT_ALL_KEPT'
            : 'XTREAM.CATEGORY_MANAGEMENT.SELECT_ALL';
    });

    async ngOnInit(): Promise<void> {
        await this.loadCategories();
    }

    private async loadCategories(): Promise<void> {
        try {
            const type = this.getDbType();
            const allCategories = await this.waitForCategories(type);
            const frenchOnly = this.filtersLanguage();
            const shownByHand = frenchOnly
                ? new Set(
                      (await this.readLanguageExceptions())
                          .filter((row) => row.categoryType === type)
                          .map((row) => row.xtreamId)
                  )
                : new Set<number>();
            this.categories.set(
                allCategories.map((c) => {
                    const foreign =
                        frenchOnly && isForeignLanguageCategory(c.name);
                    return {
                        ...c,
                        foreign,
                        // Checked means on screen: a foreign category is
                        // only while it is shown by hand.
                        selected:
                            !c.hidden &&
                            (!foreign || shownByHand.has(c.xtream_id)),
                    };
                })
            );
        } catch (error) {
            this.logger.error('Error loading categories', error);
        } finally {
            this.isLoading.set(false);
        }
    }

    private async waitForCategories(
        type: 'live' | 'movies' | 'series'
    ): Promise<XCategoryFromDb[]> {
        const retryDeadlineMs = Date.now() + 10000;
        const expectedCategoryCount = this.data.itemCounts.size;

        while (true) {
            const categories = await this.dataSource.getAllCategories(
                this.data.playlistId,
                type
            );

            if (
                categories.length > 0 ||
                expectedCategoryCount === 0 ||
                Date.now() >= retryDeadlineMs
            ) {
                return categories;
            }

            await new Promise((resolve) => setTimeout(resolve, 250));
        }
    }

    clearSearch(): void {
        this.searchTerm.set('');
    }

    getItemCount(category: CategoryWithSelection): number {
        const categoryId = Number(category.id);
        return this.data.itemCounts.get(categoryId) ?? 0;
    }

    private getDbType(): 'live' | 'movies' | 'series' {
        switch (this.data.contentType) {
            case 'live':
                return 'live';
            case 'vod':
                return 'movies';
            case 'series':
                return 'series';
        }
    }

    toggleCategory(category: CategoryWithSelection): void {
        this.categories.update((cats) =>
            cats.map((c) =>
                c.id === category.id ? { ...c, selected: !c.selected } : c
            )
        );
    }

    /** How many of a group are checked. */
    shownIn(group: CategoryTagGroup<CategoryWithSelection>): number {
        return group.items.filter((c) => c.selected).length;
    }

    /** A group's box: all of it, unless all of it is checked already. */
    toggleGroup(group: CategoryTagGroup<CategoryWithSelection>): void {
        this.setSelection(
            group.items,
            this.shownIn(group) < group.items.length
        );
    }

    selectAll(): void {
        this.setSelection(this.keptFiltered(), true);
    }

    deselectAll(): void {
        this.setSelection(this.filteredCategories(), false);
    }

    private setSelection(
        categories: readonly CategoryWithSelection[],
        selected: boolean
    ): void {
        const ids = new Set(categories.map((c) => c.id));
        this.categories.update((cats) =>
            cats.map((c) => (ids.has(c.id) ? { ...c, selected } : c))
        );
    }

    async save(): Promise<void> {
        this.isSaving.set(true);
        try {
            const categories = this.categories();
            try {
                await this.saveVisibility(categories);
            } catch (error) {
                this.logger.error('Error saving category visibility', error);
                this.showSaveFailure(
                    this.translate.instant(
                        'XTREAM.CATEGORY_MANAGEMENT.SAVE_FAILED'
                    )
                );
                return;
            }
            this.dialogRef.close(true);
        } finally {
            this.isSaving.set(false);
        }
    }

    private async saveVisibility(
        categories: CategoryWithSelection[]
    ): Promise<void> {
        if (!this.supportsVisibility) {
            return;
        }
        let shownByHandChanged = false;
        try {
            // First the categories shown by hand, so the reload that follows
            // the visibility already sees them.
            if (this.filtersLanguage()) {
                shownByHandChanged =
                    await this.saveLanguageExceptions(categories);
            }
            await this.saveExplicitVisibility(categories);
        } finally {
            // The database worker applies a category shown by hand at once:
            // the rows a store keeps and the home page's country index were
            // read under the old list, so every screen reads them again, as
            // when the option itself changes — the categories alone were
            // read again before. Even when the visibility write then fails:
            // the list shown by hand is already the new one.
            if (shownByHandChanged) announceContentLanguageChange();
        }
    }

    private async saveExplicitVisibility(
        categories: CategoryWithSelection[]
    ): Promise<void> {
        // A foreign category left unchecked keeps its own visibility: the
        // option alone keeps it off screen, and turning the option off
        // brings it back as before.
        const toHide = categories
            .filter((c) => !c.selected && !(c.foreign && !c.hidden))
            .map((c) => c.id);
        const toShow = categories.filter((c) => c.selected).map((c) => c.id);
        if (toHide.length > 0) {
            if (
                !(await this.dbService.updateCategoryVisibility(
                    toHide,
                    true,
                    true
                ))
            )
                throw new Error('Saving explicit category visibility failed.');
        }
        if (toShow.length > 0) {
            if (
                !(await this.dbService.updateCategoryVisibility(
                    toShow,
                    false,
                    true
                ))
            )
                throw new Error('Saving explicit category visibility failed.');
        }
    }

    /** "Show French content only", on unless Hugo turned it off. */
    private filtersLanguage(): boolean {
        return (
            this.supportsVisibility &&
            this.settingsStore.showFrenchContentOnly?.() !== false
        );
    }

    private async readLanguageExceptions(): Promise<
        XtreamCategoryLanguageExceptions['categories']
    > {
        try {
            return parseXtreamCategoryLanguageExceptions(
                await this.dbService.getAppState(
                    xtreamCategoryLanguageExceptionsKey(this.data.playlistId)
                )
            );
        } catch (error) {
            this.logger.error('Error reading language exceptions', error);
            return [];
        }
    }

    /**
     * This type's foreign categories checked now; the other types stay.
     * True when this type's list changed.
     */
    private async saveLanguageExceptions(
        categories: CategoryWithSelection[]
    ): Promise<boolean> {
        const type = this.getDbType();
        const saved = await this.readLanguageExceptions();
        const others = saved.filter((row) => row.categoryType !== type);
        const before = new Set(
            saved
                .filter((row) => row.categoryType === type)
                .map((row) => row.xtreamId)
        );
        const shown = categories
            .filter((c) => c.foreign && c.selected)
            .map((c) => ({ categoryType: type, xtreamId: c.xtream_id }));
        if (
            !(await this.dbService.setAppState(
                xtreamCategoryLanguageExceptionsKey(this.data.playlistId),
                serializeXtreamCategoryLanguageExceptions([...others, ...shown])
            ))
        )
            throw new Error('Saving the language exceptions failed.');
        const after = new Set(shown.map((row) => row.xtreamId));
        return (
            after.size !== before.size ||
            [...after].some((id) => !before.has(id))
        );
    }

    private showSaveFailure(message: string): void {
        this.snackBar.open(message, this.translate.instant('CLOSE'), {
            duration: 3000,
        });
    }

    cancel(): void {
        this.dialogRef.close(false);
    }
}
