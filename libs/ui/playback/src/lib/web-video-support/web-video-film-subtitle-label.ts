import type { AudioRelaySubtitleTrack } from '@iptvnator/shared/interfaces';
import {
    languageName,
    languageTag,
    trackLanguageNames,
} from './web-video-native-audio-tracks';
import { ownSubtitleTitle } from './web-video-track-title';

/**
 * The name of a film subtitle track — the relay's track on the element, and
 * ⚙'s line before the relay (3R-TEL-SOUS-TITRES-EMBLEE-F5): one name for
 * both, by the audio menu's rule. Out of `web-video-film-subtitles.ts`, which
 * reads and places the lines.
 */

/** The app keeps `<html lang>` on its interface language. */
export function elementLocale(video: HTMLVideoElement): string {
    try {
        return video.ownerDocument.documentElement.lang.trim() || 'en';
    } catch {
        return 'en';
    }
}

/** The track's language tag (« fr »), from the film's code (« fre »). */
export function filmSubtitleLanguage(
    described: AudioRelaySubtitleTrack
): string {
    // `languageTag` trims it.
    return languageTag(textOf(described.language));
}

/**
 * The menu line of a film subtitle track, by the audio menu's rule: its
 * language in the interface's words (« Français »), with its own title when
 * that says more, without the language's names nor the format
 * (« French SDH - SubRip » → « Français · SDH », 3R-NOMS-PISTES-REDITE-F5).
 */
export function filmSubtitleLabel(
    described: Pick<AudioRelaySubtitleTrack, 'language' | 'title'>,
    locale: string
): string {
    const raw = textOf(described.language).trim();
    const tag = languageTag(raw);
    const name = tag ? languageName(tag, locale) : '';
    const own = ownSubtitleTitle(
        textOf(described.title),
        trackLanguageNames(raw, tag, locale)
    );
    if (name && own) {
        return `${name} · ${own}`;
    }
    return name || own || (tag ? raw : '');
}

function textOf(value: unknown): string {
    return typeof value === 'string' ? value : '';
}
