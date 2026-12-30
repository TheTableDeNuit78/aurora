import { HISTORY_PLAYLIST_BRIDGE } from '@iptvnator/services/history-events';
import { historyPlaylistBridgeFactory } from './services/history-sync.providers';
import { FAVORITES_PLAYLIST_BRIDGE } from '@iptvnator/services/favorites-events';
import { favoritesPlaylistBridgeFactory } from './services/favorites-sync.providers';
import { PLAYBACK_ACTIVITY_EVENTS } from '@iptvnator/services/activity-events';
import {
    HttpClient,
    provideHttpClient,
    withInterceptorsFromDi,
    withInterceptors,
    withXhr,
} from '@angular/common/http';
import {
    FullscreenOverlayContainer,
    OverlayContainer,
    OverlayKeyboardDispatcher,
} from '@angular/cdk/overlay';
import {
    ApplicationConfig,
    inject,
    importProvidersFrom,
    provideZonelessChangeDetection,
} from '@angular/core';
import {
    provideRouter,
    RouteReuseStrategy,
    withComponentInputBinding,
} from '@angular/router';
import { provideEffects } from '@ngrx/effects';
import { provideRouterStore, routerReducer } from '@ngrx/router-store';
import { provideStore } from '@ngrx/store';
import { TranslateLoader, TranslateModule } from '@ngx-translate/core';
import { TranslateHttpLoader } from '@ngx-translate/http-loader';
import { PlaylistEffects, playlistReducer } from '@iptvnator/m3u-state';
import { NgxIndexedDBModule } from 'ngx-indexed-db';
import { NgxSkeletonLoaderModule } from 'ngx-skeleton-loader';
import {
    ACCOUNT_SEARCH_INITIAL,
    PORTAL_EXTERNAL_PLAYBACK,
    PORTAL_PLACE_AHEAD,
    WAITED_SEARCHES_AFTER_UPDATE,
} from '@iptvnator/portal/shared/util/tokens';
import { STALKER_PLAYLIST_CONNECTION_EDITOR } from '@iptvnator/playlist/shared/ui/stalker-connection-editor';
import {
    PHONE_ARRIVALS,
    PWA_CATALOG_RELOAD_GATE,
    provideXtreamDataSource,
} from '@iptvnator/portal/xtream/data-access';
import {
    ASK_PLACE_AFTER_CUT,
    DataService,
    NOTE_PLAYBACK_CUT,
    provideHeardFrenchLabels,
    provideLazySnackBarDefaults,
    provideTmdbCardTitles,
} from '@iptvnator/services';
import { dbConfig } from '@iptvnator/shared/interfaces';
import { provideAuroraIcons } from '@iptvnator/ui/icons';
import { getInitialLanguage } from './app-language-preference';
import { storeDevtoolsProviders } from '../environments/store-devtools.providers';
import { routes } from './app.routes';
import { ElectronService } from './services/electron.service';
import { ExternalPlaybackService } from './services/external-playback.service';
import {
    activityDataSourceFactory,
    activityEventsFactory,
} from './services/activity-sync.providers';
import { providePortalPlaybackPositions } from './services/portal-playback-positions.service';
import { PwaService } from './services/pwa.service';
import { LazyStalkerPlaylistConnectionEditor } from './services/lazy-stalker-playlist-connection-editor';
import { provideWorkspaceShellActions } from './services/workspace-shell-actions.service';
import {
    provideSourceSync,
    sourceAuthInterceptor,
} from './services/source-sync.providers';
import {
    catalogReloadGate,
    phoneArrivals,
    provideXtreamDailyUpdate,
    waitedSearchesAfterUpdate,
} from './xtream-daily-update';
import { providePhoneDownloadPause } from './phone-download-pause';
import {
    notePlaybackCutFactory,
    placeAfterCutFactory,
    placeAheadFactory,
} from './place-after-cut';
import { provideBackupLists } from './backup-lists.provider';
import { provideRemovedIntroSkipCleanup } from './removed-intro-skip';
import { provideFirebaseRestoreReload } from './firebase-restore-reload';
import { provideHostedTmdb } from './hosted-tmdb';
import { MiniPlayerRouteReuseStrategy } from './mini-player-route-reuse';
import { EscapePastTooltipsDispatcher } from './escape-past-tooltips';

// AoT requires an exported function for factories
export function HttpLoaderFactory(http: HttpClient): TranslateHttpLoader {
    return new TranslateHttpLoader(http, './assets/i18n/', '.json');
}

/**
 * Synchronously read the user's preferred language from localStorage so the
 * very first render uses the right locale instead of flashing English first
 * and re-rendering once the IDB-backed settings finish loading.
 *
 * AppDateLocaleService writes the hint when a saved language is applied,
 * including after saving settings, so first-ever boots use French (no hint
 * present yet; choice C33 A, Hugo, 16 Nov 2026) and every subsequent boot
 * uses the saved language.
 */
export {
    getInitialLanguage,
    PREFERRED_LANGUAGE_STORAGE_KEY,
} from './app-language-preference';
import { providePhoneHeardTitles } from './phone-firebase/phone-heard-start';

/**
 * Conditionally provides the necessary service based on the current environment
 */
export function DataFactory() {
    if (window.electron) {
        return inject(ElectronService);
    }
    return inject(PwaService);
}

export const appConfig: ApplicationConfig = {
    providers: [
        provideZonelessChangeDetection(),
        provideRouter(routes, withComponentInputBinding()),
        // T-TEL-MINI-LECTEUR: the phone's mini keeps its sheet aside, alive.
        {
            provide: RouteReuseStrategy,
            useClass: MiniPlayerRouteReuseStrategy,
        },
        // No provideAnimations(): nothing declares an Angular animation
        // trigger, and Material 22 animates with CSS, reading
        // prefers-reduced-motion itself. The provider only put the 66 KB
        // animation engine on the initial path, and its renderer deferred
        // every DOM removal, so a routed page stayed beside the next one
        // until the following tick (workspace-shell.md, "Route swaps").
        // CDK overlays (menus, tooltips, dialogs) live in a container under
        // <body>, which the browser hides behind an element in DOM fullscreen.
        // This container follows the fullscreen element instead, so the
        // fullscreen channel panel's sort/context menus and the controls'
        // tooltips render while the player is fullscreen.
        { provide: OverlayContainer, useClass: FullscreenOverlayContainer },
        // One Escape closes a dialog or a menu, a tooltip shown over it or not.
        {
            provide: OverlayKeyboardDispatcher,
            useClass: EscapePastTooltipsDispatcher,
        },
        // Toasts stand in the old Aurora's corner, the bottom right; their
        // look is the kit's (styles.scss).
        // Without importing @angular/material/snack-bar here: that
        // import put Material's snack-bar, button and ripple back on the
        // startup path (101,108 bytes, 5-R5); LazySnackBar sets them.
        provideLazySnackBarDefaults({ horizontalPosition: 'end' }),
        // C82 C: lucide's icons, drawn by <mat-icon svgIcon> under their
        // Material names (libs/ui/icons).
        provideAuroraIcons(),
        provideHttpClient(
            withXhr(),
            withInterceptorsFromDi(),
            withInterceptors([sourceAuthInterceptor])
        ),
        provideStore({
            router: routerReducer,
            playlistState: playlistReducer,
        }),
        provideEffects([PlaylistEffects]),
        provideRouterStore(),
        ...storeDevtoolsProviders,
        importProvidersFrom(
            NgxIndexedDBModule.forRoot(dbConfig),
            NgxSkeletonLoaderModule.forRoot({
                animation: 'pulse',
                loadingText: 'This item is actually loading...',
            }),
            TranslateModule.forRoot({
                defaultLanguage: getInitialLanguage(),
                loader: {
                    provide: TranslateLoader,
                    useFactory: HttpLoaderFactory,
                    deps: [HttpClient],
                },
            })
        ),
        {
            provide: DataService,
            useFactory: DataFactory,
        },
        {
            provide: PORTAL_EXTERNAL_PLAYBACK,
            useExisting: ExternalPlaybackService,
        },
        ...providePortalPlaybackPositions(),
        {
            provide: STALKER_PLAYLIST_CONNECTION_EDITOR,
            useExisting: LazyStalkerPlaylistConnectionEditor,
        },
        ...provideWorkspaceShellActions(),
        {
            provide: HISTORY_PLAYLIST_BRIDGE,
            useFactory: historyPlaylistBridgeFactory,
        },
        {
            provide: FAVORITES_PLAYLIST_BRIDGE,
            useFactory: favoritesPlaylistBridgeFactory,
        },
        ...provideXtreamDataSource(activityDataSourceFactory),
        {
            provide: PLAYBACK_ACTIVITY_EVENTS,
            useFactory: activityEventsFactory,
        },
        // 3R-FILM-COUPE-REPART-SEUL-F1: the account asked before a cut film
        // starts again by itself (loaded at the first cut)
        { provide: ASK_PLACE_AFTER_CUT, useFactory: placeAfterCutFactory },
        // 5-VITRINE-PLACE-DEMANDEE-AVANT-LE-CLIC-F5: « Lire » on a showcase
        // (loaded at its first hover)
        { provide: PORTAL_PLACE_AHEAD, useFactory: placeAheadFactory },
        // 3R-FILM-COUPE-DIAGNOSTIC-MUET-F1: each cut kept on the PC
        { provide: NOTE_PLAYBACK_CUT, useFactory: notePlaybackCutFactory },
        ...provideSourceSync(),
        // « FR » on a title of another language heard in French
        provideHeardFrenchLabels(),
        // C144 a: the cards' names in French, from TMDB (desktop app only)
        provideTmdbCardTitles(),
        // R5 (C207 b): each Xtream account updated once a day (desktop only)
        provideXtreamDailyUpdate(),
        // 3R-TEL-CATALOGUE: the phone's lists take the PC's new catalog
        // once nothing plays (phone only: the desktop has its base)
        { provide: PWA_CATALOG_RELOAD_GATE, useFactory: catalogReloadGate },
        // 4.47: the lists the phone updated itself, what he waits for and the
        // new episodes looked for in them (phone app only)
        { provide: PHONE_ARRIVALS, useFactory: phoneArrivals },
        // 4.65: his Firebase backup read again at each opening; 4.7: the titles
        // his PCs heard in French, once a day (phone app only)
        providePhoneHeardTitles(),
        // 4-15 (idea 15): after « Préparer », the searches he waits for run
        // again, from their chunk (never on the startup path)
        {
            provide: WAITED_SEARCHES_AFTER_UPDATE,
            useFactory: waitedSearchesAfterUpdate,
        },
        // 3R-T3: the phone reading on an account pauses this PC's downloads
        // of it that would go over its plan (desktop only, C226 b's pause)
        providePhoneDownloadPause(),
        // 3R-FIREBASE-TOUT-PETIT: the titles taken off the Home page, kept for
        // the backup, read back on a new PC (desktop only)
        provideBackupLists(),
        // 3B-GENERIQUE-SUPPRIMER: what the removed intro skip kept, cleared
        provideRemovedIntroSkipCleanup(),
        // 3R-FIREBASE-CATEGORIES-RELUES: Firebase's read-back over, the open
        // catalogs read their categories, then their content, again (desktop only)
        provideFirebaseRestoreReload(),
        // 3R-TEL-ACTEUR-TMDB-F5: the PC lends its TMDB to its phones
        provideHostedTmdb(),
        // C218 a: « Avant même de taper » on the loupe's search page, loaded
        // with it (never on the startup path).
        {
            provide: ACCOUNT_SEARCH_INITIAL,
            useValue: () =>
                import('./search-before-typing/search-before-typing.component').then(
                    (m) => m.SearchBeforeTypingComponent
                ),
        },
    ],
};
