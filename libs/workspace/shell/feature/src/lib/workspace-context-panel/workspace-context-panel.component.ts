import { NgComponentOutlet } from '@angular/common';
import {
    Type,
    Component,
    computed,
    DestroyRef,
    effect,
    inject,
    input,
    output,
    signal,
    viewChild,
    ElementRef,
    ChangeDetectionStrategy,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconButton } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIcon } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltip } from '@angular/material/tooltip';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
    StalkerStore,
    asStalkerPortalError,
} from '@iptvnator/portal/stalker/data-access';
import {
    LiveLayoutSidebarStateService,
    PortalCategorySortMode,
    PortalCategorySortStateService,
    sortPortalCategoryItems,
} from '@iptvnator/portal/shared/util';
import {
    XTREAM_DATA_SOURCE,
    XtreamStore,
    isSunkLiveCategoryName,
    mostlySunkLiveCategoryIds,
    sinkStreamingPlatforms,
} from '@iptvnator/portal/xtream/data-access';
import { injectTranslationTick, SettingsStore } from '@iptvnator/services';
import {
    MenuItemRadioCheckDirective,
    MenuItemRadioDirective,
} from '@iptvnator/ui/components';
import { DIALOG_CLOSES_AT_ONCE } from '@iptvnator/ui/components/dialog-size';
import { WorkspaceContextCategoryViewComponent } from './components/workspace-context-category-view.component';
import { WorkspaceContextErrorViewComponent } from './components/workspace-context-error-view.component';
import { injectColumnLines } from './context-column-lines';
import {
    categoryListRequest,
    EveryXtreamCategoryService,
} from './every-xtream-category.service';
import { WORKSPACE_CATEGORY_SORT_OPTIONS } from './workspace-context-category-sort-options';
import {
    clearCategoryScope,
    hasActiveLiveCategoryRoute,
} from './workspace-context-panel-route.utils';
import {
    touchPhone,
    WorkspaceShellContextDrawerService,
} from '@iptvnator/workspace/shell/util';
import { foldSearchText } from '@iptvnator/shared/interfaces';
import { WorkspaceShellSearchSyncService } from '../workspace-shell/services/workspace-shell-search-sync.service';
import { formatLocalizedNumber } from '../workspace-shell/services/helpers/workspace-shell-import-labels';
import { xtreamFeature } from '../workspace-shell/warm-player-chunk';

/** The loading screen's counts, the phone's category page says them too. */
const PHONE_COUNT_KEY = 'WORKSPACE.SHELL.AURORA_LOADING';

type WorkspaceProvider = 'xtreams' | 'stalker' | 'playlists';

interface WorkspaceContextRoute {
    provider: WorkspaceProvider;
    playlistId: string;
}

interface XtreamCategoryLike {
    id?: number | string;
    category_id?: number | string;
}

interface WorkspaceCategoryLike {
    readonly category_id?: string | number;
    readonly category_name?: string;
    readonly id?: string | number;
    readonly labelKey?: string;
    readonly name?: string;
}

@Component({
    selector: 'app-workspace-context-panel',
    imports: [
        MatIconButton,
        MatIcon,
        MatMenuModule,
        MatTooltip,
        MenuItemRadioCheckDirective,
        MenuItemRadioDirective,
        NgComponentOutlet,
        TranslatePipe,
        WorkspaceContextCategoryViewComponent,
        WorkspaceContextErrorViewComponent,
    ],
    templateUrl: './workspace-context-panel.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
    styleUrls: [
        './workspace-context-panel.component.scss',
        // The phone's category page (T-CATEGORIES), after the PC's.
        './workspace-context-panel-phone.scss',
    ],
})
export class WorkspaceContextPanelComponent {
    private readonly router = inject(Router);
    private readonly xtreamStore = inject(XtreamStore);
    private readonly stalkerStore = inject(StalkerStore);
    private readonly searchSync = inject(WorkspaceShellSearchSyncService);
    private readonly dialog = inject(MatDialog);
    private readonly destroyRef = inject(DestroyRef);
    private readonly translate = inject(TranslateService);
    /**
     * Computeds below that call `translate.instant` (or filter by a
     * translated label) read this, so a runtime language switch re-runs them
     * instead of keeping the text of the language they first ran in.
     */
    private readonly languageTick = injectTranslationTick();
    // Root-provided; optional keeps standalone unit tests light. Only relevant
    // when the panel renders as the phone drawer. Some selections here (e.g.
    // Stalker ITV) update the store without navigating, so the drawer's
    // NavigationEnd auto-close never fires for them.
    private readonly contextDrawer = inject(
        WorkspaceShellContextDrawerService,
        {
            optional: true,
        }
    );
    private readonly liveSidebarState = inject(LiveLayoutSidebarStateService);

    readonly context = input.required<WorkspaceContextRoute>();
    readonly section = input.required<string>();
    /**
     * `sidebar` is the in-flow shell rail and offers the "hide categories"
     * chevron on live sections; `popover` is the same panel stamped into the
     * live categories dropdown while that rail is folded, where the chevron
     * would be meaningless (the popover's own footer restores the rail).
     */
    readonly presentation = input<'sidebar' | 'popover'>('sidebar');
    /**
     * Films' showcase (T7a F3): the old Aurora's column (films.md § 2.4) —
     * its filter field always open, "All" first, the categories without
     * their counts. The sort and manage actions stay, beside the field.
     */
    readonly showcase = input(false);
    /**
     * A phone held upright (`TOUCH_PHONE_MEDIA`), followed as it turns: there
     * the showcase's toolbar hides « Catégories », so the column keeps its
     * manage action.
     */
    readonly phone = touchPhone();
    /** A category was picked; the popover host closes on it. */
    readonly categorySelected = output<void>();

    readonly isLiveSection = computed(() => {
        const section = this.section();
        return (
            (this.context().provider === 'xtreams' && section === 'live') ||
            (this.context().provider === 'stalker' && section === 'itv')
        );
    });
    // Every live view carries its own way back (the channels header or the
    // all-items header). Not in the open phone drawer: its stylesheet ignores
    // the folded state, so the tap would change nothing visible while
    // persisting a preference that only bites once the window is wide again.
    // Nor on a blocked Xtream portal, whose error view has no way back and
    // keeps the rail unfolded (the fold would only apply after a retry).
    readonly canHideCategories = computed(
        () =>
            this.presentation() === 'sidebar' &&
            this.isLiveSection() &&
            !this.contextDrawer?.isOpen() &&
            !(
                this.context().provider === 'xtreams' &&
                this.xtreamStore.isContentBlocked()
            )
    );
    private readonly hideCategoriesButton = viewChild('hideCategoriesButton', {
        read: ElementRef<HTMLElement>,
    });
    private readonly firstHeaderAction = viewChild('firstHeaderAction', {
        read: ElementRef<HTMLElement>,
    });

    readonly isXtreamCategories = computed(
        () =>
            this.context().provider === 'xtreams' &&
            (this.section() === 'vod' ||
                this.section() === 'series' ||
                this.section() === 'live')
    );
    readonly isStalkerCategories = computed(
        () =>
            this.context().provider === 'stalker' &&
            (this.section() === 'vod' ||
                this.section() === 'series' ||
                this.section() === 'itv')
    );

    readonly xtreamCategories = this.xtreamStore.getCategoriesBySelectedType;
    readonly xtreamCategoryItemCounts = this.xtreamStore.getCategoryItemCounts;
    readonly xtreamSelectedCategoryId = this.xtreamStore.selectedCategoryId;
    readonly xtreamSelectedTypeContentState =
        this.xtreamStore.selectedTypeContentState;
    readonly xtreamSelectedTypeContentReady =
        this.xtreamStore.selectedTypeContentReady;
    readonly xtreamSelectedTypeCountsReady =
        this.xtreamStore.selectedTypeCountsReady;
    readonly isXtreamImporting = this.xtreamStore.isImporting;
    readonly xtreamImportPhase = this.xtreamStore.currentImportPhase;
    readonly isXtreamCategoryLoading = computed(
        () =>
            this.isXtreamCategories() &&
            this.xtreamStore.isLoadingCategories() &&
            this.xtreamCategories().length === 0
    );
    readonly isXtreamCategoryInteractionEnabled = computed(
        () =>
            !this.isXtreamCategoryLoading() &&
            this.xtreamSelectedTypeContentReady()
    );
    readonly xtreamCountDisplayMode = computed<'loading' | 'ready'>(() =>
        this.isXtreamCategoryInteractionEnabled() ? 'ready' : 'loading'
    );
    readonly canManageXtreamCategories = computed(
        () => this.isXtreamCategories() && this.xtreamSelectedTypeCountsReady()
    );
    // Optional: the specs that never open the showcase provide none.
    private readonly xtreamDataSource = inject(XTREAM_DATA_SOURCE, {
        optional: true,
    });
    private readonly everyXtreamCategory = inject(EveryXtreamCategoryService);
    private readonly settingsStore = inject(SettingsStore);
    /**
     * « ⊘ 12 d'une autre langue » is there, or about to: its height is kept
     * from the list's first picture, its file read after it the first time
     * (5-FILMS-1RE-OUVERTURE-LIGNE-PREVUE-F6). Asked as the line itself
     * asks: none with "French only" off.
     */
    readonly keepsForeignLine = this.everyXtreamCategory.keepsForeignPlace(
        () =>
            this.isXtreamCategories() &&
            this.xtreamDataSource &&
            this.settingsStore.showFrenchContentOnly?.() !== false
                ? categoryListRequest(this.context().playlistId, this.section())
                : null
    );
    /** That line and the notice of the French ones, in their own files. */
    readonly columnLines = injectColumnLines(() => this.isXtreamCategories());
    readonly lineInputs = computed(() => ({
        provider: this.context().provider,
        playlistId: this.context().playlistId,
        section: this.section(),
    }));
    private readonly chooseCategories = () => void this.openManageCategories();
    readonly foreignLineInputs = computed(() => ({
        ...this.lineInputs(),
        choose: this.chooseCategories,
    }));
    /** The showcase's read of every category, the masked ones too. */
    private readonly xtreamCategoryTotalRequest = computed(() =>
        this.showcase() && this.isXtreamCategories() && this.xtreamDataSource
            ? categoryListRequest(this.context().playlistId, this.section())
            : null
    );
    /**
     * What it gave last: the button counts them, and the manage dialog opens
     * on them (5-CATEGORIES-OUVRE-SUR-LA-LISTE-DEJA-LUE-F3) while the column
     * still shows the list they were read with, `shown`.
     */
    private readonly xtreamEveryCategory = computed(() => {
        const request = this.xtreamCategoryTotalRequest();
        return request && this.everyXtreamCategory.known(request.key);
    });
    /** The list this column has read itself: its total stays meanwhile. */
    private readonly xtreamListRead = signal<string | null>(null);
    /**
     * The old « Catégories (N) » (C69 A, Hugo 18 Nov 2026 at 14:00;
     * films.md § 2.2, item 4): the categories shown while some are masked —
     * hidden in the manage dialog, or of another language while "French
     * only" is on — and `null` while none is, or before the total is known.
     */
    readonly xtreamShownCategoryCount = computed(() => {
        const request = this.xtreamCategoryTotalRequest();
        const every = this.xtreamEveryCategory();
        const list = this.xtreamCategories();
        // Kept from another visit: only beside the list it was read with.
        if (
            !request ||
            (every &&
                every.shown !== list &&
                this.xtreamListRead() !== request.key)
        ) {
            return null;
        }
        const shown = list.filter(
            (category) => !this.isAllCategory(category)
        ).length;
        // Not read yet since the start: the last launch's total. It only says
        // that some are masked; the number is the list's own, once it is this
        // section's (the store learns the section after the page has opened).
        const total = every
            ? every.categories.length
            : shown > 0 &&
                this.xtreamStore.selectedContentType() === this.section()
              ? this.everyXtreamCategory.total(request.key)
              : null;
        return total !== null && total > shown ? shown : null;
    });
    readonly xtreamStatusText = computed(() => {
        this.languageTick();
        if (
            !this.isXtreamCategories() ||
            this.isXtreamCategoryLoading() ||
            !this.isXtreamImporting() ||
            this.xtreamSelectedTypeContentState() !== 'loading'
        ) {
            return '';
        }

        const syncLabel = this.translate.instant(
            this.getXtreamSyncLabelKey(this.section())
        );
        const phaseKey = this.getXtreamImportPhaseLabelKey(
            this.xtreamImportPhase()
        );
        const phaseLabel = phaseKey ? this.translate.instant(phaseKey) : '';

        return phaseLabel ? `${syncLabel} ${phaseLabel}` : syncLabel;
    });

    readonly stalkerCategories = this.stalkerStore.getCategoryResource;
    readonly stalkerSelectedCategoryId = this.stalkerStore.selectedCategoryId;
    readonly isStalkerCategoryLoading =
        this.stalkerStore.isCategoryResourceLoading;
    readonly isStalkerCategoryFailed =
        this.stalkerStore.isCategoryResourceFailed;
    /**
     * When category loading failed because the portal refused the session,
     * the portal's own explanation (msg/block_msg or the documented
     * plain-text failure body) replaces the generic hint; a login-required
     * refusal gets its own actionable text.
     */
    readonly stalkerCategoryErrorDescription = computed(() => {
        this.languageTick();
        const portalError = asStalkerPortalError(
            this.isStalkerCategoryFailed()
        );
        // Device conflicts are the exception to "the portal explains itself":
        // its own wording blames the hardware, so the actionable sentence
        // leads and the portal's text follows it.
        if (portalError?.kind === 'device-conflict') {
            const hint = this.translate.instant(
                'PORTALS.ERROR_VIEW.STALKER_DEVICE_CONFLICT'
            );
            return portalError.portalText
                ? `${hint} ${portalError.portalText}`
                : hint;
        }
        if (portalError?.portalText) {
            return portalError.portalText;
        }
        if (portalError?.kind === 'login-required') {
            return this.translate.instant(
                'PORTALS.ERROR_VIEW.STALKER_LOGIN_REQUIRED'
            );
        }
        return this.translate.instant(
            'WORKSPACE.CONTEXT.LOAD_CATEGORIES_ERROR_HINT'
        );
    });
    // Category count badges are only available for Stalker Live TV, where the
    // full channel list is cached — VOD/series still page lazily, so
    // their per-category totals are unknown.
    readonly stalkerCategoryItemCounts =
        this.stalkerStore.itvCategoryItemCounts;
    readonly stalkerShowCounts = computed(
        () =>
            this.isStalkerCategories() &&
            this.section() === 'itv' &&
            (this.stalkerStore.itvFullListActive() ||
                this.stalkerStore.itvFullListLoading())
    );
    readonly stalkerCountDisplayMode = computed<'loading' | 'ready'>(() =>
        this.stalkerStore.itvFullListActive() ? 'ready' : 'loading'
    );
    readonly skeletonRows = Array.from({ length: 14 }, (_, index) => index);
    readonly skeletonLabelWidths = [
        78, 66, 74, 59, 83, 69, 76, 62, 81, 64, 72, 67, 79, 61,
    ];

    readonly searchInput =
        viewChild<ElementRef<HTMLInputElement>>('searchInput');
    readonly isSearchOpen = signal(false);
    readonly categorySearchTerm = signal('');
    // Shared with the popover copy of this panel; see the service's note.
    private readonly categorySort = inject(PortalCategorySortStateService);
    readonly categorySortMode = this.categorySort.mode;
    readonly categorySortLabelKey = computed(() =>
        this.getCategorySortLabelKey(this.categorySortMode())
    );
    readonly categorySortOptions = WORKSPACE_CATEGORY_SORT_OPTIONS;
    readonly categorySortIcon = computed(
        () =>
            this.categorySortOptions.find(
                (option) => option.mode === this.categorySortMode()
            )?.icon ?? 'dns'
    );

    readonly canSearchCategories = computed(
        () =>
            (this.isXtreamCategories() && this.xtreamCategories().length > 0) ||
            (this.isStalkerCategories() && this.stalkerCategories().length > 0)
    );
    /** Search and sort show while the list loads (disabled) or has items. */
    readonly showCategoryListActions = computed(
        () =>
            this.canSearchCategories() ||
            this.isXtreamCategoryLoading() ||
            (this.isStalkerCategories() && this.isStalkerCategoryLoading())
    );

    readonly filteredXtreamCategories = computed(() => {
        this.languageTick();
        const cats = this.xtreamCategories();
        const term = foldSearchText(this.categorySearchTerm().trim());
        const filtered = term
            ? cats.filter((category) =>
                  foldSearchText(this.getCategoryLabel(category)).includes(term)
              )
            : cats;

        const sorted = sortPortalCategoryItems(
            filtered,
            this.categorySortMode(),
            (category) => this.getCategoryLabel(category),
            (category) => this.isAllCategory(category)
        );
        // Direct: the streaming platforms' categories go to the bottom (C84
        // A, Hugo 19 Nov 2026 at 17:50), as their channels in « Tout » — and
        // the 4K / 8K / UHD ones with them (Hugo, 27 Nov 2026 at 02:38), and
        // those most of whose channels go down there (C155 b2).
        const sinks = this.xtreamCategorySinks();
        return sinks ? [...sinkStreamingPlatforms(sorted, sinks)] : sorted;
    });

    /**
     * The column's categories as the Films page's pills on a phone held
     * upright (T-CATEGORIES-PASTILLES): in the column's order, without « Tout »
     * (the row has its own) nor the column's search, which filters it alone.
     */
    readonly xtreamCategoryPills = computed(() => {
        this.languageTick();
        const label = (category: WorkspaceCategoryLike) =>
            this.getCategoryLabel(category);
        const sorted = sortPortalCategoryItems(
            this.xtreamCategories().filter(
                (category) => !this.isAllCategory(category)
            ),
            this.categorySortMode(),
            label
        );
        const sinks = this.xtreamCategorySinks();
        return (
            sinks ? [...sinkStreamingPlatforms(sorted, sinks)] : sorted
        ).map((category: WorkspaceCategoryLike) => ({
            id: String(category.category_id ?? category.id),
            label: label(category),
        }));
    });

    /**
     * The phone's category page (T-CATEGORIES, its mock-up
     * `categories-tel.png`): « 25 catégories · 11 210 films » under its
     * title — the column's categories (the pills', the hidden ones left out)
     * and the sum of their counts, once they are counted. The loading
     * screen's words, in the language's number format.
     */
    readonly showcaseCountLine = computed(() => {
        this.languageTick();
        const pills = this.xtreamCategoryPills();
        const words = (key: string, n: number) =>
            this.translate.instant(
                `${PHONE_COUNT_KEY}.${key}_${n === 1 ? 'ONE' : 'MANY'}`,
                {
                    n: formatLocalizedNumber(
                        n,
                        this.translate.currentLang,
                        this.translate.defaultLang
                    ),
                }
            );
        const line = [words('CATEGORIES', pills.length)];
        if (this.xtreamCountDisplayMode() === 'ready') {
            const counts = this.xtreamCategoryItemCounts();
            const total = pills.reduce(
                (sum, pill) => sum + (counts.get(Number(pill.id)) ?? 0),
                0
            );
            line.push(
                words(
                    this.section() === 'series'
                        ? 'COUNT_SERIES'
                        : 'COUNT_MOVIES',
                    total
                )
            );
        }
        return line.join(' · ');
    });

    /**
     * Direct's categories that go down, by their name or because at least
     * 80 % of their channels go down in « Tout » (C155 b2, Hugo, 27 Nov 2026
     * at 12:45: « Le choix 155 10 etb2 »), counted once per channel list.
     */
    private readonly mostlySunkLiveCategories = computed(() =>
        this.section() === 'live'
            ? mostlySunkLiveCategoryIds(this.xtreamStore.liveStreams())
            : null
    );

    /**
     * Direct's grouped column sends the same categories to its bottom: those
     * without a group, and the groups made of them alone (Hugo, 27 Nov 2026
     * at 02:38: « tous les trucs 4K […] vont tout en bas »). `null` elsewhere:
     * Films and Series keep their column as it was.
     */
    readonly xtreamCategorySinks = computed(() => {
        const mostlySunk = this.mostlySunkLiveCategories();
        return mostlySunk
            ? (category: WorkspaceCategoryLike) =>
                  isSunkLiveCategoryName(this.getCategoryLabel(category)) ||
                  mostlySunk.has(Number(category.category_id ?? category.id))
            : null;
    });

    readonly filteredStalkerCategories = computed(() => {
        this.languageTick();
        const cats = this.stalkerCategories();
        const term = foldSearchText(this.categorySearchTerm().trim());
        const filtered = term
            ? cats.filter((category) =>
                  foldSearchText(this.getCategoryLabel(category)).includes(term)
              )
            : cats;

        return sortPortalCategoryItems(
            filtered,
            this.categorySortMode(),
            (category) => this.getCategoryLabel(category),
            (category) => this.isAllCategory(category)
        );
    });

    readonly title = computed(() => {
        if (this.isXtreamCategories()) {
            if (this.section() === 'vod') {
                return 'WORKSPACE.CONTEXT.MOVIE_CATEGORIES';
            }
            if (this.section() === 'series') {
                return 'WORKSPACE.CONTEXT.SERIES_CATEGORIES';
            }
            return 'WORKSPACE.CONTEXT.LIVE_CATEGORIES';
        }

        if (this.isStalkerCategories()) {
            if (this.section() === 'vod') {
                return 'WORKSPACE.CONTEXT.MOVIE_CATEGORIES';
            }
            if (this.section() === 'series') {
                return 'WORKSPACE.CONTEXT.SERIES_CATEGORIES';
            }
            return 'WORKSPACE.CONTEXT.LIVE_CATEGORIES';
        }

        return 'WORKSPACE.CONTEXT.CATEGORIES';
    });

    constructor() {
        // Read again whenever what shows changes (the manage dialog saved,
        // a refresh brought new categories); the last total stays meanwhile,
        // so « Catégories (N) » never blinks off between the two reads.
        // Not before the column and the section have loaded, nor in the turn
        // that renders the first page (R6, 18 Nov 2026): opening Films read
        // it twice before its first page, for the empty list then the loaded
        // one; the button lights a turn later.
        effect((onCleanup) => {
            const request = this.xtreamCategoryTotalRequest();
            const shown = this.xtreamCategories();
            if (
                !request ||
                this.xtreamStore.isLoadingCategories() ||
                !this.xtreamSelectedTypeContentReady()
            ) {
                return;
            }
            let current = true;
            const later = setTimeout(() =>
                this.everyXtreamCategory.read(request, shown).then(
                    () => {
                        if (current) this.xtreamListRead.set(request.key);
                    },
                    // Unread, the button stays as it was, unlit.
                    () => undefined
                )
            );
            onCleanup(() => {
                current = false;
                clearTimeout(later);
            });
        });
        effect(() => {
            if (this.isSearchOpen()) {
                queueMicrotask(() => {
                    this.searchInput()?.nativeElement.focus();
                });
            }
        });
    }

    /**
     * The control the shell sidebar hands focus to once this rail has
     * unfolded (the button the user activated to bring it back is gone by
     * then): the hide chevron when it is offered, else the first header
     * action. `null` while neither is usable — categories still loading
     * (the action is rendered but disabled), or a failed Stalker load — and
     * the sidebar falls back to the rail itself.
     */
    focusTarget(): HTMLElement | null {
        const firstAction = this.firstHeaderAction()?.nativeElement;
        return (
            this.hideCategoriesButton()?.nativeElement ??
            (firstAction && !firstAction.hasAttribute('disabled')
                ? firstAction
                : null)
        );
    }

    toggleCategorySearch(): void {
        const opening = !this.isSearchOpen();
        this.isSearchOpen.set(opening);
        if (!opening) {
            this.categorySearchTerm.set('');
        }
    }

    onSearchInput(event: Event): void {
        const value = (event.target as HTMLInputElement).value;
        this.categorySearchTerm.set(value);
    }

    clearCategorySearch(): void {
        this.categorySearchTerm.set('');
        this.searchInput()?.nativeElement.focus();
    }

    setCategorySortMode(mode: PortalCategorySortMode): void {
        this.categorySort.setMode(mode);
    }

    /** The dynamic import; a field so specs can substitute it. */
    loadXtreamCategoryDialog = (): Promise<Type<unknown>> =>
        xtreamFeature().then(
            (module) => module.CategoryManagementDialogComponent
        );

    /** What the manage dialog draws at once; null, and it reads first. */
    private knownXtreamCategories() {
        const every = this.xtreamEveryCategory();
        const shown = this.xtreamCategories();
        if (!every || every.shown !== shown) return null;
        return {
            categories: every.categories,
            shown: new Set(
                shown.map((category) =>
                    Number(category.category_id ?? category.id)
                )
            ),
        };
    }

    async openManageCategories(): Promise<void> {
        if (!this.canManageXtreamCategories()) {
            return;
        }
        // Captured before the await (the dialog loads lazily) and re-checked
        // after it: the dialog saves visibility for the playlist it was
        // opened for, which must still be the one on screen.
        const context = this.context();
        const section = this.section();
        const list = this.xtreamCategoryTotalRequest();
        const unchanged = (): boolean =>
            this.context().playlistId === context.playlistId &&
            this.context().provider === context.provider &&
            this.section() === section &&
            this.canManageXtreamCategories();
        const contentType =
            section === 'series'
                ? 'series'
                : section === 'live'
                  ? 'live'
                  : 'vod';
        const request = categoryListRequest(context.playlistId, section);
        const [dialogComponent, phoneList] = await Promise.all([
            this.loadXtreamCategoryDialog(),
            request && this.everyXtreamCategory.phoneList(request),
        ]);
        if (!unchanged()) {
            return;
        }
        const dialogRef = this.dialog.open(dialogComponent, {
            ...DIALOG_CLOSES_AT_ONCE,
            data: {
                playlistId: context.playlistId,
                contentType,
                itemCounts: this.xtreamStore.getCategoryItemCounts(),
                known: this.knownXtreamCategories(),
                phoneList,
            },
            // The old `.modalBox` (films.md § 5.5).
            width: '480px',
            maxWidth: '92vw',
            maxHeight: '82vh',
            panelClass: 'category-management-panel',
        });
        dialogRef
            .afterClosed()
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((result) => {
                if (result) {
                    // Saved: the list kept is the one before.
                    if (list) this.everyXtreamCategory.changed(list.key);
                    this.xtreamStore.reloadCategories();
                }
            });
    }

    hideCategories(): void {
        this.liveSidebarState.hideCategories('portal');
    }

    /** The showcase's "All": the same as clicking the chosen category again. */
    /** The phone's category page goes back to the page under it (‹). */
    closeCategoryPage(): void {
        this.contextDrawer?.close();
    }

    showAllCategories(): void {
        const chosen = this.xtreamSelectedCategoryId();
        if (chosen !== null && chosen !== undefined) {
            this.onXtreamCategoryClicked({ category_id: chosen });
        }
    }

    onXtreamCategoryClicked(category: XtreamCategoryLike): void {
        if (!this.isXtreamCategoryInteractionEnabled()) {
            return;
        }

        const context = this.context();
        const section = this.section();
        const rawCategoryId = category.category_id ?? category.id;
        if (rawCategoryId === undefined || rawCategoryId === null) {
            return;
        }
        const numericCategoryId = Number(rawCategoryId);
        if (Number.isNaN(numericCategoryId)) {
            return;
        }
        const categoryId = numericCategoryId;
        this.contextDrawer?.close();
        this.categorySelected.emit();

        const currentSelectedId = this.xtreamSelectedCategoryId();
        if (
            currentSelectedId !== null &&
            Number(currentSelectedId) === categoryId
        ) {
            clearCategoryScope({
                router: this.router,
                provider: 'xtreams',
                store: this.xtreamStore,
                playlistId: context.playlistId,
                section,
                searchQuery: this.searchSync.searchQuery(),
            });
            return;
        }

        if (section === 'live') {
            this.xtreamStore.setSelectedCategory(categoryId);
            const liveRouteHasCategory = hasActiveLiveCategoryRoute(
                this.router.routerState.snapshot.root
            );
            if (liveRouteHasCategory) {
                void this.router.navigate(
                    [
                        '/workspace',
                        'xtreams',
                        context.playlistId,
                        'live',
                        categoryId,
                    ],
                    {
                        queryParamsHandling: 'preserve',
                        replaceUrl: true,
                    }
                );
            }
            return;
        }

        this.xtreamStore.setSelectedItem(null);
        this.xtreamStore.setSelectedCategory(categoryId);
        this.router.navigate([
            '/workspace',
            'xtreams',
            context.playlistId,
            section,
            categoryId,
        ]);
    }

    onStalkerCategoryClicked(item: { category_id?: string | number }): void {
        const context = this.context();
        const section = this.section();
        const categoryId = String(item.category_id ?? '*');

        this.contextDrawer?.close();
        this.categorySelected.emit();

        const currentSelectedId = this.stalkerSelectedCategoryId();
        if (
            currentSelectedId &&
            currentSelectedId !== '*' &&
            currentSelectedId === categoryId
        ) {
            clearCategoryScope({
                router: this.router,
                provider: 'stalker',
                store: this.stalkerStore,
                playlistId: context.playlistId,
                section,
                searchQuery: this.searchSync.searchQuery(),
            });
            return;
        }

        // A new category already restarts at page 0 inside the store. The
        // category on screen keeps its loaded pages: re-clicking "All
        // categories" used to refetch page 1 and rebuild the whole grid.
        this.stalkerStore.setSelectedCategory(categoryId);

        if (section === 'itv') {
            // Live TV: the category only re-filters the channel
            // sidebar, the selected channel keeps playing (Xtream parity,
            // #936). The live layout gates its player on `selectedItem`, so
            // clearing it here would tear the player down for a channel the
            // user never switched away from.
            return;
        }

        this.stalkerStore.clearSelectedItem();

        if (categoryId === '*') {
            this.router.navigate([
                '/workspace',
                'stalker',
                context.playlistId,
                section,
            ]);
            return;
        }

        this.router.navigate([
            '/workspace',
            'stalker',
            context.playlistId,
            section,
            categoryId,
        ]);
    }

    private getXtreamSyncLabelKey(section: string): string {
        switch (section) {
            case 'live':
                return 'WORKSPACE.CONTEXT.XTREAM_SYNCING_LIVE';
            case 'series':
                return 'WORKSPACE.CONTEXT.XTREAM_SYNCING_SERIES';
            case 'vod':
            default:
                return 'WORKSPACE.CONTEXT.XTREAM_SYNCING_MOVIES';
        }
    }

    private getXtreamImportPhaseLabelKey(phase: string | null): string {
        switch (phase) {
            case 'loading-cached':
                return 'WORKSPACE.SHELL.XTREAM_IMPORT_LOADING_CACHED';
            case 'preparing-content':
                return 'WORKSPACE.SHELL.XTREAM_IMPORT_PREPARING';
            case 'loading-categories':
            case 'loading-live':
            case 'loading-movies':
            case 'loading-series':
                return 'WORKSPACE.SHELL.XTREAM_IMPORT_LOADING';
            case 'saving-categories':
            case 'saving-content':
                return 'WORKSPACE.SHELL.XTREAM_IMPORT_SAVING';
            case 'restoring-favorites':
                return 'WORKSPACE.SHELL.XTREAM_IMPORT_RESTORING_FAVORITES';
            case 'restoring-recently-viewed':
                return 'WORKSPACE.SHELL.XTREAM_IMPORT_RESTORING_RECENT';
            default:
                return '';
        }
    }

    private getCategorySortLabelKey(mode: PortalCategorySortMode): string {
        switch (mode) {
            case 'name-asc':
                return 'WORKSPACE.SORT_NAME_ASC';
            case 'name-desc':
                return 'WORKSPACE.SORT_NAME_DESC';
            case 'server':
            default:
                return 'WORKSPACE.SORT_SERVER';
        }
    }

    /** The label the rail shows, so the search filters what is on screen. */
    private getCategoryLabel(category: WorkspaceCategoryLike): string {
        if (category.labelKey) {
            return this.translate.instant(category.labelKey);
        }
        return category.category_name ?? category.name ?? '';
    }

    private isAllCategory(category: WorkspaceCategoryLike): boolean {
        return String(category.category_id ?? category.id) === '*';
    }
}
