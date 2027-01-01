import { NgComponentOutlet, NgTemplateOutlet } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    effect,
    ElementRef,
    inject,
    OnDestroy,
    OnInit,
    signal,
    untracked,
    viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs/operators';
import { MatButtonModule } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import type { CoverSize, KeptTabPage } from '@iptvnator/shared/interfaces';
import {
    GridListComponent,
    InfiniteScrollDirective,
    PlaylistErrorViewComponent,
} from '@iptvnator/portal/shared/ui';
import {
    CATALOG_LIST_SEARCH,
    PortalCatalogFacade,
    PORTAL_CATALOG_DETAIL_COMPONENT,
    PORTAL_CATALOG_FACADE,
    STALKER_SIMILAR_FRAGMENT,
    PortalCatalogSortMode,
    withDownloadOnArrival,
} from '@iptvnator/portal/shared/util';
import { phoneUpright } from '@iptvnator/ui/components';
import {
    CATALOG_SORT_OPTIONS,
    type CatalogSortOption,
    catalogSortSelectLabelKey,
} from './catalog-sort-options';

import { CATALOG_PAGE_PARTS } from './catalog-page-parts';
import { createCatalogWatchFilter } from './catalog-watch-filter';
import { createCatalogPositionsLoad } from './catalog-positions-load';
import { createCatalogItemSubtitle } from './catalog-item-subtitle';
import { createCatalogItemsWithProgress } from './catalog-items-with-progress';
import { createCatalogPageEntrance } from './catalog-page-entrance';
import { createCatalogReturnFocus } from './catalog-return-focus';
import { createCatalogTopTitleReturn } from './catalog-top-title-return';
import { createStalkerCatalogHandoff } from './stalker-catalog-handoff';
import { createCategoryContentShowcase } from './category-content-showcase';
import { createCatalogShowcaseToolbar } from './catalog-showcase-toolbar';
import { createCatalogPhoneRefinements } from './catalog-phone-refinements';
import { createCatalogPhoneSheets } from './catalog-phone-sheets';
import { type CategoryContentItem } from './category-content-item';
import { createCatalogListPlace } from './catalog-list-place';
import { createCatalogListBack } from './catalog-list-back';
import { keepCatalogPlaceUnderNotice } from './catalog-notice-place';

@Component({
    selector: 'app-category-content-view',
    templateUrl: './category-content-view.component.html',
    styleUrls: [
        './category-content-view.component.scss',
        // The old Aurora's page, apart: a component's sheet holds 15kB.
        './category-showcase.scss',
        // A phone held upright (T-CATALOGUE-B), after the PC's.
        './category-showcase-phone.scss',
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        CATALOG_PAGE_PARTS,
        GridListComponent,
        InfiniteScrollDirective,
        MatButtonModule,
        MatIcon,
        MatTooltip,
        NgComponentOutlet,
        NgTemplateOutlet,
        PlaylistErrorViewComponent,
        TranslatePipe,
    ],
    host: {
        // The old page's entrance, once a visit (`catalog-page-entrance.ts`).
        '[class.catalog-page-entrance]': 'entrance',
    },
})
export class CategoryContentViewComponent
    implements OnInit, OnDestroy, KeptTabPage
{
    protected readonly entrance = createCatalogPageEntrance();
    private readonly activatedRoute = inject(ActivatedRoute);
    private readonly destroyRef = inject(DestroyRef);
    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
    private readonly gridList = viewChild(GridListComponent);
    private readonly router = inject(Router);
    private readonly focus = createCatalogReturnFocus(this.host.nativeElement);
    /** Protected: its « Sans doublons » (C61 2 B) is read by the template. */
    protected readonly catalog = inject(
        PORTAL_CATALOG_FACADE
    ) as PortalCatalogFacade<
        CategoryContentItem,
        CategoryContentItem,
        CategoryContentItem
    >;

    private readonly stalkerHandoff = createStalkerCatalogHandoff(
        this.catalog,
        this.host.nativeElement
    );

    readonly positionsLoad = createCatalogPositionsLoad(this.catalog);
    readonly watchFilter = createCatalogWatchFilter(
        this.catalog,
        this.host.nativeElement
    );
    readonly detailComponent = inject(PORTAL_CATALOG_DETAIL_COMPONENT);
    /**
     * The old « Rechercher dans cette liste… » (`films.md` § 2.2, C61 1 B):
     * on Xtream's Films and Series, where the bar now searches the whole
     * account; elsewhere the bar still filters the list, and there is none.
     */
    readonly listSearch =
        this.catalog.provider === 'xtream' ? inject(CATALOG_LIST_SEARCH) : null;
    readonly contentType = this.catalog.contentType;
    readonly selectedCategory = this.catalog.selectedCategory;
    readonly paginatedContent = this.catalog.paginatedContent;
    readonly selectedCategoryTitle = this.catalog.selectedCategoryTitle;
    readonly selectedItem = this.catalog.selectedItem;
    readonly contentSortMode = this.catalog.contentSortMode;
    readonly isPaginatedContentLoading = this.catalog.isPaginatedContentLoading;
    readonly infiniteHasMore = this.catalog.hasMore;
    readonly infiniteAppending = this.catalog.isAppending;
    readonly infiniteAppendError = this.catalog.appendError;
    readonly contentError = computed(
        () => this.catalog.contentError?.() ?? false
    );
    retryContent(): void {
        this.catalog.retryContent?.();
    }
    readonly categoryItemSubtitle = createCatalogItemSubtitle(
        this.catalog,
        this.watchFilter
    );
    readonly canSortContent = computed(() => this.contentSortMode() !== null);
    readonly supportsRatingSort = computed(
        () => this.catalog.supportsRatingSort === true
    );
    // Affiner is gone (C170 a, Hugo, 28 Nov 2026 at 21:44), with its minimum
    // rating and its « Hide watched movies »: the sort list and the watch
    // status beside it (`#sortLists`) are the page's only refinements.
    readonly sortOptions = computed(() =>
        CATALOG_SORT_OPTIONS.filter(
            (option) => !option.byRating || this.supportsRatingSort()
        )
    );
    /** The drop-down's sort names: Series' agree with « séries » (T7b). */
    selectLabelKey(option: CatalogSortOption): string {
        return catalogSortSelectLabelKey(option, this.contentType());
    }
    /** The term in the address, written once the typing pauses. */
    private readonly routeTerm = toSignal(
        this.activatedRoute.queryParamMap.pipe(map((p) => p.get('q') ?? '')),
        { initialValue: '' }
    );
    /**
     * The term the list is filtered by. Xtream's follows each letter: read
     * from the address, the showcase stayed 0.3 s over the filtered list,
     * then the page jumped (3R-FILTRE-LISTE-ATTEND-FIN-DE-FRAPPE-F4).
     */
    readonly searchTerm = computed(
        () => this.catalog.searchQuery?.() ?? this.routeTerm()
    );
    readonly selectedDetailComponent = computed(() =>
        this.selectedItem() ? this.detailComponent : null
    );
    readonly detailComponentInputs = this.stalkerHandoff.detailInputs;
    readonly contentWithProgress = createCatalogItemsWithProgress(
        this.paginatedContent,
        (item: CategoryContentItem) => this.catalog.getItemProgress(item)
    );
    readonly showcaseLead = viewChild<ElementRef<HTMLElement>>('showcaseLead');
    readonly titleBarMark = viewChild<ElementRef<HTMLElement>>('titleBarMark');
    /** The old Aurora's Films page, its showcase heading the grid. */
    readonly showcase = createCategoryContentShowcase(this.catalog, this);
    /**
     * The size pill (C123 2, Hugo, 24 Nov 2026: « deux oui »): the title at
     * the top stays there once the cards take their new size. The size
     * already set changes nothing, and moves nothing.
     */
    setCoverSize(size: CoverSize): void {
        if (this.showcase.coverSizes.current() === size) return;
        const change = () => this.showcase.coverSizes.set(size);
        const grid = this.gridList();
        if (grid) grid.topTitle.keep(change);
        else change();
    }
    /** The film rows of the card menu (C75 A), where the facade has them. */
    protected readonly cardActions = this.catalog.createCardActions?.() ?? null;
    /**
     * A phone held upright: a long press shows « VU »'s hint and opens the
     * card's menu at once, so the hint names no right click there.
     */
    readonly phone = phoneUpright();
    /** Its toolbar, the old one's controls (T7a F4). */
    readonly toolbar = createCatalogShowcaseToolbar({
        subtitle: this.categoryItemSubtitle,
        contentSortMode: this.contentSortMode,
        setContentSortMode: (mode) => this.setContentSortMode(mode),
    });
    /** The sort and the watch status as pills and sheets on a phone. */
    readonly phoneSheets = createCatalogPhoneSheets({
        contentType: this.contentType,
        sortOptions: this.sortOptions,
        contentSortMode: this.contentSortMode,
        setContentSortMode: (mode) => this.setContentSortMode(mode),
        watch: this.watchFilter,
    });
    /**
     * Identity of the rendered list. A change means the grid shows a
     * different result set: the scroll resets to the top and the infinite
     * scroll directive gets a fresh auto-fill budget. Appends keep the key
     * stable, so they never scroll.
     */
    readonly gridResetKey = computed(() => {
        const category = this.selectedCategory();
        const categoryId = category?.category_id ?? category?.id ?? '';
        return [
            this.contentType() ?? '',
            String(categoryId),
            this.searchTerm(),
            this.contentSortMode() ?? '',
            this.watchFilter.value() ?? '',
            this.catalog.platforms?.chosen()?.key ?? '',
        ].join('|');
    });
    /** The list on show, on its account: what outlives the page is kept by it. */
    private readonly listKey = () =>
        `${this.catalog.playlist()?.id ?? ''}|${this.gridResetKey()}`;
    /** Where the list stands in the grid, a new one under the filters (4-11). */
    private readonly listPlace = createCatalogListPlace(
        () => this.gridList(),
        () => this.gridResetKey(),
        this.listKey
    );
    /** Back on the page: the list at its place from its first image. */
    private readonly bringListBack = createCatalogListBack();
    private hasAttemptedScrollRestore = false;
    /** Out of the document, kept for its way back (`routeAside`). */
    private aside = false;
    /** Counts the times this very page came back. */
    private readonly backs = signal(0);
    /** Back, its grid would return by itself to a place no longer its list's. */
    private oldPlace = false;
    /** The title at the top, past the page (4-12-RETOUR-REGLAGES-F4). */
    private readonly topTitles = createCatalogTopTitleReturn(
        () => this.gridList(),
        this.listKey,
        this.catalog
    );
    /** Closed by Android, the phone app opens the list as narrowed as it was. */
    private readonly phoneRefinements = createCatalogPhoneRefinements(
        this.catalog,
        () => this.aside
    );
    private readonly routeCategory = signal<{ id: string | null } | null>(null);
    private initializedRoute: {
        category: { id: string | null };
        playlistId: string | null;
        relatedEntry: string | null;
    } | null = null;

    constructor() {
        keepCatalogPlaceUnderNotice(() => this.gridList());
        effect(() => {
            const category = this.routeCategory();
            if (!category || this.catalog.routeReady?.() === false) {
                return;
            }
            const playlistId = this.catalog.playlist()?.id ?? null;
            const navigation =
                this.catalog.provider === 'stalker'
                    ? this.router.lastSuccessfulNavigation?.()
                    : null;
            const fragment = navigation?.finalUrl?.fragment;
            const relatedEntry = fragment?.startsWith(STALKER_SIMILAR_FRAGMENT)
                ? fragment
                : null;
            const sameCategory =
                this.initializedRoute?.category === category &&
                this.initializedRoute.playlistId === playlistId;
            // A related detail can be a new history entry in the same category.
            if (
                sameCategory &&
                this.initializedRoute?.relatedEntry === relatedEntry
            ) {
                return;
            }
            this.initializedRoute = { category, playlistId, relatedEntry };
            untracked(() => {
                this.stalkerHandoff.reset();
                if (sameCategory) {
                    this.catalog.clearSelectedItem();
                } else {
                    this.catalog.initialize(category.id);
                    this.phoneRefinements.listOpened();
                    this.catalog.setSearchQuery?.(this.routeTerm());
                }
                this.stalkerHandoff.open(
                    relatedEntry !== null,
                    navigation?.trigger === 'popstate'
                );
            });
        });

        effect(() => {
            this.backs();
            this.listPlace.show(this.gridResetKey());
        });

        // One-shot scroll restore after a detail round-trip: once the list is
        // rendered (not loading, no detail overlay), ask the facade for a
        // saved position matching the current selection. An open detail
        // re-arms the shot — Stalker details render inline in THIS instance,
        // so closing one must restore just like a route round-trip does.
        effect(() => {
            this.backs();
            if (this.selectedItem()) {
                this.hasAttemptedScrollRestore = false;
                return;
            }

            this.focus.recordReturnTrigger();
            if (
                this.hasAttemptedScrollRestore ||
                this.isPaginatedContentLoading() ||
                this.watchFilter.blocked()
            ) {
                return;
            }

            this.hasAttemptedScrollRestore = true;
            const { oldPlace } = this;
            this.oldPlace = false;
            const scrollTop =
                this.catalog.consumeSavedScrollPosition?.() ??
                (oldPlace ? 0 : null);
            const unplaced = untracked(() => this.listPlace.takeUnplaced());
            if ((scrollTop ?? 0) <= 0 && !oldPlace && !this.focus.pending()) {
                return;
            }

            const putBack = untracked(() =>
                scrollTop === null ? null : this.topTitles.back(scrollTop)
            );
            this.bringListBack({
                place: () => {
                    putBack?.();
                    if (putBack && unplaced) this.listPlace.placeNew();
                },
                settle: () => {
                    // The title at the top is kept, not the focused card.
                    // Its focus ring drawn (back by the keyboard), that
                    // card is brought whole into the view; back by the
                    // mouse, no ring: the title stays at its very place.
                    const card = this.focus.restore();
                    if (card?.matches(':focus-visible')) {
                        this.gridList()?.revealCard(card);
                    }
                },
            });
        });
    }

    setContentSortMode(mode: PortalCatalogSortMode): void {
        this.catalog.setContentSortMode(mode);
    }

    /** A keystroke in the list's field, or Escape clearing it. */
    onListSearchInput(event: Event): void {
        const field = event.target as HTMLInputElement | null;
        this.listSearch?.input(field?.value ?? '');
    }

    ngOnInit(): void {
        this.activatedRoute.paramMap
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((params) => {
                this.routeCategory.set({ id: params.get('categoryId') });
            });

        this.activatedRoute.queryParamMap
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((params) => {
                // The shell gives a list with its own field its term, the
                // address's included: `am` landing once `ame` is typed would
                // take the last letter back.
                if (!this.listSearch) {
                    this.catalog.setSearchQuery?.(params.get('q') ?? '');
                }

                // A search change resets the list in the facade; only a stale
                // `?page=` from a legacy deep link needs cleaning up here.
                if (params.has('page')) this.clearPageQueryParam();
            });
    }

    /**
     * 5-TEL-ONGLETS-LENTS-F5: on a phone, the router keeps this page as it is
     * left, for a sheet or another tab, and puts the very same back.
     */
    routeAside(): void {
        this.notePlace();
        this.aside = true;
        // Put back in the document, it would come in again.
        this.host.nativeElement.classList.remove('catalog-page-entrance');
        this.showcase.leaveFrame();
    }

    /** Shown again as it was; what a page made anew reads, it reads again. */
    routeBack(): void {
        this.aside = false;
        this.showcase.takeFrame();
        // At its first check, as a page made anew: now, the store is still on
        // the section the reader comes from.
        this.routeCategory.update((category) => category && { ...category });
        this.oldPlace = this.listPlace.reopen();
        this.hasAttemptedScrollRestore = false;
        this.backs.update((count) => count + 1);
    }

    ngOnDestroy(): void {
        // Kept, its place is noted already; it reads 0 by now.
        if (!this.aside) this.notePlace();
    }

    private notePlace(): void {
        // Leaving the list without opening a detail (e.g. switching portal
        // tabs) still snapshots the spot; the facade validates the selection
        // before ever restoring it. A card just opened (a film's sheet
        // selects its item only later) keeps the offset saved with it.
        if (!this.selectedItem() && !this.topTitles.heldForDetail()) {
            const scrollTop = this.listPlace.leave();
            if (scrollTop !== null)
                this.catalog.saveScrollPosition?.(scrollTop);
        }
    }

    onLoadMore(): void {
        if (!this.watchFilter.blocked()) this.catalog.loadMore();
    }

    onRetryAppend(): void {
        if (!this.watchFilter.blocked()) this.catalog.retryAppend();
    }

    onItemClick(
        item: CategoryContentItem,
        state?: Record<string, unknown>
    ): void {
        this.focus.capture();
        // Snapshot the grid offset before the detail replaces the list.
        const grid = this.gridElement();
        if (grid) {
            this.catalog.saveScrollPosition?.(grid.scrollTop);
            this.topTitles.note(grid);
        }

        this.stalkerHandoff.reset();
        const navigation = this.catalog.selectItem(item);
        if (navigation?.length) {
            this.router.navigate(navigation, {
                relativeTo: this.activatedRoute,
                queryParamsHandling: 'preserve',
                ...(state ? { state } : {}),
            });
        }
    }

    /**
     * The card menu's « Télécharger » (C75 A): the film opens as a click
     * does, and its page starts its own download once — the Films showcase's
     * round does the same, and never downloads a film twice.
     */
    onCardDownload(item: CategoryContentItem): void {
        this.onItemClick(item, withDownloadOnArrival(undefined));
    }

    private gridElement(): HTMLElement | null {
        return this.host.nativeElement.querySelector(
            'app-grid-list'
        ) as HTMLElement | null;
    }

    private clearPageQueryParam(): void {
        void this.router.navigate([], {
            relativeTo: this.activatedRoute,
            queryParams: { page: null },
            queryParamsHandling: 'merge',
            replaceUrl: true,
        });
    }
}
