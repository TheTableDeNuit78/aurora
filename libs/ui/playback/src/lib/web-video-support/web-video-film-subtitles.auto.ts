import {
    type NativeAudioTrackLike,
    languageTag,
} from './web-video-native-audio-tracks';

/**
 * 3R-ST-FILM-PREFERENCE (C291 b — Hugo, 3 Dec 2026 at 01:10: « pareil pour
 * les sous titres »): with the « show subtitles » setting on, the subtitle of
 * a relayed film that shows by itself. `WebVideoFilmSubtitles` asks once per
 * film, at its first list, once the sound playing is known.
 */

/** `HTMLMediaElement.HAVE_METADATA`. */
const HAVE_METADATA = 1;

/** A title that says « forced »: « Forced », « forcé », « FORCÉS ». */
const FORCED_TITLE = /\bforc(?:ed|ee?s?)\b/i;

/**
 * The language of the sound the element plays (its `languageTag`, '' when
 * unknown), or null while the element lists none yet: the relay's `load()`
 * empties `audioTracks` until the relay's metadata. The track played is the
 * first enabled one, as `WebVideoNativeAudioTracks` reads it.
 */
export function playingSoundLanguage(video: HTMLVideoElement): string | null {
    try {
        const list = (
            video as {
                audioTracks?: ArrayLike<NativeAudioTrackLike | undefined>;
            }
        ).audioTracks;
        // A host without Blink's `AudioVideoTracks`: the sound is unknown.
        if (!list || typeof list.length !== 'number') return '';
        for (let index = 0; index < list.length; index += 1) {
            const track = list[index];
            if (track?.enabled === true)
                return languageTag(track.language ?? '');
        }
        // Its metadata read and still no sound playing: unknown.
        return video.readyState >= HAVE_METADATA ? '' : null;
    } catch {
        return '';
    }
}

/** A track of the element, or of the phone app's player. */
type FilmSubtitleFacts = Pick<TextTrack, 'label' | 'language'> & {
    readonly forced?: boolean;
};

/**
 * The film's track that shows by itself, in the interface's language
 * (`locale`): the first one not forced (else a forced one) when the sound is
 * in another language; only a forced one when the sound is in this language
 * or unknown — never French subtitles over a French sound.
 */
export function preferredFilmSubtitle<T extends FilmSubtitleFacts>(
    tracks: readonly T[],
    locale: string,
    sound: string
): T | undefined {
    const language = baseLanguage(languageTag(locale));
    if (!language) return undefined;
    const own = tracks.filter(
        (track) => baseLanguage(track.language) === language
    );
    const forced = own.find(isForcedTrack);
    if (!sound || baseLanguage(sound) === language) return forced;
    return own.find((track) => !isForcedTrack(track)) ?? forced;
}

/** A track of the element shows: a file loaded by hand, a track picked. */
export function anyTextTrackShows(video: HTMLVideoElement): boolean {
    try {
        const tracks = video.textTracks;
        for (let index = 0; index < tracks.length; index += 1) {
            if (tracks[index]?.mode === 'showing') return true;
        }
    } catch {
        // No list to read: nothing known to show.
    }
    return false;
}

/** Marked so in the film, or its title says it: the label keeps that title. */
function isForcedTrack(track: FilmSubtitleFacts): boolean {
    return track.forced === true || saysForced(track.label);
}

/**
 * A track name that says « forced » (« Forced », « forcé », « FORCÉS »),
 * accents aside: also how the preferred subtitle language tells the forced
 * track from the full one (`findPreferredSubtitleTrack`).
 */
export function saysForced(label: unknown): boolean {
    return FORCED_TITLE.test(
        textOf(label).normalize('NFD').replace(/\p{M}/gu, '')
    );
}

/** `fr-CA` → `fr`: the language without its region. */
function baseLanguage(tag: string): string {
    return (textOf(tag).split('-')[0] ?? '').toLowerCase();
}

function textOf(value: unknown): string {
    return typeof value === 'string' ? value : '';
}
