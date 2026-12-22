import {
    EmbeddedMpvAudioTrack,
    EmbeddedMpvBounds,
} from '@iptvnator/shared/interfaces';
import type { TranslateService } from '@ngx-translate/core';
import { nameSubtitleTracks } from '../player-controls/subtitle-track-names';
import { nameAudioTracks } from '../web-video-support/web-video-native-audio-tracks';

export const HIDDEN_BOUNDS: EmbeddedMpvBounds = Object.freeze({
    x: -100000,
    y: -100000,
    width: 1,
    height: 1,
}) as EmbeddedMpvBounds;

export const SPEED_PRESETS: ReadonlyArray<{ value: number; label: string }> = [
    { value: 0.5, label: '0.5×' },
    { value: 0.75, label: '0.75×' },
    { value: 1, label: '1×' },
    { value: 1.25, label: '1.25×' },
    { value: 1.5, label: '1.5×' },
    { value: 2, label: '2×' },
];

export const ASPECT_PRESETS: ReadonlyArray<{ value: string; label: string }> = [
    { value: 'no', label: 'Default' },
    { value: '16:9', label: '16:9' },
    { value: '4:3', label: '4:3' },
    { value: '21:9', label: '21:9' },
    { value: '2.35:1', label: '2.35:1' },
];

export function formatTime(value: number | null | undefined): string {
    const safeValue = Math.max(0, Math.floor(value ?? 0));
    const hours = Math.floor(safeValue / 3600);
    const minutes = Math.floor((safeValue % 3600) / 60);
    const seconds = safeValue % 60;

    if (hours > 0) {
        return `${hours}:${String(minutes).padStart(2, '0')}:${String(
            seconds
        ).padStart(2, '0')}`;
    }

    return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export interface TrackLabelTexts {
    /** Used when the track carries neither title nor language. */
    fallback?: string;
    /** Suffix marker for the stream's default track. */
    defaultLabel?: string;
}

export function audioTrackLabel(
    track: EmbeddedMpvAudioTrack,
    index: number,
    texts: TrackLabelTexts = {}
): string {
    const label =
        track.title ||
        track.language ||
        (texts.fallback ?? `Audio ${index + 1}`);
    return track.defaultTrack
        ? `${label} · ${texts.defaultLabel ?? 'Default'}`
        : label;
}

export function subtitleTrackLabel(
    track: EmbeddedMpvAudioTrack,
    index: number,
    texts: TrackLabelTexts = {}
): string {
    const label =
        track.title ||
        track.language ||
        (texts.fallback ?? `Subtitle ${index + 1}`);
    return track.defaultTrack
        ? `${label} · ${texts.defaultLabel ?? 'Default'}`
        : label;
}

export interface TrackListTexts {
    /** The interface language (`<html lang>`), for the language names. */
    locale: string;
    /** « Audio 4 » (1-based) for a track with neither title nor language. */
    audioFallback?: (position: number) => string;
    /** « Sous-titre 5 » (1-based), the same for a subtitle track. */
    subtitleFallback?: (position: number) => string;
    /** Suffix marker for the stream's default track. */
    defaultLabel?: string;
}

/**
 * The audio menu's lines, by the one rule of every player (3R-ST-MPV-NOM-
 * PISTE, nameAudioTracks): the language in clear (« Français », never
 * « fre »), a real title kept (« Anglais · Commentaires »), namesakes
 * numbered — then « · Default » after the number (« Français 2 · Default »).
 */
export function audioTrackLabels(
    tracks: readonly EmbeddedMpvAudioTrack[],
    texts: TrackListTexts
): string[] {
    const names = nameAudioTracks(
        tracks.map((track) => ({
            label: track.title,
            language: track.language,
        })),
        texts.locale,
        texts.audioFallback
    );
    return markDefaultTracks(tracks, names, texts);
}

/**
 * The subtitle menu's lines, by the rule of the web players' subtitle menu
 * (nameSubtitleTracks): a title that only says the language, or a « Subtitle
 * 4 » placeholder, gives way to the language in clear; a track with neither
 * gets the fallback; namesakes numbered, then « · Default ».
 */
export function subtitleTrackLabels(
    tracks: readonly EmbeddedMpvAudioTrack[],
    texts: TrackListTexts
): string[] {
    const named = nameSubtitleTracks(
        tracks.map((track) => ({
            id: track.id,
            label: track.title ?? '',
            selected: track.selected,
            language: track.language,
        })),
        {
            locale: texts.locale,
            fallback:
                texts.subtitleFallback ??
                ((position) => `Subtitle ${position}`),
        }
    );
    return markDefaultTracks(
        tracks,
        named.map((track) => track.label),
        texts
    );
}

function markDefaultTracks(
    tracks: readonly EmbeddedMpvAudioTrack[],
    names: readonly string[],
    texts: TrackListTexts
): string[] {
    const marker = texts.defaultLabel ?? 'Default';
    return names.map((name, index) =>
        tracks[index]?.defaultTrack ? `${name} · ${marker}` : name
    );
}

/**
 * The app's words for both MPV track menus (the shared bar and the dock
 * panels read the same keys, so they can never name a track apart): the
 * interface language from `<html lang>`, the translated fallbacks and
 * default marker. Read it inside the reactive context that tracks the
 * translations.
 */
export function translatedTrackListTexts(
    translate: TranslateService,
    document: Document
): TrackListTexts {
    return {
        locale: document.documentElement.lang.trim() || 'en',
        audioFallback: (position) =>
            translate.instant('EMBEDDED_MPV.PLAYER.AUDIO_TRACK_FALLBACK', {
                index: position,
            }),
        subtitleFallback: (position) =>
            translate.instant('EMBEDDED_MPV.PLAYER.SUBTITLE_TRACK_FALLBACK', {
                index: position,
            }),
        defaultLabel: translate.instant('EMBEDDED_MPV.PLAYER.TRACK_DEFAULT'),
    };
}

export function speedLabel(speed: number): string {
    const value = Math.round(speed * 100) / 100;
    return `${value}×`;
}

export function aspectLabel(aspect: string): string {
    const preset = ASPECT_PRESETS.find((p) => p.value === aspect);
    return preset?.label ?? aspect;
}

export function volumeIcon(value: number): string {
    if (value <= 0) {
        return 'volume_off';
    }
    return value < 0.5 ? 'volume_down' : 'volume_up';
}

export function volumeLabel(value: number): string {
    return `Volume ${Math.round(value * 100)}%`;
}

export function readStoredVolume(): number {
    const rawValue = Number(localStorage.getItem('volume') ?? '1');
    if (Number.isNaN(rawValue)) {
        return 1;
    }
    return Math.max(0, Math.min(1, rawValue));
}

export function persistVolume(value: number): void {
    localStorage.setItem('volume', String(value));
}

/**
 * Measures the host element in CSS pixels without rounding. The main process
 * converts these bounds to native units (page zoom × display scale) and
 * rounds exactly once, after scaling — pre-rounding here would bake up to
 * ±0.5px of CSS error that the scale factor then amplifies into visible
 * off-by-one seams (e.g. a 10.49px edge at 200% renders at 21px, not 20px).
 */
export function measureBounds(host: HTMLElement): EmbeddedMpvBounds {
    const rect = host.getBoundingClientRect();
    return {
        x: rect.left,
        y: rect.top,
        width: Math.max(1, rect.width),
        height: Math.max(1, rect.height),
    };
}
