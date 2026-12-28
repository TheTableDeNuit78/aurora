import {
    CoverSize,
    EpgViewMode,
    phoneApp,
    StartupBehavior,
} from '@iptvnator/shared/interfaces';
import {
    meetsSettingsRequirements,
    SETTINGS_SECTION_DEFINITIONS,
    settingsSectionLabelKey,
} from '@iptvnator/workspace/shell/util/settings-search';
import {
    CoverSizeOption,
    EpgViewModeOption,
    SettingsSection,
    StartupBehaviorOption,
    StartupWindowModeOption,
} from './settings.models';

export const SETTINGS_COVER_SIZE_OPTIONS: CoverSizeOption[] = [
    // The old Aurora's « très petites », also in the Films and Series
    // toolbar (C61 2 B): the pill and Settings set the same size.
    {
        value: 'xsmall' satisfies CoverSize,
        icon: 'apps',
        labelKey: 'SETTINGS.COVER_SIZE_XSMALL',
    },
    {
        value: 'small' satisfies CoverSize,
        icon: 'view_module',
        labelKey: 'SETTINGS.COVER_SIZE_SMALL',
    },
    {
        value: 'medium' satisfies CoverSize,
        icon: 'view_comfy',
        labelKey: 'SETTINGS.COVER_SIZE_MEDIUM',
    },
    {
        value: 'large' satisfies CoverSize,
        icon: 'view_quilt',
        labelKey: 'SETTINGS.COVER_SIZE_LARGE',
    },
];

export const SETTINGS_EPG_VIEW_MODE_OPTIONS: EpgViewModeOption[] = [
    {
        value: 'timeline' satisfies EpgViewMode,
        icon: 'view_timeline',
        labelKey: 'SETTINGS.EPG_VIEW_MODE_TIMELINE',
    },
    {
        value: 'list' satisfies EpgViewMode,
        icon: 'view_list',
        labelKey: 'SETTINGS.EPG_VIEW_MODE_LIST',
    },
];

export const SETTINGS_STARTUP_BEHAVIOR_OPTIONS: StartupBehaviorOption[] = [
    {
        value: StartupBehavior.FirstView,
        labelKey: 'SETTINGS.STARTUP_BEHAVIOR_FIRST_VIEW',
    },
    {
        value: StartupBehavior.RestoreLastView,
        labelKey: 'SETTINGS.STARTUP_BEHAVIOR_RESTORE_LAST_VIEW',
    },
];

export const SETTINGS_STARTUP_WINDOW_MODE_OPTIONS: StartupWindowModeOption[] = [
    {
        value: 'normal',
        labelKey: 'SETTINGS.STARTUP_WINDOW_MODE_NORMAL',
    },
    {
        value: 'maximized',
        labelKey: 'SETTINGS.STARTUP_WINDOW_MODE_MAXIMIZED',
    },
    {
        value: 'fullscreen',
        labelKey: 'SETTINGS.STARTUP_WINDOW_MODE_FULLSCREEN',
    },
];

export interface SettingsSectionVisibility {
    /** The EPG page renders: its display settings at least. */
    supportsEpg: boolean;
    /**
     * Not a phone held upright (`TOUCH_PHONE_MEDIA`): there, no Backup
     * outside the phone app, and « Serveur » is « Connexion au PC » (Hugo,
     * 7 Dec 2026 at 21:36, #2188).
     */
    supportsPcLayout: boolean;
}

export function buildSettingsSectionNavItems({
    supportsEpg,
    supportsPcLayout,
}: SettingsSectionVisibility): SettingsSection[] {
    const capabilities = {
        'epg-display': supportsEpg,
        'pc-layout': supportsPcLayout,
        'backup-page': supportsPcLayout || phoneApp() !== null,
        'phone-app': phoneApp() !== null,
        'pc-link': phoneApp() === null,
    };
    return SETTINGS_SECTION_DEFINITIONS.map((section) => ({
        id: section.id,
        label: settingsSectionLabelKey(section, supportsPcLayout),
        icon: section.icon,
        visible: meetsSettingsRequirements(section.requires, capabilities),
        ...(section.group ? { group: section.group } : {}),
    }));
}
