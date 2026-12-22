import { inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import type { PlayerTrack } from './player-controls.model';
import {
    languageName,
    languageTag,
    namesTrackLanguage,
} from '../web-video-support/web-video-native-audio-tracks';

/** A placeholder, not a name: « Subtitle 3 », « Track 2 », a handler. */
const GENERIC_SUBTITLE_LABEL =
    /handler?$|^(?:subtitles?|sous-titres?|captions?|text|texte|track|piste)(?: ?(?:track|piste))? ?\d*$/i;

export interface SubtitleTrackNaming {
    /** The interface language (`<html lang>`), for the language names. */
    locale: string;
    /** « Sous-titre 2 » (1-based); absent: a nameless track keeps its own. */
    fallback?: (position: number) => string;
}

/**
 * The subtitle menu's names (3R-ST-FILM-NOM-PISTE), once for every web
 * engine: a track without a real title says its language in the
 * interface's words (« Français », never « fr » nor « Subtitle 2 »), one
 * without a language either gets the translated « Sous-titre N », and
 * namesakes are numbered (« Français », « Français 2 ») as the audio menu
 * does — each line can be told apart, and remembered by its name.
 */
export function nameSubtitleTracks(
    tracks: readonly PlayerTrack[],
    naming: SubtitleTrackNaming
): PlayerTrack[] {
    const counts = new Map<string, number>();
    return tracks.map((track, index) => {
        const base = baseName(track, index + 1, naming);
        if (!base) {
            return track;
        }
        const count = (counts.get(base) ?? 0) + 1;
        counts.set(base, count);
        const label = count > 1 ? `${base} ${count}` : base;
        return label === track.label ? track : { ...track, label };
    });
}

function baseName(
    track: PlayerTrack,
    position: number,
    { locale, fallback }: SubtitleTrackNaming
): string {
    const label = track.label.trim();
    const raw = (track.language ?? '').trim();
    const tag = languageTag(raw);
    const placeholder =
        !label ||
        GENERIC_SUBTITLE_LABEL.test(label) ||
        (tag !== '' && namesTrackLanguage(label, raw, tag, locale));
    if (!placeholder) {
        return label;
    }
    const name = tag ? languageName(tag, locale) : '';
    return name || (tag ? raw : '') || fallback?.(position) || label;
}

/** The app keeps `<html lang>` on its interface language. */
export function interfaceLocale(video: HTMLVideoElement): string {
    try {
        return video.ownerDocument.documentElement.lang.trim() || 'en';
    } catch {
        return 'en';
    }
}

/**
 * The translated « Sous-titre N » when Angular builds the caller (the
 * app's translations are in its injector); `undefined` when a spec builds
 * it with `new`, outside any injection context.
 */
export function injectSubtitleFallback():
    ((position: number) => string) | undefined {
    let translate: TranslateService | null;
    try {
        translate = inject(TranslateService, { optional: true });
    } catch {
        return undefined;
    }
    const service = translate;
    return service
        ? (position) =>
              service.instant('EMBEDDED_MPV.PLAYER.SUBTITLE_TRACK_FALLBACK', {
                  index: position,
              })
        : undefined;
}
