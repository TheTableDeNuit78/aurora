/**
 * Which settings page each top-level form control is edited on. The save
 * bar counts staged changes and the navigation marks their pages with it.
 */
export const SETTINGS_CONTROL_SECTIONS: Readonly<Record<string, string>> = {
    language: 'general',
    theme: 'appearance',
    coverSize: 'appearance',
    showCoverTitles: 'appearance',
    startupBehavior: 'general',
    startupWindowMode: 'general',
    stripCountryPrefix: 'general',
    showLiveSectionTitles: 'general',
    showFrenchContentOnly: 'general',
    xtreamUpdatePeriod: 'general',
    portalConnectivityGuard: 'general',
    player: 'playback',
    streamFormat: 'playback',
    showCaptions: 'playback',
    webPlayerSharedControls: 'playback',
    playerAmbientMode: 'playback',
    playerUpNextRail: 'playback',
    seriesAutoplay: 'playback',
    playerUpNextCard: 'playback',
    detailTrailerBackdrop: 'playback',
    fullscreenChannelPanel: 'playback',
    vodAutoFailover: 'playback',
    preferredAudioLanguage: 'playback',
    preferredSubtitleLanguage: 'playback',
    openStreamOnDoubleClick: 'playback',
    showExternalPlaybackBar: 'playback',
    mpvPlayerPath: 'playback',
    mpvPlayerArguments: 'playback',
    mpvReuseInstance: 'playback',
    vlcPlayerPath: 'playback',
    vlcPlayerArguments: 'playback',
    vlcReuseInstance: 'playback',
    epgEnabled: 'epg',
    epgUrl: 'epg',
    epgViewMode: 'epg',
    epgOffsetMinutes: 'epg',
    preferUploadedEpgOverXtream: 'epg',
    showDashboard: 'dashboard',
    dashboardRails: 'dashboard',
    remoteControl: 'remote-control',
    remoteControlPort: 'remote-control',
    tmdb: 'tmdb',
    ageRatingCountry: 'tmdb',
    m3uVodDetails: 'tmdb',
    // `updateChannel` has no page: About, which edited it, left Aurora
    // (Hugo, 17 Nov 2026 at 02:56 and 03:51). The value stays stored.
};

/**
 * Controls whose saved value only takes effect after the app restarts,
 * with the label of the row that carries the restart chip.
 */
export const SETTINGS_RESTART_CONTROLS: Readonly<Record<string, string>> = {
    startupWindowMode: 'SETTINGS.STARTUP_WINDOW_MODE',
};

/**
 * Dotted paths of the leaf values that differ between the staged form value
 * and the saved one. Nested groups (dashboard rails, TMDB) count per leaf,
 * so "3 unsaved changes" means three switches, not one group.
 */
export function diffSettingsValues(
    current: unknown,
    saved: unknown,
    path = ''
): string[] {
    if (isPlainObject(current) && isPlainObject(saved)) {
        const keys = new Set([...Object.keys(current), ...Object.keys(saved)]);
        const changed: string[] = [];
        for (const key of keys) {
            changed.push(
                ...diffSettingsValues(
                    current[key],
                    saved[key],
                    path ? `${path}.${key}` : key
                )
            );
        }
        return changed;
    }
    return JSON.stringify(current ?? null) === JSON.stringify(saved ?? null)
        ? []
        : [path];
}

/** Section page of a changed path, `null` for an unmapped control. */
export function sectionOfSettingsPath(path: string): string | null {
    return SETTINGS_CONTROL_SECTIONS[path.split('.')[0]] ?? null;
}

/**
 * The rows (`data-setting-id`) whose id is not the control's name in kebab
 * case, and the leaves of the two nested groups. `null`: a stored value with
 * no row any more (the « Recently used sources » rail, Hugo, 17 Nov 2026; the
 * theme, Aurora alone since C99 A, 20 Nov 2026; the ambient background fill,
 * gone with the player's backdrop, C181 a, 29 Nov 2026; the player choice and
 * the MPV/VLC rows, the HTML5 player alone, 3R-LECTEURS-HTML5-SEUL-F5: a value
 * kept from before counts on no card).
 */
const SETTINGS_PATH_ROWS: Readonly<Record<string, string | null>> = {
    theme: null,
    playerAmbientMode: null,
    player: null,
    openStreamOnDoubleClick: null,
    mpvPlayerPath: null,
    mpvPlayerArguments: null,
    mpvReuseInstance: null,
    vlcPlayerPath: null,
    vlcPlayerArguments: null,
    vlcReuseInstance: null,
    epgUrl: 'epg-sources',
    epgOffsetMinutes: 'epg-offset',
    preferUploadedEpgOverXtream: 'prefer-uploaded-epg',
    showCoverTitles: 'cover-titles',
    m3uVodDetails: 'tmdb-m3u-vod-details',
    'tmdb.enabled': 'tmdb-enable',
    'tmdb.apiKey': 'tmdb-api-key',
    'dashboardRails.hero': 'dashboard-hero',
    'dashboardRails.continueWatching': 'dashboard-rail-continue-watching',
    'dashboardRails.liveFavorites': 'dashboard-rail-live-favorites',
    'dashboardRails.recentlyWatchedLive': 'dashboard-rail-recent-live',
    'dashboardRails.favoriteMoviesAndSeries': 'dashboard-rail-favorite-vod',
    'dashboardRails.recentSources': null,
    'dashboardRails.xtreamRecentlyAdded': 'dashboard-rail-xtream-added',
    'dashboardRails.tmdbTrending': 'dashboard-rail-tmdb-trending',
    'dashboardRails.tmdbRecommendations': 'dashboard-rail-tmdb-recommendations',
};

/**
 * The settings row (`data-setting-id`) that edits a changed path, for its
 * « changé » chip (mock-up reglages.html, `.change`); `null` when no row of
 * a page shows it.
 */
export function settingRowOfPath(path: string): string | null {
    if (path in SETTINGS_PATH_ROWS) {
        return SETTINGS_PATH_ROWS[path];
    }
    const control = path.split('.')[0];
    if (!(control in SETTINGS_CONTROL_SECTIONS)) {
        return null;
    }
    if (control in SETTINGS_PATH_ROWS) {
        return SETTINGS_PATH_ROWS[control];
    }
    return control.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** The rows that differ from their default, from the changed paths. */
export function changedSettingRows(
    paths: readonly string[]
): ReadonlySet<string> {
    const rows = new Set<string>();
    for (const path of paths) {
        const row = settingRowOfPath(path);
        if (row) {
            rows.add(row);
        }
    }
    return rows;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
