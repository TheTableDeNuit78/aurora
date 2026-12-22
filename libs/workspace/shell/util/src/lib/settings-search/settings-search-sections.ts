import {
    SettingsNavGroup,
    SettingsSectionDefinition,
} from './settings-search.types';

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
 * page navigation, the settings search index and the command palette.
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
        {
            id: 'remote-control',
            navLabelKey: 'SETTINGS.NAV_REMOTE',
            icon: 'smartphone',
            requires: ['remote-control'],
            group: 'devices',
        },
        {
            id: 'server',
            navLabelKey: 'SOURCE_SYNC.TITLE',
            icon: 'dns',
            group: 'data',
        },
        {
            id: 'backup',
            navLabelKey: 'SETTINGS.NAV_BACKUP',
            icon: 'backup',
            group: 'data',
        },
    ];

export function meetsSettingsRequirements(
    requires: SettingsSectionDefinition['requires'],
    capabilities: Readonly<Record<string, boolean>>
): boolean {
    return (requires ?? []).every((requirement) => capabilities[requirement]);
}
