import {
    BAR_SCREEN_DEFAULT_ORDER,
    DASHBOARD_RAIL_DEFAULT_ORDER,
    DEFAULT_APP_LANGUAGE,
    DEFAULT_DASHBOARD_RAILS_SETTINGS,
    DEFAULT_TMDB_SETTINGS,
    normalizeAppLanguage,
    normalizeBarOrder,
    normalizeDashboardRailOrder,
    normalizeDashboardRailsSettings,
    normalizeEpgOffsetMinutes,
    normalizePhoneUpdatePeriod,
    normalizePreferredTrackLanguage,
    normalizeStartPictureFormat,
    normalizeStartupWindowMode,
    normalizeXtreamUpdatePeriod,
    Settings,
    type StartPictureFormat,
    StartupBehavior,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import {
    coerceProvidedDefaultOnSettings,
    resolveDefaultOnSettings,
} from './settings-opt-out.util';

/** Defaults and boot-time helpers of `SettingsStore`, split out for size. */
export const DEFAULT_SETTINGS = {
    // C316 b: the HTML5 player, the only one the sound relay serves.
    player: VideoPlayer.Html5Player,
    webPlayerSharedControls: true,
    seriesAutoplay: true,
    playerUpNextRail: true,
    playerUpNextCard: true,
    fullscreenChannelPanel: true,
    // Hugo, 30 Dec 2026 (#3297): « mettre par défaut le fait de changer de source ».
    autoFailover: true,
    // Idea 36 (C105): no preferred track language, the stream's own default.
    preferredAudioLanguage: '',
    preferredSubtitleLanguage: '',
    // Idea 4: the whole picture, as before the setting.
    filmPictureFormat: 'no',
    seriesPictureFormat: 'no',
    channelPictureFormat: 'no',
    m3uVodDetails: true,
    // Choice C33 A (Hugo, 16 Nov 2026): Aurora opens in French.
    language: DEFAULT_APP_LANGUAGE,
    showCaptions: false,
    // Idea 16: the subtitles that come by themselves.
    subtitlesWhenMuted: true,
    subtitlesAfterBack: true,
    startupBehavior: StartupBehavior.FirstView,
    startupWindowMode: 'normal',
    stripCountryPrefix: false,
    epgEnabled: true,
    epgUrl: [],
    downloadFolder: '',
    waitDuringGames: true,
    showFrenchContentOnly: true,
    // « Nouveautés » (C369 1 d): the hour, today's rhythm while in use.
    xtreamUpdatePeriod: '1h',
    // The phone app's own (4.43): once a day, 83 MB each time.
    phoneUpdatePeriod: '24h',
    showLiveSectionTitles: false,
    // Idea 44: a channel's HD, FHD, 4K and HEVC on one line of Direct.
    oneLinePerChannel: true,
    // C546 D: Stalker hidden until switched on or a portal is there.
    showStalkerPortals: false,
    showM3uPlaylists: false,
    coverSize: 'medium',
    showCoverTitles: true,
    // Idea 4 (4-20): the top bar in its order of origin.
    barOrder: [...BAR_SCREEN_DEFAULT_ORDER],
    epgViewMode: 'timeline',
    epgOffsetMinutes: 0,
    dashboardRails: DEFAULT_DASHBOARD_RAILS_SETTINGS,
    // Idea 195: Home's rails in their order of origin.
    dashboardRailOrder: [...DASHBOARD_RAIL_DEFAULT_ORDER],
    preferUploadedEpgOverXtream: false,
    trustedPrivateNetworkEpgUrls: [],
    trustedInsecureTlsHosts: [],
    tmdb: DEFAULT_TMDB_SETTINGS,
    ageRatingCountry: 'auto',
} satisfies Settings;

/**
 * C318 c (Hugo, 3 Dec 2026 at 14:18: « supprime les autres »): ArtPlayer,
 * Video.js and the embedded MPV are gone from the app, and MPV and VLC
 * (3R-LECTEURS-HTML5-SEUL-F5: HTML5 only); the names a device saved for them
 * before — strings: `VideoPlayer` holds HTML5 alone.
 */
const REMOVED_PLAYERS: readonly string[] = [
    'artplayer',
    'videojs',
    'embedded-mpv',
    'mpv',
    'vlc',
];

/**
 * C318 c: a saved ArtPlayer, Video.js, embedded MPV, MPV or VLC plays in the
 * HTML5 player at every load, the C316 b mark set or not — nothing can choose
 * them any more, so the move never undoes a choice made after it.
 */
export function isRemovedPlayer(player: unknown): boolean {
    return typeof player === 'string' && REMOVED_PLAYERS.includes(player);
}

/**
 * 3R-LECTEURS-HTML5-SEUL-F5: a removed player becomes the HTML5 one — at
 * load, at a restore and from a backup file. True when it changed `patch`.
 */
export function retireRemovedPlayer(patch: { player?: unknown }): boolean {
    if (!isRemovedPlayer(patch.player)) return false;
    patch.player = VideoPlayer.Html5Player;
    return true;
}

/**
 * C514 A (Hugo, 11 Dec 2026 at 18:26: « 514A »): IPTVnator's hidden « open a
 * channel on double-click » left the app, and one click starts a channel
 * everywhere. Shown only with MPV or VLC, it still acted with HTML5, and a
 * profile that had turned it on could no longer turn it off. The theme left
 * too (Aurora alone, C99 A, Hugo, 20 Nov 2026 at 20:49), and the blurred fill
 * behind the player (C181 a, 29 Nov 2026): nothing chose them any more. Nor
 * are the pause of a portal that does not answer, always on, the format of a
 * channel, always « auto », and Home, always there (Hugo, 30 Dec 2026, #3332). A value saved before — on this PC, in a restore
 * or a backup file — is dropped there.
 *
 * `vodAutoFailover` is `autoFailover` now, on by default (#3297): the settings
 * form had written its « off » in every profile, chosen or not, so that one
 * goes, once. An « off » chosen since is under the new name, and stays.
 */
const RETIRED_SETTINGS: readonly string[] = [
    'openStreamOnDoubleClick',
    'theme',
    'playerAmbientMode',
    'portalConnectivityGuard',
    'streamFormat',
    'showDashboard',
    'vodAutoFailover',
];

export function dropRetiredSettings(patch: object): void {
    for (const name of RETIRED_SETTINGS)
        delete (patch as Record<string, unknown>)[name];
}

/**
 * C316 b: the first move happened once per device, on the settings saved
 * before it. Since C318 c every player it moved is removed and moves at each
 * load anyway; the mark stays so a device keeps its history. Without a
 * readable mark, nothing moves back and forth.
 */
export const HTML5_PLAYER_MOVE_MARK = 'aurora:c316-html5-player';

export function playerMoveSettled(): boolean {
    try {
        return localStorage.getItem(HTML5_PLAYER_MOVE_MARK) !== null;
    } catch {
        return true;
    }
}

export function settlePlayerMove(): void {
    try {
        localStorage.setItem(HTML5_PLAYER_MOVE_MARK, '1');
    } catch {
        // No mark, no move: `playerMoveSettled` reads true without storage.
    }
}

/**
 * Which half of the settings persistence round-trip failed, if any.
 *
 * Settings live in the renderer's IndexedDB, which can be unavailable for
 * reasons the app cannot control (a second instance holding the Chromium
 * storage lock, a corrupted profile, storage blocked by security software).
 * Both failures used to be swallowed: `updateSettings` patches the in-memory
 * state before persisting, so a failed write still looked applied until the
 * next restart (issue #1156). Recording the failure lets the settings UI say
 * so instead of pretending the change stuck.
 */
export type SettingsStorageFailure = 'load' | 'save';

export interface SettingsStorageState {
    storageFailure: SettingsStorageFailure | null;
    savedTmdbApiKey: string | undefined;
}

export const TMDB_KEY_CHANGE = 'iptvnator:tmdb-key-change';

export function notifyTmdbKeyChange(): void {
    try {
        // A storage event invalidates other tabs without carrying the key.
        localStorage.setItem(TMDB_KEY_CHANGE, Math.random().toString(36));
    } catch {
        // Settings can persist in IndexedDB when localStorage is disabled.
    }
}

export function normalizeSettingsPatch(
    settings: Partial<Settings>
): Partial<Settings> {
    return {
        ...settings,
        ...(settings.language !== undefined
            ? { language: normalizeAppLanguage(settings.language) }
            : {}),
        ...coerceProvidedDefaultOnSettings(settings),
        ...(settings.dashboardRails !== undefined
            ? {
                  dashboardRails: normalizeDashboardRailsSettings(
                      settings.dashboardRails
                  ),
              }
            : {}),
        ...(settings.epgOffsetMinutes !== undefined
            ? {
                  epgOffsetMinutes: normalizeEpgOffsetMinutes(
                      settings.epgOffsetMinutes
                  ),
              }
            : {}),
        ...('preferredAudioLanguage' in settings
            ? {
                  preferredAudioLanguage: normalizePreferredTrackLanguage(
                      settings.preferredAudioLanguage
                  ),
              }
            : {}),
        ...('preferredSubtitleLanguage' in settings
            ? {
                  preferredSubtitleLanguage: normalizePreferredTrackLanguage(
                      settings.preferredSubtitleLanguage
                  ),
              }
            : {}),
        ...startPictureFormats(
            settings,
            PICTURE_FORMAT_SETTINGS.filter((name) => name in settings)
        ),
        ...('xtreamUpdatePeriod' in settings
            ? {
                  xtreamUpdatePeriod: normalizeXtreamUpdatePeriod(
                      settings.xtreamUpdatePeriod
                  ),
              }
            : {}),
        ...('phoneUpdatePeriod' in settings
            ? {
                  phoneUpdatePeriod: normalizePhoneUpdatePeriod(
                      settings.phoneUpdatePeriod
                  ),
              }
            : {}),
        ...('barOrder' in settings
            ? { barOrder: normalizeBarOrder(settings.barOrder) }
            : {}),
        ...('dashboardRailOrder' in settings
            ? {
                  dashboardRailOrder: normalizeDashboardRailOrder(
                      settings.dashboardRailOrder
                  ),
              }
            : {}),
    };
}

/**
 * The two preferred track languages of idea 36, each a code of
 * `PREFERRED_TRACK_LANGUAGES` or `''`: an old or hand-edited value never
 * reaches the players.
 */
export function normalizePreferredTrackLanguages(settings: Partial<Settings>): {
    preferredAudioLanguage: string;
    preferredSubtitleLanguage: string;
} {
    return {
        preferredAudioLanguage: normalizePreferredTrackLanguage(
            settings.preferredAudioLanguage
        ),
        preferredSubtitleLanguage: normalizePreferredTrackLanguage(
            settings.preferredSubtitleLanguage
        ),
    };
}

const PICTURE_FORMAT_SETTINGS = [
    'filmPictureFormat',
    'seriesPictureFormat',
    'channelPictureFormat',
] as const;
type PictureFormatSetting = (typeof PICTURE_FORMAT_SETTINGS)[number];

/** The start formats of idea 4, each one of `START_PICTURE_FORMATS`. */
function startPictureFormats(
    settings: Partial<Settings>,
    names: readonly PictureFormatSetting[]
): Partial<Record<PictureFormatSetting, StartPictureFormat>> {
    const formats: Partial<Record<PictureFormatSetting, StartPictureFormat>> =
        {};
    for (const name of names)
        formats[name] = normalizeStartPictureFormat(settings[name]);
    return formats;
}

const settingsKeys = Object.keys(DEFAULT_SETTINGS) as Array<
    keyof typeof DEFAULT_SETTINGS
>;
type SettingsSnapshot = {
    [Key in (typeof settingsKeys)[number]]-?: Settings[Key];
};

const nullishDefaults = [
    'playerUpNextRail',
    'playerUpNextCard',
    'fullscreenChannelPanel',
    'autoFailover',
    'm3uVodDetails',
    'stripCountryPrefix',
    'downloadFolder',
    'coverSize',
    'epgViewMode',
    'preferUploadedEpgOverXtream',
    'trustedPrivateNetworkEpgUrls',
    'trustedInsecureTlsHosts',
    'tmdb',
    'ageRatingCountry',
] as const;

type DefaultedSettings = {
    [Key in (typeof nullishDefaults)[number]]: NonNullable<Settings[Key]>;
};

export function snapshotSettings(current: Settings) {
    // Copy only supported persisted settings, excluding store state and legacy fields.
    const snapshot: Partial<
        Record<keyof SettingsSnapshot, Settings[keyof Settings]>
    > = {};
    for (const key of settingsKeys) snapshot[key] = current[key];
    for (const key of nullishDefaults) snapshot[key] ??= DEFAULT_SETTINGS[key];
    return Object.assign(
        snapshot as SettingsSnapshot & DefaultedSettings,
        resolveDefaultOnSettings(current),
        {
            startupWindowMode: normalizeStartupWindowMode(
                current.startupWindowMode
            ),
            xtreamUpdatePeriod: normalizeXtreamUpdatePeriod(
                current.xtreamUpdatePeriod
            ),
            phoneUpdatePeriod: normalizePhoneUpdatePeriod(
                current.phoneUpdatePeriod
            ),
            epgOffsetMinutes: normalizeEpgOffsetMinutes(
                current.epgOffsetMinutes
            ),
            dashboardRails: normalizeDashboardRailsSettings(
                current.dashboardRails
            ),
            dashboardRailOrder: normalizeDashboardRailOrder(
                current.dashboardRailOrder
            ),
            barOrder: normalizeBarOrder(current.barOrder),
            ...startPictureFormats(current, PICTURE_FORMAT_SETTINGS),
        },
        normalizePreferredTrackLanguages(current)
    );
}
