/**
 * Which settings page each top-level form control is edited on. The save
 * bar counts staged changes and the navigation marks their pages with it.
 */
export const SETTINGS_CONTROL_SECTIONS: Readonly<Record<string, string>> = {
    language: 'general',
    coverSize: 'appearance',
    showCoverTitles: 'appearance',
    barOrder: 'appearance',
    startupBehavior: 'general',
    startupWindowMode: 'general',
    stripCountryPrefix: 'general',
    showLiveSectionTitles: 'general',
    oneLinePerChannel: 'general',
    showStalkerPortals: 'general',
    showFrenchContentOnly: 'general',
    xtreamUpdatePeriod: 'general',
    phoneUpdatePeriod: 'general',
    portalConnectivityGuard: 'general',
    waitDuringGames: 'general',
    player: 'playback',
    streamFormat: 'playback',
    showCaptions: 'playback',
    subtitlesWhenMuted: 'playback',
    subtitlesAfterBack: 'playback',
    webPlayerSharedControls: 'playback',
    playerUpNextRail: 'playback',
    seriesAutoplay: 'playback',
    playerUpNextCard: 'playback',
    detailTrailerBackdrop: 'playback',
    fullscreenChannelPanel: 'playback',
    vodAutoFailover: 'playback',
    preferredAudioLanguage: 'playback',
    preferredSubtitleLanguage: 'playback',
    filmPictureFormat: 'playback',
    seriesPictureFormat: 'playback',
    channelPictureFormat: 'playback',
    epgEnabled: 'epg',
    epgUrl: 'epg',
    epgViewMode: 'epg',
    epgOffsetMinutes: 'epg',
    preferUploadedEpgOverXtream: 'epg',
    showDashboard: 'dashboard',
    dashboardRails: 'dashboard',
    dashboardRailOrder: 'dashboard',
    tmdb: 'tmdb',
    ageRatingCountry: 'tmdb',
    m3uVodDetails: 'tmdb',
    // No `updateChannel`: About, which edited it, left Aurora (Hugo, 17 Nov
    // 2026 at 02:56 and 03:51), then the value with IPTVnator's updater
    // (C531 A).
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

/** Two chosen orders (the bar's screens, Home's rails) hold the same keys. */
export function sameOrder(a: readonly string[], b: readonly string[]): boolean {
    return a.length === b.length && a.every((key, index) => key === b[index]);
}

/** Section page of a changed path, `null` for an unmapped control. */
export function sectionOfSettingsPath(path: string): string | null {
    return SETTINGS_CONTROL_SECTIONS[path.split('.')[0]] ?? null;
}

/**
 * The rows (`data-setting-id`) whose id is not the control's name in kebab
 * case, and the leaves of the two nested groups. `null`: a stored value with
 * no row any more (the player choice, the HTML5 player alone,
 * 3R-LECTEURS-HTML5-SEUL-F5: a value kept from before counts on no card).
 * The MPV/VLC settings left the form with those players
 * (3R-LECTEURS-P18F-2-3); the hidden double-click to start a channel (C514
 * A), the theme (C99 A) and the fill behind the player (C181 a) left the app.
 */
const SETTINGS_PATH_ROWS: Readonly<Record<string, string | null>> = {
    player: null,
    // The same row on every device, the phone app's own value in it (4.43).
    phoneUpdatePeriod: 'xtream-update-period',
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
    'dashboardRails.xtreamRecentlyAdded': 'dashboard-rail-xtream-added',
    'dashboardRails.upcomingEpisodes': 'dashboard-rail-upcoming',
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
