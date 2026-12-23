import { computed, inject, type Provider, type Type } from '@angular/core';
import { SettingsStore } from '@iptvnator/services';
import {
    PLAYER_PREFERRED_LANGUAGES,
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
 * What the controls' memory per title needs from the player view: the title
 * that plays (idea 35) and the preferred languages of the settings (idea 36).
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
    ];
}
