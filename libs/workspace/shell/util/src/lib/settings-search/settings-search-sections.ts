import {
    SettingsNavGroup,
    SettingsSectionDefinition,
} from './settings-search.types';

/** « Serveur »'s name on a phone held upright: « Connexion au PC ». */
export const SETTINGS_SERVER_PHONE_LABEL_KEY = 'SETTINGS.NAV_SERVER_PHONE';

/** Settings navigation groups in display order. */
export const SETTINGS_NAV_GROUPS: readonly {
    readonly id: SettingsNavGroup;
    readonly labelKey: string;
}[] = [
    { id: 'app', labelKey: 'SETTINGS.NAV_GROUP_APP' },
    { id: 'library', labelKey: 'SETTINGS.NAV_GROUP_LIBRARY' },
    { id: 'devices', labelKey: 'SETTINGS.NAV_GROUP_DEVICES' },
    { id: 'data', labelKey: 'SETTINGS.NAV_DATA' },
];

/**
 * Settings section pages in navigation order. Single source for the settings
 * page navigation and the settings search index.
 * Sections without a group are pinned to the navigation footer.
 *
 * No About page: Aurora hid it (Hugo, 17 Nov 2026 at 02:42: « il faudrait le
 * cacher »), then deleted it on his word at 02:56. No navigation, search
 * result, command or URL leads to it; the TMDB credit lives on the TMDB page.
 *
 * No parental lock page: Aurora has no parental lock (Hugo, 17 Nov 2026 at
 * 03:19: « j'aimerais aussi enlever le contrôle parental de l'application »).
 */
export const SETTINGS_SECTION_DEFINITIONS: readonly SettingsSectionDefinition[] =
    [
        {
            id: 'general',
            navLabelKey: 'SETTINGS.NAV_GENERAL',
            icon: 'tune',
            group: 'app',
        },
        {
            id: 'appearance',
            navLabelKey: 'SETTINGS.CARD_APPEARANCE',
            icon: 'palette',
            group: 'app',
        },
        {
            id: 'playback',
            navLabelKey: 'SETTINGS.NAV_PLAYBACK',
            icon: 'play_circle',
            group: 'app',
        },
        {
            id: 'epg',
            navLabelKey: 'SETTINGS.NAV_EPG',
            icon: 'calendar_month',
            requires: ['epg-display'],
            group: 'app',
        },
        {
            id: 'dashboard',
            navLabelKey: 'SETTINGS.NAV_DASHBOARD',
            icon: 'dashboard',
            group: 'app',
        },
        {
            id: 'tmdb',
            navLabelKey: 'SETTINGS.NAV_TMDB',
            icon: 'movie',
            group: 'library',
        },
        // What the phone app takes and keeps itself (APK-MOBILE.md, 3.16).
        {
            id: 'phone-app',
            navLabelKey: 'SETTINGS.NAV_PHONE_APP',
            icon: 'smartphone',
            requires: ['phone-app'],
            group: 'devices',
        },
        // On a phone held upright, « Serveur » is « Connexion au PC », and
        // Backup is not offered: in server mode the phone's accounts are the
        // PC's (Hugo, 7 Dec 2026 at 21:36, #2188; choice C395 c). The phone
        // app has it, for the Firebase backup it reads itself (Hugo, 23 Dec
        // 2026 at 03:22, #367: « Tout doit se gérer directement dans
        // l'application »).
        {
            id: 'server',
            navLabelKey: 'SOURCE_SYNC.TITLE',
            phoneNavLabelKey: SETTINGS_SERVER_PHONE_LABEL_KEY,
            icon: 'dns',
            requires: ['pc-link'],
            group: 'data',
        },
        {
            id: 'backup',
            navLabelKey: 'SETTINGS.NAV_BACKUP',
            icon: 'backup',
            requires: ['backup-page'],
            group: 'data',
        },
    ];

/** The section's name where it is shown: the phone's when it has one. */
export function settingsSectionLabelKey(
    section: Pick<
        SettingsSectionDefinition,
        'navLabelKey' | 'phoneNavLabelKey'
    >,
    pcLayout: boolean
): string {
    return pcLayout === true
        ? section.navLabelKey
        : (section.phoneNavLabelKey ?? section.navLabelKey);
}

export function meetsSettingsRequirements(
    requires: SettingsSectionDefinition['requires'],
    capabilities: Readonly<Record<string, boolean>>
): boolean {
    return (requires ?? []).every((requirement) => capabilities[requirement]);
}
