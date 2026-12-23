import {
    HOSTED_AUDIO_RELAY_STREAM_PATH,
    type AudioRelayAudioTrack,
    type AudioRelayFilmTracks,
    type AudioRelayOpenResult,
    type AudioRelaySubtitleTrack,
} from '@iptvnator/shared/interfaces';

/**
 * The phone's server answers, read once a film asks the PC's relay — loaded
 * with the first ask, out of the app's start (`hostedAudioRelayBridge`; C416
 * A: its sounds took the start past its bytes, `perf:initial-bytes:check`).
 */

const REFUSALS = new Set([
    'invalid-url',
    'unavailable',
    'no-audio',
    'unsupported-video',
]);
const UNAVAILABLE: AudioRelayOpenResult = { ok: false, reason: 'unavailable' };

/** The most sound tracks the PC names (`AUDIO_RELAY_MAX_AUDIO_TRACKS`). */
const MAX_AUDIO_TRACKS = 32;

/**
 * C416 A: the film's sound tracks as the server gives them; null for
 * anything else — one wrong entry and none is trusted.
 */
export function readAudioTracks(value: unknown): AudioRelayAudioTrack[] | null {
    if (!Array.isArray(value) || value.length > MAX_AUDIO_TRACKS) return null;
    const tracks: AudioRelayAudioTrack[] = [];
    for (const entry of value as unknown[]) {
        if (!entry || typeof entry !== 'object') return null;
        const { index, language, title } = entry as Record<string, unknown>;
        if (
            typeof index !== 'number' ||
            !Number.isInteger(index) ||
            index < 0 ||
            index >= MAX_AUDIO_TRACKS ||
            typeof language !== 'string' ||
            typeof title !== 'string'
        )
            return null;
        tracks.push({ index, language, title });
    }
    return tracks;
}

/** The most subtitle tracks the PC names (`AUDIO_RELAY_MAX_SUBTITLE_TRACKS`). */
const MAX_SUBTITLE_TRACKS = 16;

/**
 * 3R-TEL-SOUS-TITRES-EMBLEE-F5: the film's subtitle tracks as the server gives
 * them; null for anything else — one wrong entry and none is trusted. Their
 * index counts those it cannot show too (`-map 0:s:N`): any place.
 */
export function readSubtitleTracks(
    value: unknown
): AudioRelaySubtitleTrack[] | null {
    if (!Array.isArray(value) || value.length > MAX_SUBTITLE_TRACKS)
        return null;
    const tracks: AudioRelaySubtitleTrack[] = [];
    for (const entry of value as unknown[]) {
        if (!entry || typeof entry !== 'object') return null;
        const { index, language, title, picture } = entry as Record<
            string,
            unknown
        >;
        if (
            typeof index !== 'number' ||
            !Number.isInteger(index) ||
            index < 0 ||
            typeof language !== 'string' ||
            typeof title !== 'string'
        )
            return null;
        tracks.push({
            index,
            language,
            title,
            // Idea 17: a Blu-ray's or a DVD's, which are pictures.
            ...(picture === 'bluray' || picture === 'dvd' ? { picture } : {}),
        });
    }
    return tracks;
}

/**
 * What an answer says of the film's subtitles, nothing when unread. 3R-MENU-
 * SOUS-TITRES-EN-IMAGE: picture ones only — with a list that names none.
 */
function readSubtitles(
    answer: Record<string, unknown>
): Pick<AudioRelayFilmTracks, 'subtitleTracks' | 'pictureSubtitlesOnly'> {
    const subtitleTracks = readSubtitleTracks(answer['subtitleTracks']);
    if (!subtitleTracks) return {};
    return subtitleTracks.length === 0 &&
        answer['pictureSubtitlesOnly'] === true
        ? { subtitleTracks, pictureSubtitlesOnly: true }
        : { subtitleTracks };
}

/** C416 A: the answer of `/tracks` — the film's sounds (and subtitles), or null. */
export function readFilmTracks(value: unknown): AudioRelayFilmTracks | null {
    if (!value || typeof value !== 'object') return null;
    const answer = value as Record<string, unknown>;
    const audioTracks = readAudioTracks(answer['audioTracks']);
    if (!audioTracks) return null;
    return { audioTracks, ...readSubtitles(answer) };
}

/**
 * 5-TEL-FILM-SON-RETENU: the codecs of the film's sounds, in the file's
 * order; null for anything else — one wrong entry and none is trusted.
 */
function readAudioCodecs(value: unknown): string[] | null {
    if (
        !Array.isArray(value) ||
        value.length === 0 ||
        value.length > MAX_AUDIO_TRACKS
    )
        return null;
    const codecs = value as unknown[];
    return codecs.every(
        (codec): codec is string =>
            typeof codec === 'string' && /^\w{1,32}$/.test(codec)
    )
        ? codecs
        : null;
}

/** The server's answer, its stream path turned into this device's address. */
export function readOpenResult(
    value: unknown,
    apiUrl: string
): AudioRelayOpenResult {
    if (!value || typeof value !== 'object') return UNAVAILABLE;
    const result = value as Record<string, unknown>;
    const { token, url, durationSeconds, reason } = result;
    if (
        result['ok'] === true &&
        typeof token === 'string' &&
        typeof url === 'string' &&
        url === `${HOSTED_AUDIO_RELAY_STREAM_PATH}/${token}`
    ) {
        const audioTracks = readAudioTracks(result['audioTracks']);
        const audioCodecs = readAudioCodecs(result['audioCodecs']);
        return {
            ok: true,
            token,
            url: `${apiUrl}${url}`,
            ...(typeof durationSeconds === 'number' &&
            Number.isFinite(durationSeconds) &&
            durationSeconds > 0
                ? { durationSeconds }
                : {}),
            // C416 A: the film's sounds, when the PC named a choice.
            ...(audioTracks && audioTracks.length > 1 ? { audioTracks } : {}),
            // 3R-TEL-SOUS-TITRES-EMBLEE-F5: its subtitles, when it read them.
            ...readSubtitles(result),
            ...(audioCodecs ? { audioCodecs } : {}),
        };
    }
    if (
        result['ok'] === false &&
        typeof reason === 'string' &&
        REFUSALS.has(reason)
    )
        return {
            ok: false,
            reason: reason as Exclude<
                AudioRelayOpenResult,
                { ok: true }
            >['reason'],
        };
    return UNAVAILABLE;
}
