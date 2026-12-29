import {
    computed,
    inject,
    type Provider,
    type Signal,
    type Type,
} from '@angular/core';
import { SettingsStore } from '@iptvnator/services';
import { isLikelyM3uMovie, isLikelyM3uVod } from '@iptvnator/shared/m3u-utils';
import {
    PLAYER_HELP_SUBTITLES,
    PLAYER_PREFERRED_LANGUAGES,
    PLAYER_TITLE_SOURCE,
    type PlayerHelpSubtitles,
    type PlayerPreferredLanguages,
    type PlayerTitleSource,
    providePlayerTitleSource,
    sessionKeyParts,
} from '../player-controls';
import { PLAYER_START_PICTURE_FORMAT } from '../player-controls/picture-format';

/** The languages of the settings (idea 36), followed as they change. */
export function preferredLanguagesFromSettings(): PlayerPreferredLanguages {
    const settings = inject(SettingsStore, { optional: true });
    return {
        audio: computed(() => settings?.preferredAudioLanguage?.() ?? ''),
        subtitles: computed(
            () => settings?.preferredSubtitleLanguage?.() ?? ''
        ),
    };
}

/**
 * The subtitles that come by themselves (idea 16): their two switches, on
 * until turned off, and their language — the subtitles' own, else the app's.
 */
export function helpSubtitlesFromSettings(): PlayerHelpSubtitles {
    const settings = inject(SettingsStore, { optional: true });
    return {
        whenMuted: computed(() => settings?.subtitlesWhenMuted?.() !== false),
        afterBack: computed(() => settings?.subtitlesAfterBack?.() !== false),
        language: computed(
            () =>
                settings?.preferredSubtitleLanguage?.() ||
                settings?.language?.() ||
                ''
        ),
    };
}

/**
 * What plays, as the settings name it. A film or an episode of an M3U list
 * plays under a channel's key: its address tells it, as it does for the page
 * and its controls (`isLikelyM3uVod`). A programme of the past stays its
 * channel's.
 */
function settingOf(
    source: PlayerTitleSource
): 'filmPictureFormat' | 'seriesPictureFormat' | 'channelPictureFormat' {
    const kind = sessionKeyParts(source.playbackSessionKey())?.[0];
    if (kind === 'vod') return 'filmPictureFormat';
    if (kind === 'episode') return 'seriesPictureFormat';
    const played = source.resolvedPlayback?.();
    const entry = played && {
        url: played.streamUrl,
        name: played.title,
        radio: '',
    };
    if (!isLikelyM3uVod(entry)) return 'channelPictureFormat';
    return isLikelyM3uMovie(entry)
        ? 'filmPictureFormat'
        : 'seriesPictureFormat';
}

/** The format of the settings for what plays (idea 4), followed too. */
export function startPictureFormatFromSettings(): Signal<string> {
    const settings = inject(SettingsStore, { optional: true });
    const source = inject(PLAYER_TITLE_SOURCE);
    return computed(() => settings?.[settingOf(source)]?.() ?? 'no');
}

/**
 * What the controls' memory per title needs from the player view: the title
 * that plays (idea 35), the preferred languages of the settings (idea 36) and
 * the picture format they give it (idea 4); and the subtitles that come by
 * themselves (idea 16).
 */
export function providePlayerTitleMemory(
    view: () => Type<PlayerTitleSource>
): Provider[] {
    return [
        providePlayerTitleSource(view),
        {
            provide: PLAYER_PREFERRED_LANGUAGES,
            useFactory: preferredLanguagesFromSettings,
        },
        {
            provide: PLAYER_HELP_SUBTITLES,
            useFactory: helpSubtitlesFromSettings,
        },
        {
            provide: PLAYER_START_PICTURE_FORMAT,
            useFactory: startPictureFormatFromSettings,
        },
    ];
}
