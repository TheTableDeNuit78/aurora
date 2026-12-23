import { PLAYBACK_SETTINGS_SEARCH_ENTRIES } from './settings-search-entries-playback';
import { SETTINGS_SERVER_PHONE_LABEL_KEY } from './settings-search-sections';
import { SettingsSearchEntry } from './settings-search.types';

const DASHBOARD_KEYWORDS = ['dashboard', 'home', 'rail', 'row'];
// « serveur » too: on a phone the row reads « Connexion au PC », and no text on
// it says the word any more.
const SERVER_KEYWORDS = [
    'server',
    'serveur',
    'self-hosted',
    'nas',
    'sync',
    'docker',
];

function dashboardRail(
    id: string,
    key: string,
    keywords: readonly string[]
): SettingsSearchEntry {
    return {
        id: `dashboard-rail-${id}`,
        section: 'dashboard',
        labelKey: `SETTINGS.DASHBOARD_RAIL_${key}`,
        descriptionKey: `SETTINGS.DASHBOARD_RAIL_${key}_DESCRIPTION`,
        keywords: [...DASHBOARD_KEYWORDS, ...keywords],
        fallbackId: 'show-dashboard',
    };
}

/**
 * Every searchable settings row, in page order (section order, then row
 * order). Ties in search ranking keep this order, so results read like the
 * settings page itself. A unit test in the web app checks this list against
 * the `data-setting-id` anchors in the section templates.
 */
export const SETTINGS_SEARCH_ENTRIES: readonly SettingsSearchEntry[] = [
    {
        id: 'language',
        section: 'general',
        labelKey: 'SETTINGS.LANGUAGE',
        descriptionKey: 'SETTINGS.LANGUAGE_DESCRIPTION',
        keywords: ['language', 'locale', 'translation'],
    },
    {
        id: 'startup-behavior',
        section: 'general',
        labelKey: 'SETTINGS.STARTUP_BEHAVIOR',
        descriptionKey: 'SETTINGS.STARTUP_BEHAVIOR_DESCRIPTION',
        keywords: ['startup', 'launch', 'restore', 'last view'],
    },
    {
        id: 'startup-window-mode',
        section: 'general',
        labelKey: 'SETTINGS.STARTUP_WINDOW_MODE',
        descriptionKey: 'SETTINGS.STARTUP_WINDOW_MODE_DESCRIPTION',
        keywords: ['startup', 'window', 'fullscreen', 'maximized'],
        requires: ['startup-window-mode'],
    },
    {
        id: 'show-french-content-only',
        section: 'general',
        labelKey: 'SETTINGS.SHOW_FRENCH_CONTENT_ONLY',
        descriptionKey: 'SETTINGS.SHOW_FRENCH_CONTENT_ONLY_DESCRIPTION',
        keywords: ['language', 'french', 'foreign', 'langue', 'français'],
    },
    // The app on the PC only: the update runs in Electron alone
    // (xtream-daily-update-runtime.ts); in a browser it would change nothing
    // (Hugo, 7 Dec 2026 at 21:36, #2188; choice C395 c).
    {
        id: 'xtream-update-period',
        section: 'general',
        labelKey: 'SETTINGS.XTREAM_UPDATE_PERIOD_LABEL',
        descriptionKey: 'SETTINGS.XTREAM_UPDATE_PERIOD_DESCRIPTION',
        requires: ['desktop'],
        keywords: [
            'nouveautés',
            'nouveaux',
            'films',
            'séries',
            'mise à jour',
            'fréquence',
            'heures',
            'new',
            'update',
            'refresh',
        ],
    },
    {
        id: 'strip-country-prefix',
        section: 'general',
        labelKey: 'SETTINGS.STRIP_COUNTRY_PREFIX',
        descriptionKey: 'SETTINGS.STRIP_COUNTRY_PREFIX_DESCRIPTION',
        keywords: ['channel name', 'country', 'prefix', 'tag'],
    },
    {
        // Idea 7, C104 B: Direct's « ##### SPORT ##### » rows, hidden.
        id: 'show-live-section-titles',
        section: 'general',
        labelKey: 'SETTINGS.SHOW_LIVE_SECTION_TITLES',
        descriptionKey: 'SETTINGS.SHOW_LIVE_SECTION_TITLES_DESCRIPTION',
        keywords: [
            'section',
            'separator',
            'live',
            'channel',
            'faux titres',
            'séparateur',
            'direct',
        ],
    },
    {
        // C546 D: Stalker hidden where an account is added, until here.
        id: 'show-stalker-portals',
        section: 'general',
        labelKey: 'SETTINGS.SHOW_STALKER_PORTALS',
        descriptionKey: 'SETTINGS.SHOW_STALKER_PORTALS_DESCRIPTION',
        keywords: [
            'stalker',
            'portal',
            'portail',
            'ministra',
            'mac',
            'account',
            'compte',
        ],
    },
    {
        id: 'portal-connectivity-guard',
        section: 'general',
        labelKey: 'SETTINGS.PORTAL_CONNECTIVITY_GUARD',
        descriptionKey: 'SETTINGS.PORTAL_CONNECTIVITY_GUARD_DESCRIPTION',
        keywords: ['network', 'offline', 'connection', 'internet', 'vpn'],
        requires: ['portal-connectivity-guard'],
    },
    {
        // « Masquer ce titre » (C73 B): the list, on this device, web too.
        id: 'hidden-titles',
        section: 'general',
        labelKey: 'SETTINGS.HIDDEN_TITLES',
        descriptionKey: 'SETTINGS.HIDDEN_TITLES_DESCRIPTION',
        phoneDescriptionKey: 'SETTINGS.HIDDEN_TITLES_DESCRIPTION_PHONE',
        keywords: [
            'hidden titles',
            'hide',
            'show again',
            'masqué',
            'masqués',
            'masquer',
            'titres',
            'réafficher',
        ],
    },
    // No « theme » row: Aurora is the app's only theme (C99 A, Hugo,
    // 20 Nov 2026 at 20:49: « c99 A »), so a search for it would lead nowhere.
    {
        id: 'cover-size',
        section: 'appearance',
        labelKey: 'SETTINGS.COVER_SIZE',
        descriptionKey: 'SETTINGS.COVER_SIZE_DESCRIPTION',
        keywords: ['poster', 'cover', 'grid', 'card', 'size'],
    },
    // Not on a phone without a stylus: the titles always stay under the
    // covers there (`CoverTitlesService`).
    {
        id: 'cover-titles',
        section: 'appearance',
        labelKey: 'SETTINGS.COVER_TITLES',
        descriptionKey: 'SETTINGS.COVER_TITLES_DESCRIPTION',
        keywords: ['poster', 'cover', 'title', 'caption'],
        requires: ['hover-pointer'],
    },
    // Idea 4 (4-20): not on a phone held upright, whose bottom bar keeps
    // the mock-up's screens.
    {
        id: 'bar-order',
        section: 'appearance',
        labelKey: 'SETTINGS.BAR_ORDER',
        descriptionKey: 'SETTINGS.BAR_ORDER_DESCRIPTION',
        keywords: [
            'bar',
            'tabs',
            'order',
            'menu',
            'navigation',
            'screens',
            'barre',
            'onglets',
            'ordre',
            'écrans',
        ],
        requires: ['pc-layout'],
    },
    ...PLAYBACK_SETTINGS_SEARCH_ENTRIES,
    {
        id: 'epg-enabled',
        section: 'epg',
        labelKey: 'SETTINGS.EPG_ENABLED',
        descriptionKey: 'SETTINGS.EPG_ENABLED_DESCRIPTION',
        keywords: ['epg', 'tv guide', 'disable', 'enable', 'programme'],
        requires: ['epg-display'],
    },
    {
        id: 'epg-view-mode',
        fallbackId: 'epg-enabled',
        section: 'epg',
        labelKey: 'SETTINGS.EPG_VIEW_MODE',
        descriptionKey: 'SETTINGS.EPG_VIEW_MODE_DESCRIPTION',
        keywords: ['epg', 'tv guide', 'timeline', 'grid', 'programme'],
        requires: ['epg-display'],
    },
    {
        id: 'epg-offset',
        fallbackId: 'epg-enabled',
        section: 'epg',
        labelKey: 'SETTINGS.EPG_OFFSET_TITLE',
        descriptionKey: 'SETTINGS.EPG_OFFSET_HINT',
        keywords: ['epg', 'timezone', 'time shift', 'offset', 'hours'],
        requires: ['epg-display'],
    },
    {
        id: 'epg-sources',
        fallbackId: 'epg-enabled',
        section: 'epg',
        labelKey: 'SETTINGS.EPG_SOURCE_LIST_TITLE',
        descriptionKey: 'SETTINGS.EPG_SOURCE_FORMATS_HINT',
        keywords: ['epg', 'xmltv', 'tv guide', 'url', 'refresh', 'add'],
        requires: ['epg'],
    },
    {
        id: 'prefer-uploaded-epg',
        fallbackId: 'epg-enabled',
        section: 'epg',
        labelKey: 'SETTINGS.PREFER_UPLOADED_EPG_TITLE',
        descriptionKey: 'SETTINGS.PREFER_UPLOADED_EPG_HINT',
        keywords: ['epg', 'xmltv', 'priority', 'provider'],
        requires: ['epg'],
    },
    {
        id: 'epg-clear-data',
        fallbackId: 'epg-enabled',
        section: 'epg',
        labelKey: 'SETTINGS.CLEAR_EPG_DATA',
        descriptionKey: 'SETTINGS.CLEAR_EPG_DATA_DESCRIPTION',
        keywords: ['epg', 'clear', 'delete', 'programme', 'cache', 'reset'],
        requires: ['epg'],
    },
    {
        id: 'show-dashboard',
        section: 'dashboard',
        labelKey: 'SETTINGS.SHOW_DASHBOARD',
        descriptionKey: 'SETTINGS.SHOW_DASHBOARD_DESCRIPTION',
        keywords: ['dashboard', 'home', 'start page'],
    },
    {
        id: 'dashboard-hero',
        section: 'dashboard',
        labelKey: 'SETTINGS.DASHBOARD_HERO',
        descriptionKey: 'SETTINGS.DASHBOARD_HERO_DESCRIPTION',
        keywords: [...DASHBOARD_KEYWORDS, 'banner', 'featured'],
        fallbackId: 'show-dashboard',
    },
    dashboardRail('continue-watching', 'CONTINUE', ['resume', 'progress']),
    dashboardRail('live-favorites', 'LIVE_FAVORITES', ['favorites', 'live']),
    dashboardRail('recent-live', 'RECENT_LIVE', ['recent', 'live']),
    dashboardRail('favorite-vod', 'FAVORITE_VOD', ['favorites', 'movies']),
    // No « Sources récemment utilisées » row: that rail never shows on the
    // Home page (Hugo, 17 Nov 2026 at 21:13).
    dashboardRail('xtream-added', 'XTREAM_ADDED', ['xtream', 'new']),
    dashboardRail('upcoming', 'UPCOMING', [
        'tmdb',
        'next episode',
        'upcoming',
        'week',
        'prochain épisode',
        'semaine',
    ]),
    dashboardRail('tmdb-trending', 'TMDB_TRENDING', ['tmdb', 'trending']),
    dashboardRail('tmdb-recommendations', 'TMDB_RECOMMENDATIONS', [
        'tmdb',
        'recommendations',
    ]),
    {
        id: 'tmdb-enable',
        section: 'tmdb',
        labelKey: 'SETTINGS.TMDB_ENABLE',
        descriptionKey: 'SETTINGS.TMDB_ENABLE_DESCRIPTION',
        keywords: ['tmdb', 'themoviedb', 'metadata', 'posters', 'ratings'],
    },
    {
        id: 'tmdb-api-key',
        section: 'tmdb',
        labelKey: 'SETTINGS.TMDB_API_KEY',
        descriptionKey: 'SETTINGS.TMDB_API_KEY_DESCRIPTION',
        keywords: ['tmdb', 'api key', 'token'],
        fallbackId: 'tmdb-enable',
    },
    {
        id: 'tmdb-m3u-vod-details',
        section: 'tmdb',
        labelKey: 'SETTINGS.TMDB_M3U_VOD_DETAILS',
        descriptionKey: 'SETTINGS.TMDB_M3U_VOD_DETAILS_DESCRIPTION',
        keywords: ['tmdb', 'm3u', 'movies', 'details'],
        fallbackId: 'tmdb-enable',
    },
    {
        id: 'age-rating-country',
        section: 'tmdb',
        labelKey: 'SETTINGS.AGE_RATING_COUNTRY_LABEL',
        descriptionKey: 'SETTINGS.AGE_RATING_COUNTRY_DESCRIPTION',
        keywords: [
            'age',
            'rating',
            'classification',
            'country',
            'parental',
            'FSK',
            'MPAA',
        ],
    },
    {
        id: 'tmdb-cache',
        section: 'tmdb',
        labelKey: 'SETTINGS.TMDB_CACHE',
        descriptionKey: 'SETTINGS.TMDB_CACHE_DESCRIPTION',
        keywords: ['tmdb', 'cache', 'clear', 'storage'],
    },
    // Backup's rows are not offered on a phone held upright, save the phone
    // app's (it imports, it exports nothing yet), and « Serveur » is
    // « Connexion au PC » there (see the sections).
    {
        id: 'firebase-backup',
        section: 'backup',
        labelKey: 'SETTINGS.FIREBASE_BACKUP.TITLE',
        descriptionKey: 'SETTINGS.PHONE_FIREBASE.DESCRIPTION',
        requires: ['phone-app'],
        keywords: ['firebase', 'backup', 'restore', 'cloud', 'compte'],
    },
    {
        id: 'import-export-data',
        section: 'backup',
        labelKey: 'SETTINGS.IMPORT_EXPORT_DATA',
        phoneLabelKey: 'SETTINGS.IMPORT_DATA',
        descriptionKey: 'SETTINGS.IMPORT_EXPORT_DATA_DESCRIPTION',
        phoneDescriptionKey: 'SETTINGS.IMPORT_DATA_DESCRIPTION',
        requires: ['backup-page'],
        keywords: ['backup', 'restore', 'import', 'export', 'migrate'],
    },
    {
        id: 'phone-small-window',
        section: 'phone-app',
        labelKey: 'SETTINGS.PHONE_APP.SMALL_WINDOW',
        keywords: ['small window', 'picture in picture', 'pip'],
        requires: ['phone-app'],
    },
    {
        id: 'phone-other-player',
        section: 'phone-app',
        labelKey: 'SETTINGS.PHONE_APP.OTHER_PLAYER',
        keywords: ['vlc', 'player', 'external'],
        requires: ['phone-app'],
    },
    {
        id: 'phone-player',
        section: 'phone-app',
        labelKey: 'SETTINGS.PHONE_APP.PLAYER',
        keywords: ['vlc', 'player', 'external'],
        requires: ['phone-app'],
    },
    {
        id: 'phone-space',
        section: 'phone-app',
        labelKey: 'SETTINGS.PHONE_APP.SPACE',
        keywords: ['storage', 'cache', 'images', 'space', 'clear'],
        requires: ['phone-app'],
    },
    {
        id: 'phone-log',
        section: 'phone-app',
        labelKey: 'SETTINGS.PHONE_APP.LOG',
        keywords: ['version', 'memory', 'data', 'wifi', '4g', '5g'],
        requires: ['phone-app'],
    },
    {
        id: 'phone-trouble',
        section: 'phone-app',
        labelKey: 'SETTINGS.PHONE_APP.TROUBLE',
        keywords: ['crash', 'report', 'diagnostics', 'debug', 'update'],
        requires: ['phone-app'],
    },
    {
        id: 'phone-clear-data',
        section: 'phone-app',
        labelKey: 'SETTINGS.PHONE_APP.CLEAR_DATA',
        keywords: ['reset', 'delete', 'erase', 'wipe'],
        requires: ['phone-app'],
    },
    // The PC shares its library and never joins another server (C572 A): its
    // row is its own server; the phone’s is the address and the code.
    {
        id: 'hosted-server',
        section: 'server',
        labelKey: 'HOSTED_SERVER.TITLE',
        descriptionKey: 'HOSTED_SERVER.DESCRIPTION',
        requires: ['desktop'],
        keywords: [
            'server',
            'self-hosted',
            'phone',
            'mobile',
            'téléphone',
            'qr',
            'code',
            'lan',
        ],
    },
    {
        id: 'source-server',
        section: 'server',
        labelKey: 'SOURCE_SYNC.TITLE',
        phoneLabelKey: SETTINGS_SERVER_PHONE_LABEL_KEY,
        descriptionKey: 'SOURCE_SYNC.DESCRIPTION',
        requires: ['browser-page'],
        keywords: [...SERVER_KEYWORDS, 'NAS', 'sync', 'sources'],
    },
    {
        id: 'remove-all-playlists',
        section: 'backup',
        labelKey: 'SETTINGS.REMOVE_ALL',
        descriptionKey: 'SETTINGS.REMOVE_ALL_DESCRIPTION',
        requires: ['pc-layout'],
        keywords: ['reset', 'delete', 'remove', 'wipe', 'playlists'],
    },
    // The About page is hidden (Hugo, 17 Nov 2026 at 02:42), so its version
    // and update rows are not offered. The TMDB credit is gone from the TMDB
    // page (Hugo, 6 Dec 2026 at 23:05; choice C374 A at 23:11), so its search
    // row is gone too.
    // No "community" or "support" rows: Aurora's About page no longer links to
    // IPTVnator's GitHub, blog, Telegram or donations (Hugo, 17 Nov 2026 at 02:25).
];
