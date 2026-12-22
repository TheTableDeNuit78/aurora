import { SettingsSearchEntry } from './settings-search.types';

const MPV = ['mpv', 'external player'];
const VLC = ['vlc', 'external player'];

/** Playback section rows, in page order: Player, Watching, Xtream, Desktop. */
export const PLAYBACK_SETTINGS_SEARCH_ENTRIES: readonly SettingsSearchEntry[] =
    [
        {
            id: 'video-player',
            section: 'playback',
            labelKey: 'SETTINGS.VIDEO_PLAYER_LABEL',
            descriptionKey: 'SETTINGS.VIDEO_PLAYER_DESCRIPTION',
            keywords: ['player', 'engine', 'mpv', 'vlc', 'html5'],
        },
        {
            id: 'web-player-shared-controls',
            section: 'playback',
            labelKey: 'SETTINGS.WEB_PLAYER_SHARED_CONTROLS',
            descriptionKey: 'SETTINGS.WEB_PLAYER_SHARED_CONTROLS_DESCRIPTION',
            keywords: ['controls', 'overlay', 'skin'],
            fallbackId: 'video-player',
        },
        // C181 a (Hugo, 29 Nov 2026 at 00:35): « Ambient background fill » is gone —
        // S2-7 took the blurred backdrop away, so nothing reads it any more. The saved
        // field stays (settings-store.defaults.ts) so an older profile still loads.
        {
            id: 'external-player-double-click',
            section: 'playback',
            labelKey: 'SETTINGS.OPEN_EXTERNAL_PLAYER_ON_DOUBLE_CLICK',
            descriptionKey:
                'SETTINGS.OPEN_EXTERNAL_PLAYER_ON_DOUBLE_CLICK_DESCRIPTION',
            keywords: ['double click', ...MPV, ...VLC],
            requires: ['managed-external-players'],
            fallbackId: 'video-player',
        },
        {
            id: 'mpv-player-path',
            section: 'playback',
            labelKey: 'SETTINGS.MPV_PLAYER_PATH_LABEL',
            descriptionKey: 'SETTINGS.MPV_PLAYER_PATH_DESCRIPTION',
            keywords: [...MPV, 'path', 'executable', 'binary'],
            requires: ['external-player-paths'],
            fallbackId: 'video-player',
        },
        {
            id: 'mpv-player-arguments',
            section: 'playback',
            labelKey: 'SETTINGS.MPV_PLAYER_ARGUMENTS_LABEL',
            descriptionKey: 'SETTINGS.MPV_PLAYER_ARGUMENTS_DESCRIPTION',
            keywords: [...MPV, 'arguments', 'flags', 'command line'],
            requires: ['external-player-paths'],
            fallbackId: 'video-player',
        },
        {
            id: 'mpv-reuse-instance',
            section: 'playback',
            labelKey: 'SETTINGS.MPV_REUSE_INSTANCE_LABEL',
            descriptionKey: 'SETTINGS.MPV_REUSE_INSTANCE_DESCRIPTION',
            keywords: [...MPV, 'single window', 'instance'],
            requires: ['external-player-paths'],
            fallbackId: 'video-player',
        },
        {
            id: 'vlc-player-path',
            section: 'playback',
            labelKey: 'SETTINGS.VLC_PLAYER_PATH_LABEL',
            descriptionKey: 'SETTINGS.VLC_PLAYER_PATH_DESCRIPTION',
            keywords: [...VLC, 'path', 'executable', 'binary'],
            requires: ['external-player-paths'],
            fallbackId: 'video-player',
        },
        {
            id: 'vlc-player-arguments',
            section: 'playback',
            labelKey: 'SETTINGS.VLC_PLAYER_ARGUMENTS_LABEL',
            descriptionKey: 'SETTINGS.VLC_PLAYER_ARGUMENTS_DESCRIPTION',
            keywords: [...VLC, 'arguments', 'flags', 'command line'],
            requires: ['external-player-paths'],
            fallbackId: 'video-player',
        },
        {
            id: 'vlc-reuse-instance',
            section: 'playback',
            labelKey: 'SETTINGS.VLC_REUSE_INSTANCE_LABEL',
            descriptionKey: 'SETTINGS.VLC_REUSE_INSTANCE_DESCRIPTION',
            keywords: [...VLC, 'single window', 'instance'],
            requires: ['external-player-paths'],
            fallbackId: 'video-player',
        },
        {
            id: 'show-captions',
            section: 'playback',
            labelKey: 'SETTINGS.SHOW_CAPTIONS',
            descriptionKey: 'SETTINGS.SHOW_CAPTIONS_DESCRIPTION',
            keywords: ['subtitles', 'captions', 'cc'],
        },
        {
            id: 'detail-trailer-backdrop',
            section: 'playback',
            labelKey: 'SETTINGS.PLAY_TRAILERS_IN_BACKGROUND',
            descriptionKey: 'SETTINGS.PLAY_TRAILERS_IN_BACKGROUND_DESCRIPTION',
            keywords: ['trailer', 'youtube', 'backdrop', 'details'],
            fallbackId: 'video-player',
        },
        {
            id: 'series-autoplay',
            section: 'playback',
            labelKey: 'SETTINGS.SERIES_AUTOPLAY',
            descriptionKey: 'SETTINGS.SERIES_AUTOPLAY_DESCRIPTION',
            keywords: ['autoplay', 'auto next', 'next episode', 'series'],
        },
        {
            id: 'player-up-next-rail',
            section: 'playback',
            labelKey: 'SETTINGS.PLAYER_UP_NEXT_RAIL',
            descriptionKey: 'SETTINGS.PLAYER_UP_NEXT_RAIL_DESCRIPTION',
            keywords: ['up next', 'next episode'],
            fallbackId: 'video-player',
        },
        {
            id: 'player-up-next-card',
            section: 'playback',
            labelKey: 'SETTINGS.PLAYER_UP_NEXT_CARD',
            descriptionKey: 'SETTINGS.PLAYER_UP_NEXT_CARD_DESCRIPTION',
            keywords: ['up next', 'next episode', 'popup'],
            fallbackId: 'video-player',
        },
        {
            id: 'fullscreen-channel-panel',
            section: 'playback',
            labelKey: 'SETTINGS.FULLSCREEN_CHANNEL_PANEL',
            descriptionKey: 'SETTINGS.FULLSCREEN_CHANNEL_PANEL_DESCRIPTION',
            keywords: ['fullscreen', 'channel list', 'zapping'],
            fallbackId: 'video-player',
        },
        {
            id: 'vod-auto-failover',
            section: 'playback',
            labelKey: 'SETTINGS.VOD_AUTO_FAILOVER',
            descriptionKey: 'SETTINGS.VOD_AUTO_FAILOVER_DESCRIPTION',
            keywords: ['failover', 'fallback', 'mirror', 'retry', 'movie'],
            requires: ['vod-multi-source'],
            fallbackId: 'video-player',
        },
        // Idea 36 (C105; Hugo, 22 Nov 2026 at 14:56).
        {
            id: 'preferred-audio-language',
            section: 'playback',
            labelKey: 'SETTINGS.PREFERRED_AUDIO_LANGUAGE',
            descriptionKey: 'SETTINGS.PREFERRED_AUDIO_LANGUAGE_DESCRIPTION',
            keywords: ['audio', 'language', 'track', 'dub', 'vf', 'vo'],
        },
        {
            id: 'preferred-subtitle-language',
            section: 'playback',
            labelKey: 'SETTINGS.PREFERRED_SUBTITLE_LANGUAGE',
            descriptionKey: 'SETTINGS.PREFERRED_SUBTITLE_LANGUAGE_DESCRIPTION',
            keywords: ['subtitles', 'captions', 'language', 'track', 'vostfr'],
        },
        {
            id: 'stream-format',
            section: 'playback',
            labelKey: 'SETTINGS.STREAM_FORMAT',
            descriptionKey: 'SETTINGS.STREAM_FORMAT_DESCRIPTION',
            keywords: ['hls', 'm3u8', 'mpeg-ts', 'ts', 'format', 'xtream'],
        },
        {
            id: 'show-external-playback-bar',
            section: 'playback',
            labelKey: 'SETTINGS.SHOW_EXTERNAL_PLAYBACK_BAR',
            descriptionKey: 'SETTINGS.SHOW_EXTERNAL_PLAYBACK_BAR_DESCRIPTION',
            keywords: ['playback bar', 'footer', ...MPV, ...VLC],
            requires: ['desktop'],
        },
        // No recording folder row: the recordings left Aurora (C125, Hugo,
        // 24 Nov 2026 at 18:32: « si on peut totalement la supprimer »).
    ];
