import {
    CoverSize,
    EpgViewMode,
    StartupBehavior,
    StartupWindowMode,
    Theme,
    ThemePreset,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';

/** Where an unknown or unavailable section param leads. */
export const SETTINGS_DEFAULT_SECTION = 'general';

/**
 * The summary the settings open on (mock-up reglages.html, frame 1): a card
 * per section. Not a section of its own — it has no pill and no settings.
 */
export const SETTINGS_OVERVIEW_SECTION = 'overview';

export interface SettingsSection {
    id: string;
    label: string;
    icon: string;
    visible: boolean;
    /** Navigation group; absent for sections pinned to the nav footer. */
    group?: string;
}

export interface ThemeOption {
    value: Theme;
    presetId?: ThemePreset['id'];
    labelKey: string;
}

export interface StartupBehaviorOption {
    value: StartupBehavior;
    labelKey: string;
}

export interface StartupWindowModeOption {
    value: StartupWindowMode;
    labelKey: string;
}

export interface CoverSizeOption {
    value: CoverSize;
    icon: string;
    labelKey: string;
}

export interface EpgViewModeOption {
    value: EpgViewMode;
    icon: string;
    labelKey: string;
}

export interface SettingsPlayerOption {
    id: VideoPlayer;
    labelKey: string;
}

export interface SettingsPlaylistDeleteSummary {
    total: number;
    m3u: number;
    xtream: number;
    stalker: number;
}
