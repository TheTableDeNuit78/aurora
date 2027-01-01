import {
    afterNextRender,
    AfterViewInit,
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    ElementRef,
    inject,
    Injector,
    signal,
    untracked,
    viewChild,
} from '@angular/core';
import { NgComponentOutlet, NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatIcon } from '@angular/material/icon';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { Store } from '@ngrx/store';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import {
    DownloadsService,
    HeardFrenchTitles,
    keptImage,
    onContentLanguageChange,
    RuntimeCapabilitiesService,
    SettingsStore,
    type SettledDownload,
} from '@iptvnator/services';
import {
    buildCollectionDetailNavigation,
    buildCollectionPortalNavigation,
    ContentCardComponent,
} from '@iptvnator/portal/shared/ui';
import { SearchLayoutComponent } from '@iptvnator/portal/shared/ui';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import {
    buildXtreamNavigationTarget,
    CATALOG_LIST_SEARCH,
    injectAccountSearchStart,
    PORTAL_SHEET_PREFETCH,
    queryParamSignal,
    type UnifiedCollectionItem,
    workspacePortalCommands,
} from '@iptvnator/portal/shared/util';
import { createLogger } from '@iptvnator/portal/shared/util';
import {
    injectLiveSectionTitlesShown,
    isLiveSectionTitle,
    SEARCH_EXCLUDE_HIDDEN_KEY,
    SearchFilters,
    tickedTypes,
    withoutTitlesHiddenByHand,
} from '@iptvnator/portal/xtream/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { ContentType } from '@iptvnator/portal/xtream/data-access';
import { CastCrewRowComponent } from '@iptvnator/ui/components';
import {
    GLOBAL_SEARCH_MIN_LENGTH,
    withoutForeignLanguageTitles,
} from '@iptvnator/shared/interfaces';
import { phoneUpright } from '@iptvnator/ui/components';

import { type SearchCard, type SearchExtraCard } from './search-card';
import {
    FIRST_DRAWN_ON_PHONE,
    IN_PORTAL_RESULTS_CHUNK,
    injectDrawnResults,
    injectPicturedTitles,
    injectTypedByLetter,
    onFirstDrawn,
} from './search-drawn-results';
import { injectHeldAnswer, withoutUntickedTypes } from './search-held-answer';
import { orderedForPhone, searchPhoneGroups } from './search-phone';
import { injectSearchOnTv } from './search-on-tv';
import { injectSearchOriginRows } from './search-origin-rows';
import { injectSearchPeople } from './search-people';
import { SearchWaitComponent } from './search-wait.component';

import {
    accountKindLabel,
    accountName,
    accountOpenCommands,
    matchingAccounts,
    type DownloadedSeriesMatch,
    downloadedSeriesCommands,
    matchingCollectionItems,
    matchingDownloadedFiles,
    matchingDownloadedSeries,
    parseSearchOrigin,
    type SearchListRow,
    type SearchOrigin,
} from './search-extra-groups';

/**
 * C200: a group the account's search adds next to Direct, Films and Séries —
 * the downloaded files always, and the page it was opened from first.
 */
export interface SearchExtraGroup {
    readonly kind: 'downloads' | 'favorites' | 'recent' | 'sources';
    readonly titleKey: string;
    /** Opened from its page: shown before the catalog's results. */
    readonly leads: boolean;
    /** Posters (downloads, favorites, history)… */
    readonly cards: readonly SearchExtraCard[];
    /** …or lines (settings, accounts). */
    readonly rows: readonly SearchListRow[];
}

const GROUP_TITLE_KEYS: Record<SearchExtraGroup['kind'], string> = {
    downloads: 'PORTALS.SEARCH_VIEW.GROUP_DOWNLOADS',
    favorites: 'PORTALS.SEARCH_VIEW.GROUP_FAVORITES',
    recent: 'PORTALS.SEARCH_VIEW.GROUP_RECENT',
    sources: 'PORTALS.SEARCH_VIEW.GROUP_SOURCES',
};

/**
 * The account's search: the loupe's page, `/workspace/xtreams/<id>/search`.
 * The global search it also served left the app (R3, C215 a, Hugo, 29 Nov
 * 2026 at 20:42: « je veux complètement qu'ils disparaissent » ; 20:48:
 * effacé, code compris): an old `isGlobalSearch` in a route's data changes
 * nothing.
 */
@Component({
    selector: 'app-search-results',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        CastCrewRowComponent,
        ContentCardComponent,
        FormsModule,
        MatCheckboxModule,
        MatIcon,
        NgComponentOutlet,
        NgTemplateOutlet,
        SearchLayoutComponent,
        SearchWaitComponent,
        TranslatePipe,
    ],
    providers: [],
    templateUrl: './search-results.component.html',
    // The phone held upright's sheet, after the PC's, which stays as it is.
    styleUrls: [
        './search-results.component.scss',
        './search-results-phone.scss',
    ],
})
export class SearchResultsComponent implements AfterViewInit {
    readonly xtreamStore = inject(XtreamStore);
    readonly router = inject(Router);
    readonly activatedRoute = inject(ActivatedRoute);
    private readonly backNavigation = inject(WorkspaceBackNavigationService);
    private readonly sheetPrefetch = inject(PORTAL_SHEET_PREFETCH, {
        optional: true,
    });
    private readonly logger = createLogger('XtreamSearchResults');
    readonly routeSearchTerm = queryParamSignal(
        this.activatedRoute,
        'q',
        (value) => (value ?? '').trim()
    );

    /** Search term from store */
    readonly searchTerm = this.xtreamStore.searchTerm;

    /** Search filters from store */
    readonly filters = this.xtreamStore.searchFilters;

    /** A term shorter than this searches nothing: « M6 » does (idea 117). */
    readonly minSearchLength = GLOBAL_SEARCH_MIN_LENGTH;
    /**
     * Shorter, a term that finds nothing is one still being typed: the page
     * keeps its start, never « Aucun résultat » between two letters.
     */
    readonly minNotFoundLength = 3;

    /**
     * Without a database (the phone), the search reads the lists held in
     * memory: until they are all there, what it did not find proves nothing.
     * True before the load says it loads: the provider is asked first. A
     * blocked account loads nothing more, and its page says why.
     */
    private readonly listsStillCome = computed(
        () =>
            !this.runtime.supportsXtreamSqliteDataSource &&
            !this.xtreamStore.isContentInitialized() &&
            !this.xtreamStore.isContentBlocked()
    );

    /** Nothing of the portal's catalog is loading or importing any more. */
    private readonly isCatalogReady = computed(
        () =>
            !this.xtreamStore.isLoadingContent() &&
            !this.xtreamStore.isLoadingCategories() &&
            !this.xtreamStore.isImporting() &&
            !this.listsStillCome()
    );

    /**
     * « Sans ce que tu as caché »: the hidden categories, left out by the
     * database, and the titles hidden by hand (`shownSearchResults`).
     */
    readonly excludeHidden = signal(
        localStorage.getItem(SEARCH_EXCLUDE_HIDDEN_KEY) === 'true'
    );

    readonly filterConfig = [
        {
            key: 'live' as keyof SearchFilters,
            label: 'Live TV',
            translationKey: 'PORTALS.SIDEBAR.LIVE_TV',
        },
        {
            key: 'movie' as keyof SearchFilters,
            label: 'Movies',
            translationKey: 'PORTALS.SIDEBAR.MOVIES',
        },
        {
            key: 'series' as keyof SearchFilters,
            label: 'Series',
            translationKey: 'PORTALS.SIDEBAR.SERIES',
        },
    ];

    /** C218 a: « Avant même de taper » (Idée 3) while nothing is typed. */
    private readonly accountStart = injectAccountSearchStart(
        () => this.routeSearchTerm(),
        this.logger
    );
    readonly accountInitial = this.accountStart.component;
    protected readonly accountInitialInputs = this.accountStart.inputs;
    readonly hasOwnInitialState = this.accountStart.owned;

    /** Loads its list on its own and follows each change (Electron only). */
    private readonly downloadsService = inject(DownloadsService);
    private readonly injector = inject(Injector);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    /** The accounts of the Comptes page (the app always has the store). */
    private readonly store = inject(Store, { optional: true });
    private readonly accounts = this.store
        ? this.store.selectSignal(selectAllPlaylistsMeta)
        : signal([]);
    /** C200: the page the bar's search was opened from (`?depuis=`). */
    readonly searchOrigin = queryParamSignal(
        this.activatedRoute,
        'depuis',
        parseSearchOrigin
    );
    /** The favorites (or history) rows, when opened from their page. */
    private readonly collectionRows = injectSearchOriginRows(this.searchOrigin);

    /**
     * C200 (Hugo, 29 Nov 2026 at 18:05: « ça recherche dans les 4 écrans.
     * Direct, film, série, téléchargement. Puis après, ça recherche aussi
     * dans l'écran où je suis »): the account's downloaded files whose title
     * matches, always; opened from Téléchargements, Favoris, Historique or
     * Comptes, that page's matches first (Réglages has no bar search, Hugo
     * at 18:13).
     */
    readonly extraGroups = computed<readonly SearchExtraGroup[]>(() => {
        const term = this.searchTerm();
        if (term.length < this.minSearchLength) return [];
        const origin = this.searchOrigin();
        const groups: SearchExtraGroup[] = [];
        const push = (
            kind: SearchExtraGroup['kind'],
            leads: boolean,
            cards: readonly SearchExtraCard[],
            rows: readonly SearchListRow[] = []
        ) => {
            if (cards.length + rows.length === 0) return;
            groups.push({
                kind,
                titleKey: GROUP_TITLE_KEYS[kind],
                leads,
                cards,
                rows,
            });
        };

        const collection = this.collectionRows();
        if (collection && collection.origin === origin) {
            push(
                origin === 'global-favorites' ? 'favorites' : 'recent',
                true,
                matchingCollectionItems(
                    this.shownCollectionItems(collection.items),
                    term
                ).map((item) => this.collectionCard(item, collection.origin))
            );
        }

        if (origin === 'sources') {
            push(
                'sources',
                true,
                [],
                matchingAccounts(this.accounts(), term).map((account) => ({
                    id: account._id,
                    title: accountName(account),
                    subtitle: accountKindLabel(account),
                    open: () =>
                        void this.router.navigate(
                            accountOpenCommands(
                                account,
                                this.runtime.supportsXtreamSqliteDataSource
                            )
                        ),
                }))
            );
        }

        const playlistId = this.xtreamStore.playlistId?.();
        if (playlistId) {
            const downloads = this.downloadsService.settledDownloads();
            push('downloads', origin === 'downloads', [
                ...matchingDownloadedSeries(downloads, playlistId, term).map(
                    (series) => this.downloadedSeriesCard(series, playlistId)
                ),
                ...matchingDownloadedFiles(downloads, playlistId, term).map(
                    (item) => this.downloadCard(item, playlistId)
                ),
            ]);
        }
        return groups;
    });
    readonly leadingGroups = computed(() =>
        this.extraGroups().filter((group) => group.leads)
    );
    readonly trailingGroups = computed(() =>
        this.extraGroups().filter((group) => !group.leads)
    );
    readonly extraResultsCount = computed(() =>
        this.extraGroups().reduce(
            (count, group) => count + group.cards.length + group.rows.length,
            0
        )
    );

    /**
     * Idea 7, C104 B: Direct's section titles (« ##### SPORT ##### », no
     * guide nor archive) stay out of the results as out of Direct, unless
     * the settings show them. The store keeps the pages as the database sent
     * them, so the next page's offset still counts them.
     */
    private readonly sectionTitlesShown = injectLiveSectionTitlesShown();
    readonly foundSearchResults = computed(() => {
        const rows = this.xtreamStore.searchResults();
        const kept = this.sectionTitlesShown()
            ? rows
            : rows.filter(
                  (row) => row.type !== 'live' || !isLiveSectionTitle(row)
              );
        return withoutUntickedTypes(
            kept.length === rows.length ? rows : kept,
            this.filters()
        );
    });

    /**
     * C637 (Hugo, 22 Dec 2026 at 18:56): « Sans ce que tu as caché » ticked,
     * the films and series hidden by hand stay out too, as from Films and
     * Series. Unticked, the search finds them all: it answers what is typed.
     */
    readonly shownSearchResults = computed(() =>
        this.excludeHidden()
            ? withoutTitlesHiddenByHand(
                  this.foundSearchResults(),
                  this.xtreamStore.hiddenTitleKeys()
              )
            : this.foundSearchResults()
    );

    /**
     * Idea 115: nothing holds the term as typed, the titles found are the
     * nearest to it (« intersteler » → Interstellar).
     */
    readonly nearOnly = computed(
        () => this.xtreamStore.searchResults()[0]?.nearMatch === true
    );
    /** What answers the term itself: never a title only near it. */
    readonly exactResults = computed(() =>
        this.nearOnly() ? [] : this.foundSearchResults()
    );

    /**
     * The catalog a search reads is still loading, and gave nothing yet. Two
     * letters keep the start of the page meanwhile, as when they find nothing.
     */
    private readonly waitsForCatalog = computed(
        () =>
            // Its categories first: on the phone, they come with the lists.
            (this.xtreamStore.isLoadingContent() ||
                this.xtreamStore.isLoadingCategories() ||
                this.listsStillCome()) &&
            this.searchTerm().length >= this.minNotFoundLength &&
            this.shownSearchResults().length === 0
    );

    /**
     * A search runs, or the catalog it reads is still being loaded and gave
     * nothing yet: the page waits then, never « Aucun résultat » for a title
     * about to come (the search runs again once the catalog is in).
     */
    readonly isSearchPending = computed(
        () => this.xtreamStore.isSearching() || this.waitsForCatalog()
    );

    /** The search running is the one the titles on screen already answer. */
    private readonly completesAnswer = signal(false);
    /** The last answer stays on screen while the next one is read. */
    private readonly heldAnswer = injectHeldAnswer(
        this.xtreamStore,
        this.waitsForCatalog,
        this.completesAnswer,
        !this.runtime.supportsXtreamSqliteDataSource
    );
    /** The term the screen answers (`searchTerm` is the one asked). */
    readonly shownTerm = this.heldAnswer.term;
    /** The page has no answer to show: it waits. */
    readonly isWaitShown = computed(
        () => this.isSearchPending() && !this.heldAnswer.holds()
    );
    private readonly layout = viewChild(SearchLayoutComponent);
    private readonly layoutElement = viewChild<
        SearchLayoutComponent,
        ElementRef<HTMLElement>
    >(SearchLayoutComponent, { read: ElementRef });

    /**
     * Off the PC, a name typed letter by letter: another may come. Read in the
     * field: a phone too slow to follow searches nothing before the pause, and
     * the term searched stands still under the letters.
     */
    private readonly typing = injectTypedByLetter(
        inject(CATALOG_LIST_SEARCH)?.query ?? this.searchTerm,
        () => !this.runtime.supportsXtreamSqliteDataSource
    );

    /** Idea 116: whoever's name is typed, their photo above the titles. */
    readonly people = injectSearchPeople({
        term: this.searchTerm,
        answeredTerm: this.xtreamStore.searchResultsTerm,
        found: this.foundSearchResults,
        filters: this.filters,
        typing: this.typing,
        isScrolled: () => (this.layout()?.getResultsScrollTop() ?? 0) > 0,
    });

    /**
     * Idea 57: « À la télé », the programmes on now or to come. Under every
     * other group: the guide answers after the titles, and nothing moves.
     */
    readonly onTv = injectSearchOnTv({
        term: this.searchTerm,
        answeredTerm: this.xtreamStore.searchResultsTerm,
        playlistId: () => this.xtreamStore.playlistId?.(),
        live: () => this.filters().live,
        excludeHidden: this.excludeHidden,
    });

    /**
     * What an answer draws at once. On a phone held upright, what its screen
     * shows: sixty cards at each letter typed held the next one
     * (5-TEL-TAPER-RECHERCHE-ATTENTE-F5).
     */
    private readonly firstDrawn = () =>
        this.phone() && !this.runtime.supportsXtreamSqliteDataSource
            ? FIRST_DRAWN_ON_PHONE
            : IN_PORTAL_RESULTS_CHUNK;

    /** Back to the first ones at each question asked, never at its answers. */
    private readonly inPortalVisibleCount = injectDrawnResults(
        () => this.searchResetIdentity(),
        () => this.layoutElement()?.nativeElement,
        this.firstDrawn,
        (drawn) =>
            !this.xtreamStore.isSearching() &&
            this.shownSearchResults().length > drawn,
        this.typing
    );

    /**
     * A phone held upright: the results by type, Films, Séries, TV en direct
     * (`search-phone.ts`). The PC keeps its one mixed grid.
     */
    readonly phone = phoneUpright();

    /**
     * 5-TEL-PREMIERS-FILMS-2-A-7-S-F7: without a database (the phone app),
     * the lists are read one after the other, in the order of these groups:
     * how many are in. Held upright only: its groups fill from the top, while
     * the one mixed grid would move at each list.
     */
    private readonly listsIn = computed(() =>
        this.phone() && !this.runtime.supportsXtreamSqliteDataSource
            ? Object.values(this.xtreamStore.contentLoadStateByType()).filter(
                  (state) => state === 'ready'
              ).length
            : 0
    );

    /** On the phone, in its groups' order: the window grows at the bottom. */
    private readonly windowedResults = computed(() =>
        this.phone()
            ? orderedForPhone(this.shownSearchResults())
            : this.shownSearchResults()
    );

    /** Windowed slice of the account's search results. */
    readonly visibleInPortalResults = computed(() =>
        this.windowedResults().slice(0, this.inPortalVisibleCount())
    );

    /**
     * No new picture while a name is typed letter by letter, nor for the answer
     * before, still on the screen while the whole name is searched.
     */
    readonly picturedTitles = injectPicturedTitles(
        () =>
            this.typing() ||
            (!this.runtime.supportsXtreamSqliteDataSource &&
                this.xtreamStore.isSearching()),
        this.visibleInPortalResults
    );

    /** The phone's groups of the drawn results, each with its full count. */
    readonly phoneGroups = computed(() =>
        this.phone()
            ? searchPhoneGroups(
                  this.visibleInPortalResults(),
                  this.shownSearchResults()
              )
            : []
    );

    /**
     * Feeds the search layout's infinite scroll so its auto-fill can reveal
     * further chunks even when the rendered ones do not overflow the viewport.
     * Not before the first chunk is whole: it comes on its own, and the
     * auto-fill would draw it in the very image of the first titles.
     */
    readonly hasMoreSearchResults = computed(
        () =>
            this.inPortalVisibleCount() >= IN_PORTAL_RESULTS_CHUNK &&
            this.shownSearchResults().length > this.inPortalVisibleCount()
    );

    /**
     * RENDERED result count for the layout's overflow re-measure: the
     * windowed slice, which grows chunk by chunk.
     */
    readonly renderedSearchResultsCount = computed(
        () => this.visibleInPortalResults().length
    );

    /**
     * Result-set identity for the layout's near-end latch and auto-fill
     * budget. Type filters and the hidden-categories toggle replace the
     * result set without changing the term, so they are part of the identity.
     */
    readonly searchResetIdentity = computed(() => {
        const filters = this.filters();
        return [
            this.shownTerm(),
            String(filters.live),
            String(filters.movie),
            String(filters.series),
            String(this.excludeHidden()),
        ].join('|');
    });

    /**
     * Down to « À la télé ». Every title is drawn first: a chunk drawn on the
     * way would push the group away again.
     */
    showOnTv(): void {
        const total = this.shownSearchResults().length;
        this.inPortalVisibleCount.update((count) => Math.max(count, total));
        afterNextRender(
            () => {
                const group = this.layoutElement()?.nativeElement.querySelector(
                    '[data-test-id="search-group-tv"]'
                );
                group?.scrollIntoView({ block: 'start' });
                group
                    ?.querySelector<HTMLElement>('button')
                    ?.focus({ preventScroll: true });
            },
            { injector: this.injector }
        );
    }

    onResultsNearEnd(): void {
        const total = this.shownSearchResults().length;
        if (this.inPortalVisibleCount() < total) {
            this.inPortalVisibleCount.update(
                (count) => count + IN_PORTAL_RESULTS_CHUNK
            );
        }
    }

    constructor() {
        // Created first so a route `q` reaches the store before the search
        // effect's first run: a term left in the store by an earlier visit
        // must not be queried on the way to the route's term.
        // Once, as the page opens: from then on the shell gives the store
        // every term, the URL's own included (Back, a link: its
        // `setSearchState`). It searches at each letter and writes `q` once
        // the typing pauses: a `q` that lands a letter late must not bring
        // the older term back.
        effect(() =>
            untracked(() => {
                const opened = this.routeSearchTerm();
                if (opened !== this.searchTerm()) {
                    this.xtreamStore.setSearchTerm(opened);
                }
                // What an earlier visit found shows at once for the same
                // term (Back from a sheet), never under another.
                if (opened !== this.xtreamStore.searchResultsTerm()) {
                    this.xtreamStore.forgetSearchAnswer();
                }
            })
        );

        // One effect for both triggers, so a term and the end of catalog
        // loading arriving in the same flush run one search, not two.
        // - A new term runs at once: the workspace shell gives each letter
        //   typed (the pause after the last one, on a phone too slow to draw
        //   each answer), and a term from the URL or a filter change is a
        //   single deliberate change. A newer term supersedes an older query
        //   still in flight (the store's request versions), and stops it
        //   where the lists are in memory (the phone).
        // - A prefilled search (a reload or deep link with `q`) can run while
        //   the portal's catalog is still loading, and the search reads that
        //   catalog: it runs again once loading has finished.
        // - On the phone, it also runs again with each list read: the films
        //   no longer wait for the channels. Never over a search under way,
        //   which would only start over: once it has answered. The end of
        //   loading waits for that answer too: it threw the films found away
        //   (5-TEL-RECHERCHE-REFAITE-PAR-LA-DERNIERE-LISTE-F7).
        let previousTerm: string | undefined;
        let wasCatalogReady: boolean | undefined;
        let searchedLists = 0;
        effect(() => {
            const term = this.searchTerm();
            const ready = this.isCatalogReady();
            const termChanged = term !== previousTerm;
            const listsIn = this.listsIn();
            // Lists read anew count anew.
            searchedLists = Math.min(searchedLists, listsIn);
            const becameReady = wasCatalogReady === false && ready;
            // Nothing found while the catalog was loading says nothing: the
            // page waits, never « Aucun résultat ». Two letters never say it:
            // their start stays.
            if (becameReady && term.length >= this.minNotFoundLength) {
                untracked(() => {
                    if (this.shownSearchResults().length === 0) {
                        this.xtreamStore.forgetSearchAnswer();
                    }
                });
            }
            if (listsIn > 0 && !termChanged && this.xtreamStore.isSearching()) {
                wasCatalogReady = wasCatalogReady && ready;
                return;
            }
            const listCame = !ready && listsIn > searchedLists;
            previousTerm = term;
            wasCatalogReady = ready;
            if (!termChanged && !becameReady && !listCame) {
                return;
            }
            // Searched in every list already, and found: nothing to add.
            const answeredWhole =
                listsIn > 0 &&
                searchedLists === listsIn &&
                untracked(() => this.shownSearchResults().length > 0);
            if (becameReady && !termChanged && answeredWhole) {
                return;
            }
            searchedLists = listsIn;
            untracked(() => {
                if (term.length >= this.minSearchLength) {
                    this.executeSearch(this.isAnswered(term));
                } else if (termChanged) {
                    this.clearResultsOnly();
                }
            });
        });

        // Another answer starts at the top: the list no longer empties in
        // between, which used to bring it back there.
        effect(() => {
            this.searchResetIdentity();
            untracked(() => this.layout()?.restoreResultsScrollTop(0));
        });

        // Off the PC, the search follows each letter typed as long as its
        // answers are drawn in time (`followsTyping`). Never what a search
        // that lasts leaves under its spinner: it costs nothing to draw.
        if (!this.runtime.supportsXtreamSqliteDataSource) {
            onFirstDrawn(
                () =>
                    this.xtreamStore.isSearching()
                        ? []
                        : this.visibleInPortalResults(),
                this.firstDrawn,
                (ms) => this.xtreamStore.noteAnswerDrawn(ms)
            );
        }

        // 5-TEL-RECHERCHE-REPLIE-TOUT-F8: the lists are read, so their
        // titles get ready while the page is idle, before the first letter.
        effect(() => {
            if (this.isCatalogReady()) {
                untracked(() => this.xtreamStore.prepareSearch());
            }
        });

        // "Show French content only" changed: the results on screen were
        // read under the other value, so the same search runs again (Hugo,
        // 17 Nov 2026 at 20:30: « totu les trucs etrangers se cache direct » ;
        // « partout »).
        onContentLanguageChange(() => {
            if (this.searchTerm().length >= this.minSearchLength) {
                this.executeSearch();
            }
        });
    }

    /**
     * The favorites (or history) rows their own page shows under "Show French
     * content only" — never one that page hides (choice C56 B, Hugo, 18 Nov
     * 2026 at 01:07: « Tu peux me cacher les favoris, les reprises, etc. »;
     * C142 a: a title the listening heard in French stays). The same rule as
     * `frenchOnlyCollectionItems` of the Favoris and Historique pages: the
     * title decides. Read inside `extraGroups`, a change of the setting or of
     * what was heard redraws the group on its own.
     */
    private shownCollectionItems(
        items: readonly UnifiedCollectionItem[]
    ): readonly UnifiedCollectionItem[] {
        const heard = this.injector.get(HeardFrenchTitles);
        return withoutForeignLanguageTitles(
            items,
            this.injector.get(SettingsStore).showFrenchContentOnly?.() !==
                false,
            (item) => item.name,
            (item) =>
                item.sourceType === 'xtream' &&
                heard.has(
                    item.playlistId,
                    item.contentType,
                    item.xtreamId,
                    item.name,
                    item.categoryId
                )
        );
    }

    /** A finished file opens as on the Downloads page (its offline sheet). */
    private downloadCard(
        item: SettledDownload,
        playlistId: string
    ): SearchExtraCard {
        return {
            id: `download:${item.id}`,
            playlist_id: playlistId,
            playlist_name: '',
            title: item.title,
            poster_url: keptImage([item], item.posterUrl) ?? item.posterUrl,
            type: item.contentType === 'episode' ? 'series' : 'movie',
            open: () =>
                void this.router.navigate(
                    [
                        '/workspace',
                        'xtreams',
                        playlistId,
                        'downloads',
                        String(item.id),
                    ],
                    { state: { returnUrl: this.router.url } }
                ),
        };
    }

    /** A downloaded series opens as on the Downloads page: its window. */
    private downloadedSeriesCard(
        series: DownloadedSeriesMatch,
        playlistId: string
    ): SearchExtraCard {
        return {
            id: `download-series:${series.seriesXtreamId}`,
            playlist_id: playlistId,
            playlist_name: '',
            title: series.title,
            poster_url: series.posterUrl,
            type: 'series',
            open: () => {
                const target = downloadedSeriesCommands(
                    playlistId,
                    series.seriesXtreamId
                );
                void this.router.navigate(target.commands, {
                    queryParams: target.queryParams,
                });
            },
        };
    }

    /**
     * A favorite (or history) row opens as on its own page
     * (`UnifiedCollectionPageComponent.onGridItemSelected`): a film or a
     * series on its sheet in that page, a channel in its account; what that
     * page plays in place (an M3U channel) opens that page.
     */
    private collectionCard(
        item: UnifiedCollectionItem,
        origin: SearchOrigin
    ): SearchExtraCard {
        const mode = origin === 'global-favorites' ? 'favorites' : 'recent';
        return {
            id: `${origin}:${item.uid}`,
            playlist_id: item.playlistId,
            playlist_name: item.playlistName,
            title: item.name,
            poster_url: item.posterUrl ?? item.logo ?? undefined,
            type: item.contentType,
            open: () => {
                const navigation =
                    buildCollectionDetailNavigation(mode, item) ??
                    buildCollectionPortalNavigation(item, this.router.url);
                if (navigation) {
                    void this.router.navigate(navigation.link, {
                        state: navigation.state,
                    });
                    return;
                }
                void this.router.navigate(['/workspace', origin]);
            },
        };
    }

    ngAfterViewInit() {
        this.xtreamStore.setSelectedContentType('vod');
    }

    /** The titles on screen answer this very term, and none is searched. */
    private isAnswered(term: string): boolean {
        return (
            !this.xtreamStore.isSearching() &&
            this.xtreamStore.searchResultsTerm() === term &&
            this.shownSearchResults().length > 0
        );
    }

    executeSearch(completesAnswer = false) {
        this.completesAnswer.set(completesAnswer);
        this.xtreamStore.searchContent({
            term: this.searchTerm(),
            types: tickedTypes(this.filters()),
            excludeHidden: this.excludeHidden(),
            // The very title may still be on its way with the catalog.
            nearly: this.isCatalogReady(),
        });
    }

    /**
     * Update a single filter in the store
     */
    updateFilter(key: keyof SearchFilters, value: boolean) {
        this.xtreamStore.updateSearchFilter(key, value);

        if (this.searchTerm().length >= this.minSearchLength) {
            this.executeSearch();
        }
    }

    /**
     * Clear only the results, not the search term/filters: a query still in
     * flight for the longer term no longer lands under the short one.
     */
    private clearResultsOnly() {
        this.xtreamStore.clearSearchResults();
    }

    selectItem(item: SearchCard) {
        if ('open' in item) {
            item.open();
            return;
        }

        const playlistId = item.playlist_id ?? this.xtreamStore.playlistId();
        if (!playlistId) {
            return;
        }

        const type = (item.type === 'movie' ? 'vod' : item.type) as ContentType;
        const navigationType =
            item.type === 'movie'
                ? 'movie'
                : item.type === 'series'
                  ? 'series'
                  : 'live';
        this.xtreamStore.setSelectedContentType(type);

        const navigation = buildXtreamNavigationTarget({
            playlistId,
            type: navigationType,
            categoryId: item.category_id,
            itemId: item.xtream_id,
            title: item.title,
            imageUrl: item.poster_url,
        });

        void this.router.navigate(navigation.link, {
            state: navigation.state,
        });
    }

    /**
     * C145 d2: the sheet of a film or series result the pointer rests on
     * (`urgent` once pressed), asked ahead with the account `selectItem`
     * opens it in. A channel or a card of the search's groups asks nothing.
     */
    prefetchItem(item: SearchCard, urgent: boolean): void {
        if (!this.sheetPrefetch || 'open' in item) return;
        const kind =
            item.type === 'movie'
                ? 'vod'
                : item.type === 'series'
                  ? 'series'
                  : null;
        const playlistId = item.playlist_id ?? this.xtreamStore.playlistId();
        if (!kind || !playlistId) return;
        this.sheetPrefetch.prefetch(
            {
                kind,
                id: item.xtream_id,
                categoryId: item.category_id,
                playlistId,
            },
            urgent
        );
    }

    /** History Back; the portal's default section when it opened the session. */
    goBack(): void {
        this.backNavigation.back(() =>
            workspacePortalCommands(this.activatedRoute, 'xtreams')
        );
    }

    toggleExcludeHidden(value: boolean) {
        this.excludeHidden.set(value);
        localStorage.setItem(SEARCH_EXCLUDE_HIDDEN_KEY, String(value));
        if (this.searchTerm().length >= this.minSearchLength) {
            this.executeSearch();
        }
    }

    /**
     * A result's account and category row id, as its sheet opens it
     * (`selectItem`): a name that tells no language wears its category's
     * on the card, as on Films (D1202). A Stalker result has none.
     */
    cardAccount(item: SearchCard): string | null {
        if ('open' in item) return null;
        return item.playlist_id ?? this.xtreamStore.playlistId() ?? null;
    }

    cardCategory(item: SearchCard): string | number | null {
        return 'open' in item ? null : (item.category_id ?? null);
    }
}
