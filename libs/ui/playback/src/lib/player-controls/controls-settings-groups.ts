import type {
    PlayerControlsCapabilities,
    PlayerControlsState,
} from './player-controls.model';

/** The groups of the settings panel, in the order they are rendered. */
export const SETTINGS_GROUPS = [
    'version',
    'audio',
    'subtitles',
    'quality',
    'speed',
    'aspect',
] as const;

export type SettingsGroup = (typeof SETTINGS_GROUPS)[number];
export type SettingsGroupAvailability = Readonly<
    Record<SettingsGroup, boolean>
>;

/**
 * Which settings groups the current engine and stream offer. A group with
 * nothing to choose from is not rendered, exactly like the popover buttons
 * it replaces were not. `versions`: how many the live channel has (idea 44).
 */
export function getSettingsGroupAvailability(
    capabilities: PlayerControlsCapabilities,
    state: PlayerControlsState,
    versions = 0
): SettingsGroupAvailability {
    return {
        version: versions > 1,
        audio: capabilities.audioTracks && state.audioTracks.length > 1,
        // External subtitle loading keeps the group reachable with an empty
        // track list — the "Load subtitle file…" action is how the first
        // track appears.
        // The film's own subtitles, asked from it, too (C301 step 2).
        subtitles:
            (capabilities.subtitles && state.subtitleTracks.length > 0) ||
            capabilities.externalSubtitles ||
            Boolean(state.filmSubtitles),
        quality: capabilities.qualityLevels && state.qualityLevels.length > 1,
        speed: capabilities.playbackSpeed,
        aspect: capabilities.aspectRatio,
    };
}

export function anySettingsGroupAvailable(
    availability: SettingsGroupAvailability
): boolean {
    return SETTINGS_GROUPS.some((group) => availability[group]);
}
