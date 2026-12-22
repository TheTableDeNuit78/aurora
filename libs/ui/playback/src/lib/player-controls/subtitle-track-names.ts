import { inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import type { PlayerTrack } from './player-controls.model';
import {
    languageName,
    languageTag,
    trackLanguageNames,
} from '../web-video-support/web-video-native-audio-tracks';
import { ownSubtitleTitle } from '../web-video-support/web-video-track-title';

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
 * does — each line can be told apart, and remembered by its name. A real
 * title follows the language, without its names nor its format
 * (« English CC » → « Anglais · CC », 3R-NOMS-PISTES-REDITE-F5).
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
    const raw = (track.language ?? '').trim();
    const tag = languageTag(raw);
    const own = ownSubtitleTitle(
        track.label,
        trackLanguageNames(raw, tag, locale)
    );
    const name = tag ? languageName(tag, locale) : '';
    if (own) {
        return name ? `${name} · ${own}` : own;
    }
    return (
        name || (tag ? raw : '') || fallback?.(position) || track.label.trim()
    );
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
