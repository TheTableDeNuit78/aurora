import { PHONE_UPRIGHT_MEDIA } from './phone-upright';

const EPISODE_VIEW_MODE_KEY = 'iptvnator_episode_view_mode';

export type EpisodeViewMode = 'grid' | 'list';

/** The viewer's saved list/grid choice for episodes; list by default. */
export function readSavedEpisodeViewMode(): EpisodeViewMode {
    try {
        return localStorage.getItem(EPISODE_VIEW_MODE_KEY) === 'grid'
            ? 'grid'
            : 'list';
    } catch {
        return 'list';
    }
}

/** Keeps the viewer's list/grid choice for the next series. */
export function saveEpisodeViewMode(mode: EpisodeViewMode): void {
    localStorage.setItem(EPISODE_VIEW_MODE_KEY, mode);
}

/**
 * The layout the episodes will open in, for the placeholders shown before
 * the season container: a phone held upright always lists them (C394 b,
 * Hugo, 7 Dec 2026 at 21:07), anywhere else the saved choice.
 */
export function openingEpisodeViewMode(): EpisodeViewMode {
    const phone =
        typeof globalThis.matchMedia === 'function' &&
        globalThis.matchMedia(PHONE_UPRIGHT_MEDIA).matches;
    return phone ? 'list' : readSavedEpisodeViewMode();
}
