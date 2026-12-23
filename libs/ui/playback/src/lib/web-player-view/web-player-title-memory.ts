import { computed, inject, type Provider, type Type } from '@angular/core';
import { SettingsStore } from '@iptvnator/services';
import {
    PLAYER_HELP_SUBTITLES,
    PLAYER_PREFERRED_LANGUAGES,
    type PlayerHelpSubtitles,
    type PlayerPreferredLanguages,
    type PlayerTitleSource,
    providePlayerTitleSource,
} from '../player-controls';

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
 * What the controls' memory per title needs from the player view: the title
 * that plays (idea 35) and the preferred languages of the settings (idea 36);
 * and the subtitles that come by themselves (idea 16).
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
    ];
}
