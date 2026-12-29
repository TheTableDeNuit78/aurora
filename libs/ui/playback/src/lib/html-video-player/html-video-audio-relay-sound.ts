import type {
    AudioRelaySourceRequest,
    DecodedByteCounters,
} from './html-video-audio-relay.types';

/**
 * Which films go to the audio relay before their file loads: the ones whose
 * provider announces a sound this browser drops (C329 a), and the ones the
 * relay already took this session because their file had no sound Chromium
 * plays (3R-FILM-SANS-SON-UN-DEPART).
 */

/**
 * The sounds a browser may drop, by the provider's names (ffprobe's), with
 * the type it is asked about: a phone or a browser that plays them keeps the
 * file as it is (C329 a).
 */
const RELAYED_SOUNDS: Readonly<Record<string, string>> = {
    ac3: 'audio/mp4; codecs="ac-3"',
    'ac-3': 'audio/mp4; codecs="ac-3"',
    eac3: 'audio/mp4; codecs="ec-3"',
    'e-ac-3': 'audio/mp4; codecs="ec-3"',
    // A panel's list shape writes it as it shows it (« E-AC3 »).
    'e-ac3': 'audio/mp4; codecs="ec-3"',
    'ec-3': 'audio/mp4; codecs="ec-3"',
    dts: 'audio/mp4; codecs="dtsc"',
    truehd: 'audio/mp4; codecs="mlpa"',
};

/**
 * Picture decoded, not a byte of sound (a host without Blink's
 * `AudioVideoTracks`): the browser dropped the film's sound.
 */
export function decodedPictureWithoutSound(video: HTMLVideoElement): boolean {
    const counters = video as DecodedByteCounters;
    return (
        counters.webkitAudioDecodedByteCount === 0 &&
        (counters.webkitVideoDecodedByteCount ?? 0) > 0
    );
}

/** True when the announced sound is one this browser cannot play. */
export function announcedSoundIsDropped(
    codec: string | null | undefined,
    video: HTMLVideoElement
): boolean {
    const type = codec ? RELAYED_SOUNDS[codec.trim().toLowerCase()] : undefined;
    if (!type) return false;
    try {
        return video.canPlayType(type) === '';
    } catch {
        return true;
    }
}

/** How many soundless films the session keeps, the oldest forgotten. */
export const SOUNDLESS_FILMS_KEPT = 40;

/**
 * The URLs of this session's films whose file had no sound Chromium plays
 * (a film that does not announce its sound — « Doctor Strange (2016) »,
 * measured by window 5 on 5 Dec 2026). Their next start (a resume, a
 * relaunch) goes to the relay at once, without the direct start the relay
 * then stopped. In memory only: the URL carries the account's password.
 */
const soundlessFilms: string[] = [];

/** The file of `url` had no sound Chromium plays. */
export function rememberSoundlessFilm(url: string): void {
    forgetSoundlessFilm(url);
    soundlessFilms.push(url);
    if (soundlessFilms.length > SOUNDLESS_FILMS_KEPT) soundlessFilms.shift();
}

/** `url` starts as it is the next time. */
export function forgetSoundlessFilm(url: string): void {
    const known = soundlessFilms.indexOf(url);
    if (known >= 0) soundlessFilms.splice(known, 1);
}

export function isSoundlessFilm(url: string): boolean {
    return soundlessFilms.includes(url);
}

/**
 * 5-FILM-SON-RETENU-APRES-FERMETURE: the sound the film's resume row keeps,
 * read by the relay's listing — its next start knows it as if its provider
 * had announced it. A film the element found soundless plays none of them:
 * the first the relay is known for; none, nothing is kept (it would change
 * nothing). The sound that sent it here stays while the file still has it.
 * Else the first this browser plays: a film with one starts as it is, as
 * today, whatever opened its relay (its subtitles, a language).
 */
export function soundToKeep(
    film: Pick<AudioRelaySourceRequest, 'url' | 'audioCodec'>,
    video: HTMLVideoElement,
    codecs: readonly string[] | undefined
): { audioCodec?: string } {
    if (!codecs?.length) return {};
    const dropped = (codec: string) => announcedSoundIsDropped(codec, video);
    const kept = isSoundlessFilm(film.url)
        ? codecs.find(dropped)
        : (codecs.find(
              (codec) => codec === film.audioCodec && dropped(codec)
          ) ??
          codecs.find((codec) => !dropped(codec)) ??
          codecs[0]);
    return kept ? { audioCodec: kept } : {};
}

/** The tests empty the session's memory after each of theirs. */
export function forgetSoundlessFilms(): void {
    soundlessFilms.length = 0;
}
