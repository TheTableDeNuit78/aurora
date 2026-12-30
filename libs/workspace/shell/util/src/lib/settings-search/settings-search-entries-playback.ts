import { SettingsSearchEntry } from './settings-search.types';

/** Playback section rows, in page order: Player, Watching, Xtream. */
export const PLAYBACK_SETTINGS_SEARCH_ENTRIES: readonly SettingsSearchEntry[] =
    [
        // 3R-LECTEURS-HTML5-SEUL-F5 (Hugo, 3 Dec 2026 at 14:18: « garde HTML5
        // seul, par défaut, et supprime les autres »): no player choice, no
        // MPV/VLC row; the shared controls lead the Player card.
        {
            id: 'web-player-shared-controls',
            section: 'playback',
            labelKey: 'SETTINGS.WEB_PLAYER_SHARED_CONTROLS',
            descriptionKey: 'SETTINGS.WEB_PLAYER_SHARED_CONTROLS_DESCRIPTION',
            keywords: ['controls', 'overlay', 'skin'],
        },
        // C181 a (Hugo, 29 Nov 2026 at 00:35): « Ambient background fill » is gone —
        // S2-7 took the blurred backdrop away, so nothing reads it any more. The saved
        // field stays (settings-store.defaults.ts) so an older profile still loads.
        {
            id: 'show-captions',
            section: 'playback',
            labelKey: 'SETTINGS.SHOW_CAPTIONS',
            descriptionKey: 'SETTINGS.SHOW_CAPTIONS_DESCRIPTION',
            keywords: ['subtitles', 'captions', 'cc'],
        },
        // Idea 16. A phone's player has no sound button to cut.
        {
            id: 'subtitles-when-muted',
            section: 'playback',
            labelKey: 'SETTINGS.SUBTITLES_WHEN_MUTED',
            descriptionKey: 'SETTINGS.SUBTITLES_WHEN_MUTED_DESCRIPTION',
            keywords: ['subtitles', 'captions', 'mute', 'muet'],
            requires: ['pc-layout'],
            fallbackId: 'web-player-shared-controls',
        },
        {
            id: 'subtitles-after-back',
            section: 'playback',
            labelKey: 'SETTINGS.SUBTITLES_AFTER_BACK',
            descriptionKey: 'SETTINGS.SUBTITLES_AFTER_BACK_DESCRIPTION',
            keywords: ['subtitles', 'captions', 'rewind', 'replay'],
            fallbackId: 'web-player-shared-controls',
        },
        {
            id: 'detail-trailer-backdrop',
            section: 'playback',
            labelKey: 'SETTINGS.PLAY_TRAILERS_IN_BACKGROUND',
            descriptionKey: 'SETTINGS.PLAY_TRAILERS_IN_BACKGROUND_DESCRIPTION',
            keywords: ['trailer', 'youtube', 'backdrop', 'details'],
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
            requires: ['pc-layout'],
        },
        {
            id: 'player-up-next-card',
            section: 'playback',
            labelKey: 'SETTINGS.PLAYER_UP_NEXT_CARD',
            descriptionKey: 'SETTINGS.PLAYER_UP_NEXT_CARD_DESCRIPTION',
            keywords: ['up next', 'next episode', 'popup'],
            fallbackId: 'web-player-shared-controls',
        },
        {
            id: 'fullscreen-channel-panel',
            section: 'playback',
            labelKey: 'SETTINGS.FULLSCREEN_CHANNEL_PANEL',
            descriptionKey: 'SETTINGS.FULLSCREEN_CHANNEL_PANEL_DESCRIPTION',
            phoneDescriptionKey:
                'SETTINGS.FULLSCREEN_CHANNEL_PANEL_DESCRIPTION_PHONE',
            keywords: ['fullscreen', 'channel list', 'zapping'],
            fallbackId: 'web-player-shared-controls',
        },
        {
            id: 'vod-auto-failover',
            section: 'playback',
            labelKey: 'SETTINGS.VOD_AUTO_FAILOVER',
            descriptionKey: 'SETTINGS.VOD_AUTO_FAILOVER_DESCRIPTION',
            keywords: ['failover', 'fallback', 'mirror', 'retry', 'movie'],
            requires: ['vod-multi-source'],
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
        // Idea 4: the picture format a title starts in.
        {
            id: 'film-picture-format',
            section: 'playback',
            labelKey: 'SETTINGS.FILM_PICTURE_FORMAT',
            descriptionKey: 'SETTINGS.FILM_PICTURE_FORMAT_DESCRIPTION',
            keywords: ['picture', 'aspect', 'zoom', 'black bars', 'movie'],
        },
        {
            id: 'series-picture-format',
            section: 'playback',
            labelKey: 'SETTINGS.SERIES_PICTURE_FORMAT',
            descriptionKey: 'SETTINGS.SERIES_PICTURE_FORMAT_DESCRIPTION',
            keywords: ['picture', 'aspect', 'zoom', 'black bars', 'episode'],
        },
        {
            id: 'channel-picture-format',
            section: 'playback',
            labelKey: 'SETTINGS.CHANNEL_PICTURE_FORMAT',
            descriptionKey: 'SETTINGS.CHANNEL_PICTURE_FORMAT_DESCRIPTION',
            keywords: ['picture', 'aspect', 'zoom', 'black bars', 'live'],
        },
        {
            id: 'stream-format',
            section: 'playback',
            labelKey: 'SETTINGS.STREAM_FORMAT',
            descriptionKey: 'SETTINGS.STREAM_FORMAT_DESCRIPTION',
            keywords: ['hls', 'm3u8', 'mpeg-ts', 'ts', 'format', 'xtream'],
        },
        // No recording folder row: the recordings left Aurora (C125, Hugo,
        // 24 Nov 2026 at 18:32: « si on peut totalement la supprimer »).
    ];
