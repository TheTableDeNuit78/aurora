import { SettingsSearchEntry } from './settings-search.types';

/** The rows of « Téléphone », the phone app's own page, in its order. */
export const PHONE_SETTINGS_SEARCH_ENTRIES: readonly SettingsSearchEntry[] = [
    {
        id: 'phone-small-window',
        section: 'phone-app',
        labelKey: 'SETTINGS.PHONE_APP.SMALL_WINDOW',
        descriptionKey: 'SETTINGS.PHONE_APP.SMALL_WINDOW_HINT',
        keywords: ['small window', 'picture in picture', 'pip'],
        requires: ['phone-app'],
    },
    {
        id: 'phone-other-player',
        section: 'phone-app',
        labelKey: 'SETTINGS.PHONE_APP.OTHER_PLAYER',
        descriptionKey: 'SETTINGS.PHONE_APP.OTHER_PLAYER_HINT',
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
        id: 'phone-wifi-only',
        section: 'phone-app',
        labelKey: 'SETTINGS.PHONE_APP.WIFI_ONLY',
        descriptionKey: 'SETTINGS.PHONE_APP.WIFI_ONLY_HINT',
        keywords: ['wifi', 'forfait', 'mobile data', 'roaming', '4g', '5g'],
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
        descriptionKey: 'SETTINGS.PHONE_APP.LOG_HINT',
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
        descriptionKey: 'SETTINGS.PHONE_APP.CLEAR_DATA_HINT',
        keywords: ['reset', 'delete', 'erase', 'wipe'],
        requires: ['phone-app'],
    },
];
