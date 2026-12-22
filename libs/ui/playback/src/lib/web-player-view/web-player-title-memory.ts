import {
    computed,
    inject,
    type Provider,
    type Signal,
    type Type,
} from '@angular/core';
import { SettingsStore } from '@iptvnator/services';
import {
    PLAYER_INTRO_AUTO_SKIP,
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
 * « Passer le générique tout seul » (idea 16), from Réglages › Lecture:
 * checked unless a `false` was saved, like the settings' own default.
 */
export function introAutoSkipFromSettings(): Signal<boolean> {
    const settings = inject(SettingsStore, { optional: true });
    return computed(() => settings?.autoSkipIntro?.() ?? true);
}

/**
 * What the controls' memory per title needs from the player view: the title
 * that plays (idea 35), the preferred languages of the settings (idea 36)
 * and whether a known opening is skipped by itself (idea 16).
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
            provide: PLAYER_INTRO_AUTO_SKIP,
            useFactory: introAutoSkipFromSettings,
        },
    ];
}
