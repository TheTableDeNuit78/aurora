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
import { TranslatePipe } from '@ngx-translate/core';
import {
    XTREAM_DATA_SOURCE,
    type XtreamPcCategory,
} from '@iptvnator/portal/xtream/data-access';
import {
    announceContentLanguageChange,
    DatabaseService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { createLogger } from '@iptvnator/portal/shared/util';
import { foldSearchText } from '@iptvnator/shared/interfaces';
import {
    parseXtreamCategoryLanguageExceptions,
    serializeXtreamCategoryLanguageExceptions,
    xtreamCategoryLanguageExceptionsKey,
    type XtreamCategoryLanguageExceptions,
} from '@iptvnator/shared/interfaces/xtream-category-language-exceptions';
import {
    checkListFirstRows,
    DialogFooterDirective,
    DialogShellComponent,
} from '@iptvnator/ui/components';

import { ForeignLeftNote } from './category-foreign-left';
import {
    pcCategoryChange,
    pcCategoryRows,
    visibilityChange,
    type CategoryWithSelection,
} from './category-pc-list';
import {
    categoryRows,
    confirmedRows,
    waitForCategories,
    type KnownCategories,
} from './category-rows';
import {
    firstOfGroups,
    groupByTag,
    type CategoryTagGroup,
} from './category-tag-groups';

export interface CategoryManagementDialogData {
    playlistId: string;
    contentType: 'live' | 'vod' | 'series';
    itemCounts: Map<number, number>;
    /**
     * In Electron, what the page under the dialog already knows of the list:
     * drawn at once, then the base has the last word. None: read first.
     */
    known?: KnownCategories | null;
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
     * The PC's whole list, on a phone its server feeds
     * (3R-TEL-CATEGORIES-GERER-F5): its save goes to the PC.
     */
    private readonly pcList = signal<readonly XtreamPcCategory[] | null>(null);
    /**
     * Hide/show is the PC's SQLite: in Electron, or on a phone through its
     * PC; a PWA fed by the provider alone lists its raw categories.
     */
    readonly supportsVisibility = computed(
        () =>
            this.runtime.supportsXtreamSqliteDataSource ||
            this.pcList() !== null
    );
    private readonly settingsStore = inject(SettingsStore);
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
    /** How many rows are built, whatever their group. */
    readonly firstRows = checkListFirstRows(
        computed(() => this.filteredCategories().length)
    );
    /** The rows built now, each under its whole group. */
    readonly drawn = computed(() =>
        firstOfGroups(this.groups(), this.firstRows.built())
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

    /**
     * 4-3-TOAST-SUR-ENREGISTRER-F1: what « All » left hidden, said in the
     * dialog under it while it is true — a snack-bar sat on « Save » on a
     * phone for seven seconds.
     */
    readonly foreignNote = new ForeignLeftNote(
        () => this.filteredCategories(),
        () => this.searchTerm()
    );

    /** A failed save, said above the footer until the next try. */
    readonly saveFailureKey = signal<string | null>(null);

    /** The base's answer: a save waits for it. */
    private loaded: Promise<void> = Promise.resolve();

    async ngOnInit(): Promise<void> {
        this.drawKnown();
        this.loaded = this.loadCategories();
        await this.loaded;
    }

    /**
     * 5-CATEGORIES-OUVRE-SUR-LA-LISTE-DEJA-LUE-F3: the first image has its
     * rows. The dialog opened on a spinner, and read again the list its page
     * had read to count it.
     */
    private drawKnown(): void {
        const known = this.data.known;
        if (
            !known?.categories.length ||
            !this.runtime.supportsXtreamSqliteDataSource
        )
            return;
        this.categories.set(
            categoryRows(known.categories, this.filtersLanguage(), (category) =>
                known.shown.has(category.id)
            )
        );
        this.isLoading.set(false);
    }

    private async loadCategories(): Promise<void> {
        const drawn = this.categories();
        try {
            const type = this.getDbType();
            // In Electron, not one wait more than before: its base is the PC.
            const pcList = this.runtime.supportsXtreamSqliteDataSource
                ? null
                : await this.readPcList(type);
            this.pcList.set(pcList);
            if (pcList) {
                this.categories.set(
                    pcCategoryRows(
                        pcList,
                        this.data.playlistId,
                        type,
                        this.filtersLanguage()
                    )
                );
                return;
            }
            const allCategories = await waitForCategories(
                () =>
                    this.dataSource.getAllCategories(
                        this.data.playlistId,
                        type
                    ),
                this.data.itemCounts.size
            );
            const frenchOnly = this.filtersLanguage();
            const shownByHand = frenchOnly
                ? new Set(
                      (await this.readLanguageExceptions())
                          .filter((row) => row.categoryType === type)
                          .map((row) => row.xtreamId)
                  )
                : new Set<number>();
            const read = categoryRows(allCategories, frenchOnly, (category) =>
                shownByHand.has(category.xtream_id)
            );
            this.categories.update((now) => confirmedRows(drawn, now, read));
        } catch (error) {
            this.logger.error('Error loading categories', error);
        } finally {
            this.isLoading.set(false);
        }
    }

    /** On a phone its PC feeds, the PC's list; null anywhere else. */
    private async readPcList(
        type: 'live' | 'movies' | 'series'
    ): Promise<readonly XtreamPcCategory[] | null> {
        try {
            const lists = await this.dataSource.pcCategoryLists?.();
            return (await lists?.read(this.data.playlistId, type)) ?? null;
        } catch (error) {
            this.logger.error('Error reading the PC categories', error);
            return null;
        }
    }

    /** Another search: the note of « All » spoke of the list before it. */
    search(term: string): void {
        if (term !== this.searchTerm()) this.foreignNote.clear();
        this.searchTerm.set(term);
    }

    clearSearch(): void {
        this.search('');
    }

    /**
     * Null when unknown: the titles of a category off the screen (hidden, or
     * another language's) are not loaded, and « (0) » said it was empty.
     */
    getItemCount(category: CategoryWithSelection): number | null {
        const count = this.data.itemCounts.get(Number(category.id));
        if (count !== undefined) return count;
        return category.hidden || category.foreign ? null : 0;
    }

    private getDbType(): 'live' | 'movies' | 'series' {
        const { contentType } = this.data;
        return contentType === 'vod' ? 'movies' : contentType;
    }

    toggleCategory(category: CategoryWithSelection): void {
        this.categories.update((cats) =>
            cats.map((c) =>
                c.id === category.id ? { ...c, selected: !c.selected } : c
            )
        );
        this.foreignNote.dropIfSpent();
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
        // 4-3: those of another language left unchecked, said in the dialog.
        this.foreignNote.afterAll();
    }

    deselectAll(): void {
        this.setSelection(this.filteredCategories(), false);
        this.foreignNote.clear();
    }

    private setSelection(
        categories: readonly CategoryWithSelection[],
        selected: boolean
    ): void {
        const ids = new Set(categories.map((c) => c.id));
        this.categories.update((cats) =>
            cats.map((c) => (ids.has(c.id) ? { ...c, selected } : c))
        );
        this.foreignNote.dropIfSpent();
    }

    async save(): Promise<void> {
        this.isSaving.set(true);
        this.saveFailureKey.set(null);
        try {
            await this.loaded;
            const categories = this.categories();
            try {
                await this.saveVisibility(categories);
            } catch (error) {
                this.logger.error('Error saving category visibility', error);
                // Said in the dialog: a snack-bar sat on « Save » on a phone.
                this.saveFailureKey.set(
                    'XTREAM.CATEGORY_MANAGEMENT.SAVE_FAILED'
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
        if (!this.supportsVisibility()) {
            return;
        }
        if (this.pcList()) {
            // The PC writes it as this dialog does there, then puts its new
            // catalog; false: away, refused, or only part written.
            const lists = await this.dataSource.pcCategoryLists?.();
            const written = await lists?.save(
                this.data.playlistId,
                this.getDbType(),
                pcCategoryChange(categories, this.filtersLanguage())
            );
            if (written !== true)
                throw new Error('The PC did not write the categories.');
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
        const { hide, show } = visibilityChange(categories);
        const toHide = hide.map((c) => c.id);
        const toShow = show.map((c) => c.id);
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
            this.supportsVisibility() &&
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

    cancel(): void {
        this.dialogRef.close(false);
    }
}
