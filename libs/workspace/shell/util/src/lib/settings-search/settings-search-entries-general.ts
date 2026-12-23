import { SettingsSearchEntry } from './settings-search.types';

/** The rows of Settings › General, in the page's order. */
export const GENERAL_SETTINGS_SEARCH_ENTRIES: readonly SettingsSearchEntry[] = [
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
        // Idea 44: a channel's HD, FHD, 4K and HEVC on one line of Direct.
        id: 'one-line-per-channel',
        section: 'general',
        labelKey: 'SETTINGS.ONE_LINE_PER_CHANNEL',
        descriptionKey: 'SETTINGS.ONE_LINE_PER_CHANNEL_DESCRIPTION',
        keywords: [
            'channel',
            'version',
            'quality',
            'duplicate',
            'chaîne',
            'qualité',
            'doublon',
            'HD',
            'FHD',
            '4K',
            'HEVC',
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
];
