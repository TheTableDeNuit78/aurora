/**
 * The ffmpeg command line of the audio relay.
 *
 * Chromium decodes no AC-3, E-AC-3 or DTS: an Xtream film or episode in one
 * of them plays its picture without a sound, and raises no error (Hugo, 17
 * Nov 2026 at 20:33: « pour certain film/serie je n'ai psa de son »). The
 * relay hands the browser the same stream with the picture copied as is and
 * the sound re-encoded to AAC stereo, as fragmented MP4 written while it is
 * read, so playback starts without waiting for a file.
 *
 * A fragment every 0.25 s of film (`-frag_duration`), not only at each
 * keyframe: with `frag_keyframe` alone, ffmpeg wrote nothing before the end of
 * the first group of pictures (4 s of film in a provider's film), and
 * `delay_moov` held the header until then. Hugo, 26 Nov 2026 at 23:48:
 * « le convertisseur de son au debut d'une serie et ou film on puet aller plus
 * vite ? ». Measured in Electron 43.8.7 on 27 Nov 2026, on a calm machine,
 * from the relay's request to the first decoded sound (3 passes, a 4 Mb/s
 * film over a shared 2.5 MB/s line, 40 ms of latency;
 * `notes/fenetre-5-outils/sonde-relais`): from the start 1086 → 373 ms, a
 * resume at 1 min 2182 → 1327 ms. 250, 350 and 500 ms fragments were
 * compared: 500 is 9 ms faster from the start but 59 ms slower on a resume,
 * and every seek in a relayed film is a resume. The jump stays exact.
 *
 * `delay_moov`, not `empty_moov`: after `-ss N` a copied picture can only
 * start on the keyframe before N. With `empty_moov` the <video> element then
 * counted 0 from that keyframe (12 s for a jump to 13 s); `delay_moov` writes
 * an edit list once the first fragment is known, and Chromium starts exactly
 * at N (measured in Electron 43.8.7 on 17 Nov 2026, frame brightness read at
 * 1.2 s after jumps to 13 and 31 s: 14.1 and 31.9, against 14 and 32;
 * `notes/mesures-hooks/sonde-son`). So the element's 0 is always N, and the
 * player adds N to its clock.
 *
 * 5-REPRISE-RELAYEE-IMAGE-CLE-F3 (C658 B): exact, that jump waits for all that
 * lies between the keyframe and N — downloaded, its sound thrown away. A
 * resume and a long jump start on the keyframe instead (`fromKeyframe`): the
 * sound is kept from there, and the first byte leaves ffmpeg after 453 ms, not
 * 1434 (23 Dec 2026, a resume at 60 s, a keyframe every 4 s, the same line).
 * `audio-relay-kept.ts` then moves the element's 0 to that keyframe.
 */

import {
    type AudioRelaySubtitleTrack,
    RELAY_START_UNKNOWN,
} from '@iptvnator/shared/interfaces';
import { isInsecureTlsAllowed } from '../../util/secure-https';
import { subtitleOutputArgs } from './audio-relay-subtitles';

export interface AudioRelaySource {
    /** http(s) only; validated by the caller before it reaches here. */
    readonly url: string;
    readonly userAgent?: string | null;
    readonly referer?: string | null;
    readonly origin?: string | null;
    /**
     * C367 C: the PC's player saw its picture never decode — the MP4 relay,
     * or a channel's, converts it ({@link CONVERTED_VIDEO_ARGS}). The TV's
     * runs never read it.
     */
    readonly convertVideo?: boolean;
    /**
     * 3R-DBZ-NAL-3-OCTETS: an H.264 picture whose NAL units are prefixed
     * with 3-byte lengths — copied, its picture re-wrapped
     * ({@link REWRAPPED_VIDEO_ARGS}). Ignored when `convertVideo`.
     */
    readonly rewrapVideo?: boolean;
}

/** A header value ffmpeg writes on one line: no CR, no LF, trimmed. */
function headerValue(value: string | null | undefined): string {
    return (value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

/** Whole milliseconds, never negative, never NaN: `-ss` gets a plain number. */
export function normalizeRelayStart(seconds: unknown): number {
    const value = typeof seconds === 'number' ? seconds : Number(seconds);
    if (!Number.isFinite(value) || value <= 0) return 0;
    return Math.round(value * 1000) / 1000;
}

/**
 * ffmpeg aims 3/23 s before the second asked in a film with B-frames
 * (`seek_frame`, « dts_heuristic »). Without this margin, a resume on a
 * keyframe — where the last one started — went back to the one before, one
 * more at each opening (16 s → 12 s).
 */
const KEYFRAME_SEEK_MARGIN_SECONDS = 0.131;

/** The `-ss` that lands on the last keyframe at `start` or before. */
export function keyframeSeek(start: number): number {
    return normalizeRelayStart(start + KEYFRAME_SEEK_MARGIN_SECONDS);
}

/**
 * A `.ts` has no list of its keyframes: ffmpeg enters it next to the second
 * asked, between two of them. Exact, it throws next to nothing away there.
 */
export function entersBetweenKeyframes(url: string): boolean {
    return /^[^?#]*\.ts(?:[?#]|$)/i.test(url);
}

/**
 * A raw MPEG-TS, by its name or by the panel's script that gives a programme
 * again, unless asked for a list. It has no table: where the provider serves
 * ranges, ffmpeg reads its last seconds for its length, and gropes for a place.
 */
export function isRawTs(url: string): boolean {
    return (
        entersBetweenKeyframes(url) ||
        (/^[^?#]*\/timeshift\.php\?/i.test(url) &&
            !/[?&]extension=m3u8(?:[&#]|$)/i.test(url))
    );
}

/**
 * The certificate of an https source: checked, as ffmpeg does by itself since
 * 9.1 (the 6.1.1 took any), unless `IPTVNATOR_ALLOW_INSECURE_TLS` says
 * otherwise, as for the playlists. Never before an http address: ffmpeg then
 * stops on « Option tls_verify not found » without reading the film (read on
 * 20 Dec 2026, `notes/fenetre-5-travail/ffmpeg-source/tls-http.txt`).
 */
function certificateArgs(source: AudioRelaySource): string[] {
    return /^https:/i.test(source.url) && isInsecureTlsAllowed()
        ? ['-tls_verify', '0']
        : [];
}

/**
 * What ffmpeg needs to open the source, before `-i`: the playlist's
 * User-Agent, Referer and Origin, as the panel wants them, and
 * {@link certificateArgs}.
 */
function sourceInputArgs(source: AudioRelaySource): string[] {
    const args = certificateArgs(source);
    const userAgent = headerValue(source.userAgent);
    if (userAgent) args.push('-user_agent', userAgent);
    const headers = [
        ['Referer', headerValue(source.referer)],
        ['Origin', headerValue(source.origin)],
    ]
        .filter(([, value]) => value)
        .map(([name, value]) => `${name}: ${value}\r\n`)
        .join('');
    if (headers) args.push('-headers', headers);
    return args;
}

/**
 * Lists the source's tracks without writing anything: ffmpeg prints them on
 * stderr, then stops for want of an output. 1 MB read at most — the tracks
 * were the same as with the default 5 MB, and ffmpeg answered in 64 to 81 ms
 * over loopback (`notes/mesures-hooks/sonde-son/sonde-pistes.cjs`).
 */
export function buildAudioRelayProbeArgs(source: AudioRelaySource): string[] {
    return [
        '-hide_banner',
        '-nostdin',
        ...sourceInputArgs(source),
        '-probesize',
        '1000000',
        '-analyzeduration',
        '1000000',
        '-i',
        source.url,
    ];
}

/**
 * The longest a relay fragment lasts, in microseconds (see the header): the
 * first one, which holds the MP4 header, leaves ffmpeg after 0.25 s of film.
 */
export const AUDIO_RELAY_FRAGMENT_MICROSECONDS = 250000;

/**
 * C367 C — the picture converted, for a film whose picture the player saw
 * never decode: Dragon Ball Z, episode 1, an H.264 Baseline picture
 * Chromium's D3D11 decoder takes and never gives back, without an error
 * (Hugo, 3 Dec 2026 at 14:18: « Si tu peux aussi convertir aussi l'image
 * comme il le fait »; 7 Dec at 02:41: « si on peut être rapide, c'est bien
 * aussi »). The fastest x264 there is, in a profile every decoder plays:
 * - `ultrafast`: the least work per frame — the lightest load, the first
 *   fragment soonest; its larger stream costs nothing over the loopback.
 * - `zerolatency`: each frame leaves the encoder at once (no frame threads
 *   holding a dozen frames back, no lookahead).
 * - `cabac=1`: ultrafast alone writes CAVLC, and x264 then signals
 *   Constrained Baseline — the very profile that froze; CABAC makes it
 *   Main. `deblock=0,0`: the loop filter ultrafast drops, kept for a
 *   picture without blocks.
 * - `main`, `yuv420p`: never High 10 nor 4:2:2 from such a source, which
 *   Chromium does not decode. `-crf 20`: close to the source.
 * - A keyframe every 2 s of film, whatever its frame rate: x264 alone writes
 *   one every 250 frames, and a jump inside what the relay kept
 *   (`audio-relay-kept.ts`) decodes for nothing all that lies between the
 *   keyframe before it and its second.
 */
const CONVERTED_VIDEO_ARGS: readonly string[] = [
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-tune',
    'zerolatency',
    '-x264-params',
    'cabac=1:deblock=0,0',
    '-profile:v',
    'main',
    '-pix_fmt',
    'yuv420p',
    '-crf',
    '20',
    '-force_key_frames',
    'expr:gte(t,n_forced*2)',
];

/**
 * 3R-DBZ-NAL-3-OCTETS — the picture copied, its NAL units re-wrapped.
 * Dragon Ball Z, episodes 1 and 8, carry H.264 whose NAL units are prefixed
 * with 3-byte lengths (`nal_length_size=3` in the provider's scan; episodes
 * 2 to 7: 2), which ISO 14496-15 does not allow (1, 2 or 4) and Chromium
 * never decodes. Read by the <video> of Aurora's exe (the 1, 7 Dec 2026 at
 * 19:18, `notes/fenetre-1-7dec/corrections-1655/dbz/extraits-lus-1917`),
 * 15 s of episode 1 from 42 s, as the relay writes them: copied, no frame in
 * 8 s; re-wrapped, the first frame at 102 ms; converted, at 101 ms.
 * `h264_mp4toannexb` turns the units into start codes, and the MP4 muxer
 * writes them back with 4-byte lengths: the source's picture, untouched,
 * without x264's work.
 */
const REWRAPPED_VIDEO_ARGS: readonly string[] = [
    '-c:v',
    'copy',
    '-bsf:v',
    'h264_mp4toannexb',
];

/** The picture's arguments: converted, re-wrapped, or copied as it is. */
function videoArgs(video: 'copy' | 'rewrap' | 'convert'): readonly string[] {
    if (video === 'convert') return CONVERTED_VIDEO_ARGS;
    return video === 'rewrap' ? REWRAPPED_VIDEO_ARGS : ['-c:v', 'copy'];
}

/**
 * The sounds a relay gives: `true` every one (C288), `false` the first, a
 * number that one only — the N of `-map 0:a:N` (C416 A: the phone, whose
 * browser plays the first track of a stream and lists none, asks for one).
 */
export type AudioRelaySounds = boolean | number;

/** `-map`'s sound: one track, every one, or the first. */
function soundMap(sounds: AudioRelaySounds): string {
    if (typeof sounds === 'number') return `0:a:${sounds}?`;
    return sounds ? '0:a?' : '0:a:0?';
}

/**
 * Everything up to the output: the source read from `start`, its picture
 * copied — re-wrapped, `rewrapVideo`, or converted, `convertVideo` —, its
 * sounds ({@link AudioRelaySounds}) in AAC stereo.
 *
 * `endsWhenCut` (3R-RELAIS-COUPE-RELANCE-SANS-COMPTE-F1): ffmpeg does not
 * connect again by itself. Its provider keeps the most recent connection:
 * asked again 2 to 28 ms after a cut (measured on 22 Dec 2026,
 * `notes/fenetre-1-22dec/film-coupe/sonde-ffmpeg.txt`), it cut in turn the
 * parent of Hugo's who had just taken the account's place (#2628), and the
 * player never knew. The stream ends there; the player asks the account.
 *
 * `fromKeyframe`: nothing is thrown away between the keyframe and `start`.
 */
function relayInputArgs(
    source: AudioRelaySource,
    start: number,
    sounds: AudioRelaySounds = false,
    video: 'copy' | 'rewrap' | 'convert' = 'copy',
    endsWhenCut = false,
    fromKeyframe = false
): string[] {
    const args = [
        '-hide_banner',
        '-loglevel',
        'error',
        '-nostdin',
        ...sourceInputArgs(source),
    ];

    // A dropped connection resumes where it stopped instead of ending the
    // film; ffmpeg gives up after 5 s of failed retries.
    if (!endsWhenCut) {
        args.push(
            '-reconnect',
            '1',
            '-reconnect_streamed',
            '1',
            '-reconnect_delay_max',
            '5'
        );
    }

    // Before `-i`: ffmpeg asks the server for that byte range instead of
    // reading the film up to it.
    if (start > 0) {
        if (fromKeyframe) args.push('-noaccurate_seek');
        args.push('-ss', String(start));
    }

    args.push(
        '-i',
        source.url,
        // `?`: a file without a picture or without a sound still plays.
        '-map',
        '0:v:0?',
        '-map',
        soundMap(sounds),
        ...videoArgs(video),
        '-c:a',
        'aac',
        '-ac',
        '2',
        '-b:a',
        '192k',
        // Subtitles and data tracks have no place in the relay's stream.
        '-sn',
        '-dn'
    );
    return args;
}

/**
 * The relay as fragmented MP4. `sounds` true (C288, Hugo, 2 Dec. 2026
 * at 21:43: « tout les pistes sont convertit non quelle soit 1er ou 10eme »):
 * every sound track in AAC, for the PC's player, whose `<video>` lists them
 * (`audioTracks`) and switches between them without a pause — measured in
 * Electron 43.8.7, `notes/fenetre-1-2dec/c288/`. The TV's runs (MPEG-TS,
 * HLS) keep the first only. A number: that track only (C416 A, the phone).
 *
 * `subtitleTracks` (C291 b): after the MP4, untouched, one WebVTT output
 * per text subtitle track, on `pipe:3`, `pipe:4`… (`audio-relay-subtitles`).
 *
 * `source.convertVideo` (C367 C): the picture converted, not copied;
 * `source.rewrapVideo` (3R-DBZ-NAL-3-OCTETS): copied, re-wrapped.
 * `endsWhenCut`: see {@link relayInputArgs}; the player's own runs, on an
 * account (`AudioRelayServerDeps.endsWhenCut`).
 * `fromKeyframe`: from the last keyframe at `startSeconds` or before, its
 * picture track named to say which (`relay-start-name`).
 */
export function buildAudioRelayArgs(
    source: AudioRelaySource,
    startSeconds = 0,
    sounds: AudioRelaySounds = false,
    subtitleTracks: readonly AudioRelaySubtitleTrack[] = [],
    endsWhenCut = false,
    fromKeyframe = false
): string[] {
    const asked = normalizeRelayStart(startSeconds);
    const near = fromKeyframe && asked > 0;
    const start = near ? keyframeSeek(asked) : asked;
    const video =
        source.convertVideo === true
            ? 'convert'
            : source.rewrapVideo === true
              ? 'rewrap'
              : 'copy';
    // DEFAUT-REPLAY-SON-AC3-F7: a raw `.ts` read straight on, once. ffmpeg would
    // ask for its last seconds first, which a play from 0 does without: an
    // account of one place may be refused them, and the film with them.
    const straightOn = endsWhenCut && start === 0 && isRawTs(source.url);
    return [
        ...(straightOn ? ['-seekable', '0'] : []),
        ...relayInputArgs(source, start, sounds, video, endsWhenCut, near),
        ...(near
            ? ['-metadata:s:v:0', `handler_name=${RELAY_START_UNKNOWN}`]
            : []),
        // A fragment at each keyframe AND at least every 0.25 s of film.
        '-frag_duration',
        String(AUDIO_RELAY_FRAGMENT_MICROSECONDS),
        '-movflags',
        'frag_keyframe+delay_moov+default_base_moof',
        '-f',
        'mp4',
        'pipe:1',
        ...subtitleOutputArgs(subtitleTracks, start),
    ];
}

/**
 * DEFAUT-CHAINE-SON-AC3-F7: a channel from now on, as MPEG-TS for mpegts.js,
 * its picture copied, its first sound in AAC. Its tracks known after 1 s of
 * it at most, not 5: the picture waits for that. Cut, it ends
 * (`endsWhenCut`): the page asks for the place before it opens it again.
 *
 * DEFAUT-CHAINE-ENTRELACEE-MUETTE-F6: `source.convertVideo`, a channel in
 * MPEG-2, which no engine of the page reads: its picture converted as a
 * film's. Broadcasts of that age are often interlaced: those frames alone are
 * made whole again (`yadif`), or all that moves would show a comb.
 */
export function buildAudioRelayLiveArgs(source: AudioRelaySource): string[] {
    const converted = source.convertVideo === true;
    return [
        '-analyzeduration',
        '1000000',
        ...relayInputArgs(
            source,
            0,
            false,
            converted ? 'convert' : 'copy',
            true
        ),
        ...(converted ? ['-vf', 'yadif=deint=interlaced'] : []),
        '-f',
        'mpegts',
        'pipe:1',
    ];
}

/**
 * The same film as MPEG-TS, for a DLNA TV (`audio-relay-ts.ts`): a TV can
 * start reading it at any byte. Its clock is shifted by `startSeconds`, so
 * the TV reads the film's own time after a jump (16:01 on the Edenwood:
 * a jump to 0:05:00 read 0:05:04 a few seconds later), never 0 again.
 */
export function buildAudioRelayTsArgs(
    source: AudioRelaySource,
    startSeconds: number
): string[] {
    const start = normalizeRelayStart(startSeconds);
    return [
        ...relayInputArgs(source, start),
        ...(start > 0 ? ['-output_ts_offset', String(start)] : []),
        '-f',
        'mpegts',
        'pipe:1',
    ];
}
