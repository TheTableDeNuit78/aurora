import { Language } from './language.enum';
import type { StartPictureFormat } from './start-picture-format';
import { StreamFormat } from './stream-format.enum';
import { TmdbSettings } from './tmdb.interface';

/**
 * Contains all types of supported video players
 */
export enum VideoPlayer {
    Html5Player = 'html5',
    // C318 c (Hugo, 3 Dec 2026 at 14:18): every other player left (ArtPlayer,
    // Video.js, MPV, VLC); a device that saved one plays in the HTML5 player
    // (`isRemovedPlayer`, settings store).
}

export enum StartupBehavior {
    FirstView = 'first-view',
    RestoreLastView = 'restore-last-view',
}

/**
 * How the desktop window is presented when the app launches. Electron only.
 *
 * Persisted like every other setting in the renderer and mirrored into the
 * main-process config file by the `SETTINGS_UPDATE` handler, because the
 * window is created before the renderer exists — so a change applies on the
 * next launch. `--fullscreen` on the command line forces `'fullscreen'` for
 * that launch only, and F11 toggles fullscreen at any time.
 */
export type StartupWindowMode = 'normal' | 'maximized' | 'fullscreen';

export const STARTUP_WINDOW_MODES: readonly StartupWindowMode[] = [
    'normal',
    'maximized',
    'fullscreen',
];

/**
 * Collapses anything that is not a known mode to `'normal'`. Shared by the
 * renderer form and the main-process mirror so junk never reaches the
 * config file or the window options.
 */
export function normalizeStartupWindowMode(value: unknown): StartupWindowMode {
    return STARTUP_WINDOW_MODES.includes(value as StartupWindowMode)
        ? (value as StartupWindowMode)
        : 'normal';
}

/**
 * « Nouveautés » (3R-NOUVEAUTES-REGLAGE, C369 1 d; Hugo, 7 Dec 2026 at
 * 02:20: « 1 heure, 6 heures, 12 heures ou 24 heures »): how often the new
 * films and series are looked for while he uses the app. Left alone, never
 * more often than every 6 h (`periodFor`, the update's runtime).
 */
export type XtreamUpdatePeriod = '1h' | '6h' | '12h' | '24h';

export const XTREAM_UPDATE_PERIODS: readonly XtreamUpdatePeriod[] = [
    '1h',
    '6h',
    '12h',
    '24h',
];

const HOUR_MS = 60 * 60 * 1000;

export const XTREAM_UPDATE_PERIOD_MS: Readonly<
    Record<XtreamUpdatePeriod, number>
> = {
    '1h': HOUR_MS,
    '6h': 6 * HOUR_MS,
    '12h': 12 * HOUR_MS,
    '24h': 24 * HOUR_MS,
};

/** Anything else — missing, an older or hand-edited value — is the hour. */
export function normalizeXtreamUpdatePeriod(
    value: unknown,
    otherwise: XtreamUpdatePeriod = '1h'
): XtreamUpdatePeriod {
    return XTREAM_UPDATE_PERIODS.includes(value as XtreamUpdatePeriod)
        ? (value as XtreamUpdatePeriod)
        : otherwise;
}

/** The phone app's own (`phoneUpdatePeriod`): anything else is the day. */
export const normalizePhoneUpdatePeriod = (
    value: unknown
): XtreamUpdatePeriod => normalizeXtreamUpdatePeriod(value, '24h');

/**
 * Idea 4 (4-20; Hugo, 9 Dec 2026 at 20:29: « Numéro 4. Je le veux. »): the
 * screens of the top bar he can put in his own order, in Settings ▸
 * Appearance. « Comptes » is not one of them: it ends the bar, always (Hugo,
 * 3 Dec 2026 at 11:47), and « Playlists M3U » lives under « ⋯ ».
 */
export type BarScreenKey =
    | 'home'
    | 'movies'
    | 'series'
    | 'live'
    | 'favorites'
    | 'downloads'
    | 'history';

/** The order of origin: the old Aurora's bar (`notes/ecrans-ancien/barre.md`). */
export const BAR_SCREEN_DEFAULT_ORDER: readonly BarScreenKey[] = [
    'home',
    'movies',
    'series',
    'live',
    'favorites',
    'downloads',
    'history',
];

/**
 * Any saved value as every key of `origin`, each once: unknown names and
 * repeats dropped; a missing key (an older or hand-edited value, a screen or
 * a rail added later) back right after the one it follows in the order of
 * origin, wherever that one stands — at the start if none of those is there.
 */
function normalizeChosenOrder<Key extends string>(
    value: unknown,
    origin: readonly Key[]
): Key[] {
    const order: Key[] = [];
    if (Array.isArray(value)) {
        for (const key of value) {
            if (origin.includes(key as Key) && !order.includes(key as Key)) {
                order.push(key as Key);
            }
        }
    }
    origin.forEach((key, index) => {
        if (order.includes(key)) return;
        let after = -1;
        for (let previous = index - 1; previous >= 0; previous--) {
            after = order.indexOf(origin[previous]);
            if (after !== -1) break;
        }
        order.splice(after + 1, 0, key);
    });
    return order;
}

/** The seven screens of the top bar, in the saved order. */
export function normalizeBarOrder(value: unknown): BarScreenKey[] {
    return normalizeChosenOrder(value, BAR_SCREEN_DEFAULT_ORDER);
}

/** `xsmall`: the old Aurora's « très petites » (C61 2 B). */
export type CoverSize = 'xsmall' | 'small' | 'medium' | 'large';

/** Rendering of the live EPG panel under the player. */
export type EpgViewMode = 'timeline' | 'list';

export interface DashboardRailsSettings {
    hero: boolean;
    continueWatching: boolean;
    liveFavorites: boolean;
    recentlyWatchedLive: boolean;
    /**
     * « Cette semaine dans tes séries » (idea 77): the next episodes of the
     * series he watches or starred (needs the TMDB opt-in)
     */
    upcomingEpisodes: boolean;
    favoriteMoviesAndSeries: boolean;
    xtreamRecentlyAdded: boolean;
    /** TMDB "Trending this week" rail (needs the TMDB opt-in; Electron) */
    tmdbTrending: boolean;
    /**
     * TMDB "Because you watched" rail seeded from recently watched
     * movies/series (needs the TMDB opt-in; Electron)
     */
    tmdbRecommendations: boolean;
}

export const DEFAULT_DASHBOARD_RAILS_SETTINGS: DashboardRailsSettings = {
    hero: true,
    continueWatching: true,
    liveFavorites: true,
    recentlyWatchedLive: true,
    upcomingEpisodes: true,
    favoriteMoviesAndSeries: true,
    xtreamRecentlyAdded: true,
    tmdbTrending: true,
    tmdbRecommendations: true,
};

/**
 * Idea 195: the rails of Home he can put in his own order, in Settings ▸
 * Dashboard. The featured film (`hero`) is not one of them: it opens the
 * page. `xtreamRecentlyAdded` is two rails, films then series: one switch
 * shows them, they move together.
 */
export type DashboardRailKey = Exclude<keyof DashboardRailsSettings, 'hero'>;

/**
 * The order of origin: what he resumes at the very top (Hugo, 17 Nov 2026 at
 * 20:22), the week of his series right under it (idea 77), then the old
 * Aurora's order.
 */
export const DASHBOARD_RAIL_DEFAULT_ORDER: readonly DashboardRailKey[] = [
    'continueWatching',
    'recentlyWatchedLive',
    'upcomingEpisodes',
    'liveFavorites',
    'favoriteMoviesAndSeries',
    'xtreamRecentlyAdded',
    'tmdbRecommendations',
    'tmdbTrending',
];

/** Every rail of Home, in the saved order; a hidden one keeps its place. */
export function normalizeDashboardRailOrder(
    value: unknown
): DashboardRailKey[] {
    return normalizeChosenOrder(value, DASHBOARD_RAIL_DEFAULT_ORDER);
}

export type DashboardRailsSettingsInput = Partial<
    Record<keyof DashboardRailsSettings, boolean | null | undefined>
>;

export function normalizeDashboardRailsSettings(
    settings?: DashboardRailsSettingsInput | null
): DashboardRailsSettings {
    const normalized = { ...DEFAULT_DASHBOARD_RAILS_SETTINGS };

    if (!settings) {
        return normalized;
    }

    const keys = Object.keys(
        DEFAULT_DASHBOARD_RAILS_SETTINGS
    ) as (keyof DashboardRailsSettings)[];
    for (const key of keys) {
        if (typeof settings[key] === 'boolean') {
            normalized[key] = settings[key];
        }
    }

    return normalized;
}

/**
 * Describes all available settings options of the application
 */
export interface Settings {
    player: VideoPlayer;
    /**
     * Use the app's shared controls in the HTML5 player.
     * Default ON: a missing value means the user never chose, and gets the
     * shared controls; only an explicit false keeps the legacy vendor chrome.
     */
    webPlayerSharedControls?: boolean;
    /**
     * Play a title's trailer, muted, behind the movie or series details a
     * few seconds after the page opens. Off by default.
     */
    detailTrailerBackdrop?: boolean;
    /** Automatically play the next Xtream or Stalker episode inline. Default on. */
    seriesAutoplay?: boolean;
    /**
     * Dock the inline series player to the left and show an "Up Next"
     * episode rail in the leftover stage column on wide windows. On by
     * default (the rail only appears when there is genuinely unused space);
     * missing values mean enabled. Only affects the built-in web players.
     */
    playerUpNextRail?: boolean;
    /**
     * Show the "Up next" card in the shared player controls shortly before a
     * series episode ends. On by default; missing values mean enabled.
     */
    playerUpNextCard?: boolean;
    /**
     * Slide the live channel list over the video in fullscreen — resting the
     * mouse on the left edge, tapping that edge on touch, or pressing `C` —
     * so a channel can be switched without leaving fullscreen. On by
     * default; missing values mean enabled. Applies to the shared player
     * controls of the HTML5 player.
     */
    fullscreenChannelPanel?: boolean;
    /**
     * When a movie fails to play and the same film exists in another imported
     * playlist, switch to it automatically instead of showing the error.
     *
     * Off by default and deliberately opt-in: another source can carry a
     * different dub or cut, so switching is never silent — the toast always
     * announces it and offers an undo. Each source is tried at most once per
     * session, so this cannot loop.
     */
    vodAutoFailover?: boolean;
    /**
     * The audio track chosen first when a title has one in this language
     * (idea 36, C105; Hugo, 22 Nov 2026 at 14:56): an ISO 639-1 code of
     * `PREFERRED_TRACK_LANGUAGES`, `''` for none (the stream's own default
     * track). A missing value means none.
     */
    preferredAudioLanguage?: string;
    /**
     * The subtitles shown first when a title has them in this language (idea
     * 36): a code of `PREFERRED_TRACK_LANGUAGES`, `''` for none. A missing
     * value means none.
     */
    preferredSubtitleLanguage?: string;
    /**
     * The picture format a film, a series (its episodes) or a channel starts
     * in (idea 4): one of `START_PICTURE_FORMATS`. A title whose format was
     * chosen by hand in the player keeps its own. A missing value means the
     * whole picture.
     */
    filmPictureFormat?: StartPictureFormat;
    seriesPictureFormat?: StartPictureFormat;
    channelPictureFormat?: StartPictureFormat;
    /**
     * Present M3U entries recognized as movie files (by URL shape) in the
     * VOD detail view with TMDB metadata instead of the EPG zone. On by
     * default; missing values mean enabled. Only takes effect while TMDB
     * enrichment itself is enabled — without it there is no metadata to
     * show, so recognition never runs.
     */
    m3uVodDetails?: boolean;
    /** Global programme guide opt-out; missing means enabled. */
    epgEnabled?: boolean;
    epgUrl: string[];
    streamFormat: StreamFormat;
    language: Language;
    showCaptions: boolean;
    /**
     * Show the subtitles while the sound is cut in the player (idea 16). On
     * by default; missing values mean enabled.
     */
    subtitlesWhenMuted?: boolean;
    /**
     * Show them after a jump back of 30 s or less, up to where the film was
     * (idea 16). On by default; missing values mean enabled.
     */
    subtitlesAfterBack?: boolean;
    showDashboard: boolean;
    startupBehavior: StartupBehavior;
    /**
     * Desktop window presentation at launch: normal (last size), maximized,
     * or fullscreen. Electron only and applied on the next launch; a missing
     * value means `'normal'`. F11 leaves or re-enters fullscreen.
     */
    startupWindowMode?: StartupWindowMode;
    /** Strip country/group prefixes like "US | " or "UK - " from channel names */
    stripCountryPrefix?: boolean;
    // The MPV/VLC paths, arguments and reuse switches left with the players
    // outside the app (3R-LECTEURS-P18F-2-3): a value saved before stays on
    // the PC, read by nothing, and the store's snapshot never carries it.
    // The remote control's switch and port too (3R-TELECOMMANDE-SUPPRIMER-F5),
    // and IPTVnator's update channel (3R-CODE-MORT-MAJ-DEBRANCHEES-F1). The
    // theme (Aurora alone, C99 A) and the fill behind the player (C181 a)
    // too: the store drops a value saved before (`RETIRED_SETTINGS`).
    /** Custom download folder path (uses system Downloads folder if not set) */
    downloadFolder?: string;
    /** Desktop Xtream/Stalker request cooldown. Default on; applies on Save. */
    portalConnectivityGuard?: boolean;
    /** Idea 148, Windows only: downloads and updates wait while he plays. Default on. */
    waitDuringGames?: boolean;
    /**
     * Hide the categories and titles of another language from the catalog
     * lists, the dashboard, the search and the recently added rails (Hugo,
     * 17 Nov 2026: « Français seul, coché d'office »), and since C56 B from
     * the favorites and the history too, hidden, never deleted. Default on;
     * only an explicit `false` shows everything. Shared by both PCs, the
     * latest change wins (C426 B, `SHARED_APP_SETTINGS`).
     */
    showFrenchContentOnly?: boolean;
    /**
     * « Nouveautés »: how often the new films and series are looked for
     * while Hugo uses the app (C369 1 d). Default and any unknown value:
     * `'1h'` (`normalizeXtreamUpdatePeriod`); read at each pass, so a new
     * choice applies without a restart.
     */
    xtreamUpdatePeriod?: XtreamUpdatePeriod;
    /**
     * The same choice in the phone app (the mobile app, 4.43; Hugo, 23 Dec
     * 2026 at 23:30: « je valide »), apart: each phone already holds the
     * PC's `'1h'`, its default, that he never chose there, and each update
     * reads 83 MB again. Default and any unknown value: `'24h'`.
     */
    phoneUpdatePeriod?: XtreamUpdatePeriod;
    /**
     * Show Direct's section titles, the « ##### SPORT ##### » rows a provider
     * files among its channels with nothing to play (idea 7, C104 B; Hugo,
     * 22 Nov 2026 at 14:56). Default off: hidden from Direct, kept in the
     * database.
     */
    showLiveSectionTitles?: boolean;
    /**
     * « Une seule ligne par chaîne » (idea 44): Direct shows « CANAL+ » once,
     * a small menu on it chooses HD, FHD, 4K or HEVC. Default on; off, a row
     * per version, as the provider files them.
     */
    oneLinePerChannel?: boolean;
    /**
     * « Portails Stalker » (C546 D; Hugo, 14 Dec 2026 at 13:28 and 13:35:
     * « juste le désactiver […] dans un paramètre », « Je valide pour
     * Stalker »): Stalker shows where an account is added. Default off:
     * hidden while no Stalker account exists (`stalkerPortalsShown`); its
     * code stays, and an account already there always shows.
     */
    showStalkerPortals?: boolean;
    /** Cover/poster sizing preset applied across grids and rails */
    coverSize?: CoverSize;
    /**
     * Titles under movie/series covers. Default on; only an explicit false
     * switches VOD, series, favorites and recent grids to a posters-only
     * wall whose title appears as an overlay on hover/focus. Live channel
     * grids, search results and the dashboard rails always keep their
     * labels: logos are often missing, a search answers by name, and rails
     * carry meta rows the overlay cannot hold.
     */
    showCoverTitles?: boolean;
    /**
     * The order of the top bar's screens (idea 4), chosen in Settings ▸
     * Appearance. Always the seven of `BAR_SCREEN_DEFAULT_ORDER` once read
     * (`normalizeBarOrder`); absent, the order of origin.
     */
    barOrder?: BarScreenKey[];
    /** Live EPG panel layout: horizontal timeline (default) or vertical list */
    epgViewMode?: EpgViewMode;
    /**
     * Display-only correction, in whole minutes, for guides whose provider
     * labels programme times with the wrong timezone. Clamped to ±720 by
     * `normalizeEpgOffsetMinutes`; the two equivalent ways of applying it are
     * documented in `epg-display-offset.util.ts`. Shown wherever a guide
     * exists, XMLTV or a portal's own (`SettingsFormFacade.supportsEpgDisplay`),
     * like `epgViewMode`.
     */
    epgOffsetMinutes?: number;
    /** Per-rail dashboard visibility preferences. Missing keys default on. */
    dashboardRails?: DashboardRailsSettings;
    /**
     * The order of Home's rails (idea 195), chosen in Settings ▸ Dashboard.
     * Always all of `DASHBOARD_RAIL_DEFAULT_ORDER` once read
     * (`normalizeDashboardRailOrder`); absent, the order of origin.
     */
    dashboardRailOrder?: DashboardRailKey[];
    /**
     * When true, the locally-parsed XMLTV programs (loaded from `epgUrl`)
     * take precedence over the Xtream provider's EPG for live TV channels.
     * When false (default), the Xtream provider's EPG is preferred and
     * XMLTV is consulted only when the provider returns no programs.
     * Only meaningful for Xtream playlists in Electron.
     */
    preferUploadedEpgOverXtream?: boolean;
    /**
     * Exact EPG source URLs the user has allowed to resolve to private/LAN
     * network addresses. Kept source-scoped instead of disabling SSRF
     * protection globally.
     */
    trustedPrivateNetworkEpgUrls?: string[];
    /**
     * Lowercase hostnames whose invalid TLS certificates the user has chosen
     * to trust. This is host-scoped and does not disable TLS validation for
     * unrelated playlist or EPG hosts.
     */
    trustedInsecureTlsHosts?: string[];
    /**
     * Opt-in TMDB metadata enrichment for VOD/series detail views.
     * Disabled by default because enrichment sends content titles to TMDB.
     */
    tmdb?: TmdbSettings;
    /** ISO country for age classifications; auto follows the UI language. */
    ageRatingCountry?: string;
}
