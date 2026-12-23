import {
    computed,
    inject,
    Signal,
    signal,
    WritableSignal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { map } from 'rxjs';
import {
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { CollectionMode } from '@iptvnator/portal/shared/data-access';
import {
    buildOpenLiveCollectionItemState,
    CollectionContentType,
    CollectionScope,
    CollectionViewState,
    OpenLiveCollectionItemState,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import {
    buildFavoritesEmptyGestures,
    buildFavoritesEmptySentence,
    FAVORITES_EMPTY_PILLS,
    FavoritesCatalogSizes,
    FavoritesEmptyGesture,
    FavoritesEmptyPill,
} from './unified-collection-favorites-empty';
import { createTitleListsScreen } from './unified-collection-title-lists';
import { createHistoryActions, HISTORY_PILLS } from './unified-history-actions';

/**
 * What the header says of the scope switch in Favourites, once the account
 * list is read: the e2e helpers pass by a missing switch only when it says
 * `single-account`, never on nothing.
 */
export type FavoritesScopeSwitch = 'single-account' | 'multi-account';

/**
 * Favourites as the old app drew them (`notes/ecrans-ancien/favoris.md`):
 * Aurora's page header, the empty screen (pills, star, sentence, three
 * cards) and the « Ce compte / Tous les comptes » switch — which the old app
 * hid with a single account (`FavoritesPage.tsx:36-60, 125`). The history
 * shares the header, the switch and « Tout » (T16, `historique.md`), its
 * rows drawn day by day by `app-unified-history-days`.
 *
 * Must run in an injection context (the page's field initializer).
 */
export function createFavoritesScreenState(options: {
    mode: Signal<CollectionMode>;
    portalType: Signal<string | undefined>;
    playlistId: Signal<string | undefined>;
    /** Whether any tab has rows to show. */
    hasItems: Signal<boolean>;
    searchTerm: Signal<string>;
    catalogSizes: Signal<FavoritesCatalogSizes | null>;
    /** IPTVnator's rule: a scope exists only inside a playlist. */
    hasScope: Signal<boolean>;
    /** The scope the page loads with. */
    scope: Signal<CollectionScope>;
    /** Whether the rows are still being read. */
    isLoading: Signal<boolean>;
    /** The rows on screen, every kind: the pills count them. */
    items: Signal<readonly UnifiedCollectionItem[]>;
    /** IPTVnator's tab: « Chaînes », « Films », « Séries » choose it. */
    selectedContentType: WritableSignal<CollectionContentType>;
    /** The channel IPTVnator's live tab opens and plays once on screen. */
    autoOpenLiveItem: WritableSignal<OpenLiveCollectionItemState | null>;
    /** The history entry's view state, read before the page writes it. */
    viewState: CollectionViewState | null;
    /** Whether IPTVnator's live tab has rows. */
    hasLive: Signal<boolean>;
}) {
    const router = inject(Router);
    const translate = inject(TranslateService);
    const store = inject(Store);
    const accounts = store.selectSignal(selectAllPlaylistsMeta);
    const accountsRead = store.selectSignal(selectPlaylistsLoadingFlag);
    const language = toSignal(
        translate.onLangChange.pipe(map((event) => event.lang)),
        { initialValue: translate.currentLang || translate.defaultLang }
    );

    const isFavorites = computed(() => options.mode() === 'favorites');
    const isHistory = computed(() => options.mode() === 'recent');
    /** The two pages Aurora draws: its header, switch and pills. */
    const isAurora = computed(() => isFavorites() || isHistory());
    const scopeSwitch = computed<FavoritesScopeSwitch | null>(() => {
        if (!isAurora() || !options.hasScope() || !accountsRead()) {
            return null;
        }
        return accounts().length === 1 ? 'single-account' : 'multi-account';
    });
    /**
     * « Tout » chosen — the old app's first pill —, unless a channel was
     * sent here to play or the entry came back from a kind's pill; read
     * in Favourites and in the history.
     */
    const showAll = signal(
        options.autoOpenLiveItem() === null &&
            (options.viewState?.showAll ?? !options.viewState)
    );
    const showingAll = computed(() => isAurora() && showAll());
    const pill = computed<FavoritesEmptyPill>(() =>
        showAll() ? 'all' : options.selectedContentType()
    );
    const gestures = computed(() =>
        buildFavoritesEmptyGestures(options.portalType(), options.playlistId())
    );
    const historyActions = createHistoryActions(options.items);
    const counts = computed(() => {
        const byKind: Record<CollectionContentType, number> = {
            live: 0,
            movie: 0,
            series: 0,
        };
        for (const item of options.items()) byKind[item.contentType] += 1;
        return byKind;
    });
    /** Idea 122: his own lists, beside the favourites. */
    const titleLists = createTitleListsScreen({
        isFavorites,
        portalType: options.portalType,
        playlistId: options.playlistId,
        scope: options.scope,
        accounts,
        items: options.items,
        isLoading: options.isLoading,
        onChannels: computed(() => pill() === 'live'),
        searchTerm: options.searchTerm,
        left: options.viewState?.list,
    });
    const choose = (pill: FavoritesEmptyPill): void => {
        titleLists.open(null);
        showAll.set(pill === 'all');
        if (pill !== 'all') options.selectedContentType.set(pill);
    };

    return {
        isFavorites,
        isHistory,
        isAurora,
        /** Nothing to show and no search: the old app's empty screen. */
        isEmpty: computed(
            () =>
                isFavorites() &&
                !options.hasItems() &&
                !options.searchTerm() &&
                !titleLists.opened()
        ),
        /** Idea 122: his own lists; one opened takes the favourites' place. */
        titleLists,
        /** A pill lit: none while a list of his is open, each leaves it. */
        isPillOn: (key: FavoritesEmptyPill): boolean =>
            pill() === key && !titleLists.opened(),
        scopeSwitch,
        /**
         * In Favourites and the history, drawn once the accounts are read and
         * more than one (the scope itself is unchanged: « ce compte » with an
         * active one).
         */
        showScopeSwitch: computed(() =>
            isAurora() ? scopeSwitch() === 'multi-account' : options.hasScope()
        ),
        /** In Aurora's pages, the old app's words only; English stays « This / All playlists ». */
        scopeLabels: computed(() =>
            isAurora()
                ? {
                      thisKey: 'WORKSPACE.GLOBAL_FAVORITES.SCOPE_THIS',
                      allKey: 'WORKSPACE.GLOBAL_FAVORITES.SCOPE_ALL',
                      icons: false,
                  }
                : {
                      thisKey: 'PORTALS.THIS_PLAYLIST',
                      allKey: 'PORTALS.ALL_PLAYLISTS',
                      icons: true,
                  }
        ),
        pills: FAVORITES_EMPTY_PILLS,
        /** « Tout · Films · Séries · Chaînes », never counted. */
        historyPills: HISTORY_PILLS,
        /**
         * The history's rows, drawn day by day under « Tout »; `null` where
         * IPTVnator's view stays: outside the history, and on a kind's pill
         * that holds any — its own tab back (its heart, its menu, its
         * player), as Favourites' pills give it (T14 F3). An empty kind
         * keeps the old app's words (no rows).
         */
        historyRows: computed<readonly UnifiedCollectionItem[] | null>(() => {
            if (!isHistory()) return null;
            const kind = pill();
            if (kind === 'all') return options.items();
            const rows = options
                .items()
                .filter((item) => item.contentType === kind);
            return rows.length > 0 ? null : rows;
        }),
        /** Where « Voir les films… » leads from a kind's empty pill. */
        historySection: computed(() => {
            const kind = pill();
            if (kind === 'all') return null;
            return (
                gestures().find((gesture) => gesture.key === kind)?.path ?? null
            );
        }),
        /** « Tout vider »: every row shown, whatever the pill (the old app's). */
        clearHistory: historyActions.clearAll,
        /** « Filtrer… » writes IPTVnator's `?q=`. */
        filter: historyActions.filter,
        /** « Tout » on screen: the families instead of IPTVnator's tabs. */
        showingAll,
        /** The channels' order button: on « Chaînes », and on « Tout » over its tiles. */
        showSortButton: computed(
            () =>
                isFavorites() &&
                !titleLists.opened() &&
                (showAll() || options.selectedContentType() === 'live') &&
                options.hasLive()
        ),
        /** IPTVnator's live tab on screen (its rail, Ctrl+B): never under « Tout ». */
        liveTabShown: computed(
            () =>
                !showingAll() &&
                !titleLists.opened() &&
                options.selectedContentType() === 'live' &&
                options.hasLive()
        ),
        /** For the history entry: « Tout » kept, and given back. */
        historyShowAll: {
            shown: showingAll,
            set: (value: boolean) => showAll.set(value),
        },
        /**
         * The pill on (`favoris.md` § 1 point 3): « Tout », or the kind of
         * IPTVnator's tab. They replace its content switch in Favourites,
         * empty or not.
         */
        pill,
        choose,
        /** « Tout » counts every favourite, the others their kind's. */
        pillCount(pill: FavoritesEmptyPill): number {
            const byKind = counts();
            return pill === 'all'
                ? byKind.live + byKind.movie + byKind.series
                : byKind[pill];
        },
        /** A kind's pill with nothing in it: the old app's empty screen. */
        chosenKindEmpty: computed(
            () =>
                isFavorites() &&
                !showAll() &&
                options.hasItems() &&
                counts()[options.selectedContentType()] === 0 &&
                !options.searchTerm()
        ),
        /**
         * A channel's tile (C63 A, as on Direct): IPTVnator's list and
         * player take over, with the channel playing in them.
         */
        playChannel(item: UnifiedCollectionItem): void {
            options.autoOpenLiveItem.set(
                buildOpenLiveCollectionItemState({
                    sourceType: item.sourceType,
                    playlistId: item.playlistId,
                    itemId: item.uid.split('::').pop(),
                    title: item.name,
                    imageUrl: item.logo,
                })
            );
            choose('live');
        },
        gestures,
        /**
         * « Voir les films » under the phone's empty screen
         * (`favoris-vide.html:55`): the films' card, when it leads somewhere
         * (none for an M3U playlist, nor without an active account).
         */
        seeMovies: computed(
            () =>
                gestures().find(
                    (gesture) =>
                        gesture.key === 'movie' && gesture.path !== null
                ) ?? null
        ),
        sentence: computed(() =>
            buildFavoritesEmptySentence(options.catalogSizes(), language())
        ),
        open(gesture: FavoritesEmptyGesture): void {
            if (gesture.path) void router.navigate([...gesture.path]);
        },
    };
}
