import { computed, inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { type CatalogListSearch } from '@iptvnator/portal/shared/util';
import {
    StalkerStore,
    stalkerCategoryLabelText,
} from '@iptvnator/portal/stalker/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { injectTranslationTick } from '@iptvnator/services';
import { GLOBAL_SEARCH_MIN_LENGTH } from '@iptvnator/shared/interfaces';
import {
    WorkspacePortalContext,
    WorkspaceSearchCapability,
} from '@iptvnator/workspace/shell/util';
import { SettingsSearchService } from '@iptvnator/workspace/shell/util/settings-search';
import {
    SEARCH_LOADED_ONLY_STATUS,
    SEARCH_PLAYLIST_PLACEHOLDER,
    SEARCH_PLAYLIST_PLACEHOLDER_TOUCH,
    SEARCH_SETTINGS_PLACEHOLDER,
    TOUCH_ONLY_MEDIA,
} from './helpers/workspace-shell-constants';
import {
    resolveSearchPlaceholderKey,
    resolveSearchScopeLabel,
} from './helpers/workspace-shell-search-labels';
import { clearCategoryScope } from '../../workspace-context-panel/workspace-context-panel-route.utils';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';
import { WorkspaceShellSearchSyncService } from './workspace-shell-search-sync.service';

/**
 * C200: the pages without an account of their own whose bar opens the active
 * Xtream account's search — Downloads, Favourites, History and Accounts (Hugo,
 * 29 Nov 2026 at 18:05: « qu'importe l'écran où je suis […] ça recherche dans
 * les 4 écrans »). Not Settings (C203, 18:13: « Quand on est réglage, on
 * cherche que dans réglage. On garde la barre comme la maquette et on ne met
 * pas la loupe dans cet écran-là »): its page owns the search.
 */
const SEARCHES_ACTIVE_ACCOUNT: ReadonlySet<string> = new Set([
    'downloads',
    'global-favorites',
    'global-recent',
    'sources',
]);

/**
 * The same pages inside an Xtream account (« tout autre écran », 18:05), with
 * the `depuis` that puts their group first.
 */
const ACCOUNT_SECTION_FROM: ReadonlyMap<
    string,
    { from: string | null; pageField: boolean }
> = new Map([
    ['favorites', { from: 'global-favorites', pageField: true }],
    ['recent', { from: 'global-recent', pageField: true }],
    ['downloads', { from: 'downloads', pageField: true }],
]);

@Injectable()
export class WorkspaceShellSearchService {
    private readonly router = inject(Router);
    private readonly xtreamStore = inject(XtreamStore);
    private readonly stalkerStore = inject(StalkerStore);
    private readonly translate = inject(TranslateService);
    private readonly routeState = inject(WorkspaceShellRouteStateService);
    private readonly searchSync = inject(WorkspaceShellSearchSyncService);
    private readonly settingsSearch = inject(SettingsSearchService);

    private readonly languageTick = injectTranslationTick();

    readonly searchQuery = this.searchSync.searchQuery;
    readonly appliedSearchQuery = this.searchSync.appliedSearchQuery;
    /**
     * C61 1 B (Hugo, 18 Nov 2026 at 12:55; 14:12: « quand on recherche
     * là-dedans, c'est dans toute l'application »): on Xtream's Films and
     * Series the page's own field filters the list (`CATALOG_LIST_SEARCH`,
     * the old « Rechercher dans cette liste… »), and the bar looks through
     * the whole account, as on the home page: Enter opens the account's
     * search, as the old Aurora's bar did. Their titles' pages too, so the
     * bar never shows the list's term. Direct as well (C70 A, Hugo, 20:05:
     * « La loupe permettrait de rechercher des choses dans tout »): its own
     * field filters the channels where they are.
     */
    readonly searchesWholeAccount = computed(
        () => this.wholeAccount() !== null
    );
    /**
     * The account the bar looks through, and the page it starts from.
     * C200 (Hugo, 29 Nov 2026 at 17:33: « quand je suis dans telechargement
     * et que je fais la loupe en haut a droite ca doit cherche par tout dans
     * l'app » ; 17:37: « ca doti chercher dans films , series , telechargement
     * , direct » ; 17:43: « Si je suis dans Favoris […] il faut que ça me dise
     * aussi ceux qui sont dans Favoris » ; 18:05; 18:09: « QA en tête »):
     * Downloads, Favourites, History and Accounts have no account of their
     * own, so the bar opens the active Xtream account's search, with `depuis`
     * naming the page — the results put its matches first —, and the page's
     * own field (`listSearch.pageField`) filters its list. With no Xtream
     * account active, the bar keeps filtering the page, and no field shows.
     */
    private readonly wholeAccount = computed<{
        context: WorkspacePortalContext;
        from: string | null;
        /** The page shows its own field (`listSearch.pageField`). */
        pageField: boolean;
    } | null>(() => {
        const route = this.routeState.currentRoute();
        if (route.kind === 'portal' && route.context?.provider === 'xtreams') {
            if (
                route.section === 'vod' ||
                route.section === 'series' ||
                route.section === 'live'
            ) {
                return { context: route.context, from: null, pageField: false };
            }
            const page = route.section
                ? ACCOUNT_SECTION_FROM.get(route.section)
                : undefined;
            return page ? { context: route.context, ...page } : null;
        }
        if (SEARCHES_ACTIVE_ACCOUNT.has(route.kind)) {
            const account = this.routeState.railContext();
            if (account?.provider === 'xtreams') {
                return { context: account, from: route.kind, pageField: true };
            }
        }
        return null;
    });
    /**
     * What is typed in the bar there, with the page it was typed on: another
     * page, or another category, starts it empty (the list's term keeps its
     * `q`).
     */
    private readonly accountQuery = signal({ path: '', value: '' });
    /** What the bar's field shows. */
    readonly barQuery = computed(() => {
        if (!this.searchesWholeAccount()) {
            return this.searchQuery();
        }
        const typed = this.accountQuery();
        return typed.path === this.currentPath() ? typed.value : '';
    });
    /**
     * The list's field, for the catalogue page (`CATALOG_LIST_SEARCH`): the
     * list search the bar ran there before — its pause, its `q`, kept
     * across categories and back from a title.
     */
    readonly listSearch: CatalogListSearch = {
        query: this.searchSync.searchQuery,
        input: (value) => this.searchSync.onSearchInput(value),
        pageField: computed(() => this.wholeAccount()?.pageField ?? false),
    };
    readonly searchCapability = computed<WorkspaceSearchCapability>(() => {
        this.languageTick();

        const route = this.routeState.currentRoute();
        const context = route.context;
        const section = route.section;
        const appliedQuery = this.appliedSearchQuery().trim();

        const wholeAccount = this.wholeAccount();
        if (wholeAccount) {
            return {
                enabled: true,
                behavior: 'advanced-only',
                context: wholeAccount.context,
                section,
                searchMode: 'advanced-only',
                placeholderKey: SEARCH_PLAYLIST_PLACEHOLDER,
                scopeLabel: '',
                statusLabel: '',
                minLength: 1,
                advancedRouteTarget: this.accountSearchTarget(
                    wholeAccount.context
                ),
            };
        }

        // Settings search filters an in-memory index of setting rows (see
        // SettingsSearchService); the settings page reads the term from `q`.
        if (route.kind === 'settings') {
            return {
                enabled: true,
                behavior: 'local-filter',
                context: null,
                section: null,
                searchMode: 'local-filter',
                placeholderKey: SEARCH_SETTINGS_PLACEHOLDER,
                scopeLabel: '',
                statusLabel: '',
                minLength: 1,
                advancedRouteTarget: null,
            };
        }

        if (route.kind === 'dashboard') {
            const dashboardContext = this.routeState.dashboardXtreamContext();

            return {
                enabled: Boolean(dashboardContext),
                behavior: dashboardContext ? 'advanced-only' : 'disabled',
                context: dashboardContext,
                section: section,
                searchMode: dashboardContext ? 'advanced-only' : 'none',
                placeholderKey: SEARCH_PLAYLIST_PLACEHOLDER,
                scopeLabel: dashboardContext
                    ? this.translateText('WORKSPACE.SHELL.RAIL_SEARCH')
                    : '',
                statusLabel: '',
                minLength: dashboardContext ? 1 : 0,
                advancedRouteTarget: dashboardContext
                    ? [
                          '/workspace',
                          'xtreams',
                          dashboardContext.playlistId,
                          'search',
                      ]
                    : null,
            };
        }

        if (route.searchMode === 'none') {
            return {
                enabled: false,
                behavior: 'disabled',
                context,
                section,
                searchMode: route.searchMode,
                placeholderKey: SEARCH_PLAYLIST_PLACEHOLDER,
                scopeLabel: '',
                statusLabel: '',
                minLength: 0,
                advancedRouteTarget: null,
            };
        }

        // Stalker live search is "loaded only" (limited to fetched pages)
        // unless the full ITV channel list is cached. ITV with the full list
        // active covers everything.
        const isDegradedStalkerLive =
            context?.provider === 'stalker' &&
            appliedQuery.length > 0 &&
            section === 'itv' &&
            !this.stalkerStore.itvFullListActive();
        const behavior = isDegradedStalkerLive
            ? 'degraded-loaded-only'
            : route.searchMode;
        const remoteMinLength =
            context?.provider === 'stalker' && section === 'search'
                ? GLOBAL_SEARCH_MIN_LENGTH
                : 3;

        return {
            enabled: true,
            behavior,
            context,
            section,
            searchMode: route.searchMode,
            placeholderKey: resolveSearchPlaceholderKey(
                route.kind,
                context,
                section
            ),
            scopeLabel: resolveSearchScopeLabel({
                kind: route.kind,
                context,
                section,
                translate: (key, params) => this.translateText(key, params),
                // No selected category means the grid lists every item.
                xtreamCategory: this.xtreamStore.selectedCategoryId()
                    ? this.xtreamStore.getSelectedCategory()
                    : { name: this.translateText('PORTALS.ALL_ITEMS') },
                // This computed reads the language tick, so the every-item
                // genre is translated in the current language.
                stalkerCategoryName: stalkerCategoryLabelText(
                    this.stalkerStore.getSelectedCategoryLabel(),
                    (key) => this.translateText(key)
                ),
            }),
            statusLabel: isDegradedStalkerLive
                ? this.translateText(SEARCH_LOADED_ONLY_STATUS)
                : '',
            minLength:
                route.searchMode === 'remote-search' ? remoteMinLength : 1,
            advancedRouteTarget: null,
        };
    });
    readonly canUseSearch = computed(() => this.searchCapability().enabled);
    /**
     * 3R-T3-tel-raccourcis: Hugo's phone (T3) showed « Rechercher (Ctrl+F)… »
     * — a key it does not have. Read once: a device keeps its pointer.
     */
    private readonly touchOnly =
        typeof globalThis.matchMedia === 'function' &&
        globalThis.matchMedia(TOUCH_ONLY_MEDIA).matches;
    readonly searchPlaceholder = computed(() => {
        const key = this.searchCapability().placeholderKey;
        return this.touchOnly && key === SEARCH_PLAYLIST_PLACEHOLDER
            ? SEARCH_PLAYLIST_PLACEHOLDER_TOUCH
            : key;
    });
    readonly searchScopeLabel = computed(
        () => this.searchCapability().scopeLabel
    );
    readonly searchStatusLabel = computed(
        () => this.searchCapability().statusLabel
    );
    readonly canClearCategoryScope = computed(() => {
        const route = this.routeState.currentRoute();
        const context = route.context;
        if (route.kind !== 'portal' || !context) {
            return false;
        }

        if (context.provider === 'xtreams') {
            return (
                (route.section === 'vod' ||
                    route.section === 'series' ||
                    route.section === 'live') &&
                this.xtreamStore.selectedCategoryId() !== null
            );
        }

        if (context.provider === 'stalker') {
            const stalkerCat = this.stalkerStore.selectedCategoryId();
            return (
                (route.section === 'vod' ||
                    route.section === 'series' ||
                    route.section === 'itv') &&
                !!stalkerCat &&
                stalkerCat !== '*'
            );
        }

        return false;
    });

    clearCategoryScope(): void {
        const route = this.routeState.currentRoute();
        const context = route.context;
        const section = route.section;
        if (!context || !this.canClearCategoryScope()) {
            return;
        }

        if (context.provider === 'xtreams') {
            clearCategoryScope({
                router: this.router,
                provider: 'xtreams',
                store: this.xtreamStore,
                playlistId: context.playlistId,
                section,
                searchQuery: this.searchQuery(),
            });
            return;
        }

        if (context.provider === 'stalker') {
            clearCategoryScope({
                router: this.router,
                provider: 'stalker',
                store: this.stalkerStore,
                playlistId: context.playlistId,
                section,
                searchQuery: this.searchQuery(),
            });
        }
    }

    onSearchInput(value: string): void {
        if (this.searchesWholeAccount()) {
            this.accountQuery.set({ path: this.currentPath(), value });
            return;
        }
        this.searchSync.onSearchInput(value);
    }

    onSearchEnter(value: string): void {
        const trimmedValue = value.trim();

        // Films, Series, Direct — and Downloads, Favourites, History (C200):
        // the account's search, the page's list left as it is.
        const wholeAccount = this.wholeAccount();
        if (wholeAccount) {
            this.accountQuery.set({ path: '', value: '' });
            this.xtreamStore.setSearchTerm(trimmedValue);
            void this.router.navigate(
                this.accountSearchTarget(wholeAccount.context),
                {
                    queryParams: {
                        ...(trimmedValue ? { q: trimmedValue } : {}),
                        ...(wholeAccount.from
                            ? { depuis: wholeAccount.from }
                            : {}),
                    },
                }
            );
            return;
        }

        this.searchQuery.set(trimmedValue);

        // Enter on settings jumps to the best match, like picking the first
        // result. The reveal navigation drops `q`, which clears the box. The
        // term is deliberately not applied: applying would make the `q` sync
        // start its own navigation, superseding the reveal navigation (the
        // reveal also cancels a keystroke still waiting for its debounce).
        if (this.routeState.currentRoute().kind === 'settings') {
            const [bestMatch] = this.settingsSearch.search(trimmedValue, 1);
            if (bestMatch) {
                this.settingsSearch.reveal(bestMatch.entry);
            } else {
                this.searchSync.applySearchQuery(trimmedValue);
            }
            return;
        }

        // C217 a (Hugo, 29 Nov 2026 at 23:20: « Choix 217A »): a Stalker
        // portal's bar does as an Xtream account's — typing still filters the
        // page open, and Enter opens the portal's whole search, Films and
        // Series together, with the term: its only door since « Recherche
        // avancée » left « ⋯ » (R3). It opens on the page's family.
        const stalkerSearch = this.stalkerSearchFrom();
        if (stalkerSearch) {
            this.searchSync.applySearchQuery(trimmedValue);
            void this.router.navigate(
                this.accountSearchTarget(stalkerSearch.context),
                {
                    queryParams: {
                        ...(trimmedValue ? { q: trimmedValue } : {}),
                        ...(stalkerSearch.kind
                            ? { kind: stalkerSearch.kind }
                            : {}),
                    },
                }
            );
            return;
        }

        if (this.searchCapability().behavior === 'advanced-only') {
            const advancedRouteTarget =
                this.searchCapability().advancedRouteTarget;
            if (!advancedRouteTarget) {
                this.searchSync.applySearchQuery(trimmedValue);
                return;
            }

            this.xtreamStore.setSearchTerm(trimmedValue);
            this.searchSync.applySearchQuery(trimmedValue);
            void this.router.navigate(advancedRouteTarget, {
                queryParams: trimmedValue ? { q: trimmedValue } : {},
            });
            return;
        }

        this.searchSync.applySearchQuery(trimmedValue);
    }

    /**
     * C217 a: a Stalker portal's Films, Series or Direct, and the family its
     * search opens on (Direct: the search's own first, Films).
     */
    private stalkerSearchFrom(): {
        context: WorkspacePortalContext;
        kind: 'vod' | 'series' | null;
    } | null {
        const route = this.routeState.currentRoute();
        const context = route.context;
        if (route.kind !== 'portal' || context?.provider !== 'stalker') {
            return null;
        }
        switch (route.section) {
            case 'vod':
                return { context, kind: 'vod' };
            case 'series':
                return { context, kind: 'series' };
            case 'itv':
                return { context, kind: null };
            default:
                return null;
        }
    }

    private accountSearchTarget(context: WorkspacePortalContext): string[] {
        return ['/workspace', context.provider, context.playlistId, 'search'];
    }

    /** The page's address without its query: the list's `q` keeps it. */
    private currentPath(): string {
        return this.routeState.currentUrl().split(/[?#]/)[0];
    }

    private translateText(
        key: string,
        params?: Record<string, string | number>
    ): string {
        return this.translate.instant(key, params);
    }
}
