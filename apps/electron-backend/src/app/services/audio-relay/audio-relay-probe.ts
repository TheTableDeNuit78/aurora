/**
 * Whether a film the <video> element plays without a sound track has a
 * sound to give it.
 *
 * Chromium shows no track in two cases it does not tell apart: a sound it
 * cannot decode (AC-3, E-AC-3, DTS…), and no sound at all. The relay helps
 * only the first, and only when the picture can be copied into its MP4:
 * a silent VP8 WebM sent to it came back as nothing at all (ffmpeg: « Could
 * not find tag for codec vp8 », 17 Nov 2026), leaving the film black at 0:00.
 * So the main process lists the tracks first (`buildAudioRelayProbeArgs`).
 */

export interface AudioRelayProbe {
    /** The first picture's codec, cover art left aside; null without one. */
    readonly video: string | null;
    /** Every sound track's codec. */
    readonly audio: readonly string[];
}

/**
 * - `relay`: a sound to give, a picture the MP4 can carry;
 * - `no-audio`: nothing to give, the film plays as it is;
 * - `unsupported-video`: the MP4 cannot carry this picture;
 * - `unknown`: the tracks could not be read (a panel allowing one connection
 *   refuses a second one while the element plays): the relay is tried, and
 *   gives the film back as it was if it fails.
 */
export type AudioRelayVerdict =
    'relay' | 'no-audio' | 'unsupported-video' | 'unknown';

/** Pictures Chromium plays from an MP4 once copied as they are. */
const COPYABLE_VIDEO = new Set(['h264', 'hevc', 'av1', 'vp9']);

// `Stream #0:1(eng): Audio: ac3, 48000 Hz…`, `Stream #0:0[0x100]: Video: h264…`
const STREAM_LINE = /Stream #\d+:\d+\S*: (Video|Audio): ([A-Za-z0-9_]+)/;

/** The tracks ffmpeg printed, or null when it never opened the source. */
export function parseAudioRelayProbe(stderr: string): AudioRelayProbe | null {
    if (!/Input #0/.test(stderr)) return null;
    let video: string | null = null;
    const audio: string[] = [];
    for (const line of stderr.split(/\r?\n/)) {
        const match = STREAM_LINE.exec(line);
        if (!match) continue;
        const [, kind, codec] = match;
        if (kind === 'Audio') {
            audio.push(codec);
        } else if (video === null && !line.includes('(attached pic)')) {
            video = codec;
        }
    }
    return { video, audio };
}

export function audioRelayVerdict(
    probe: AudioRelayProbe | null
): AudioRelayVerdict {
    if (!probe) return 'unknown';
    if (probe.audio.length === 0) return 'no-audio';
    if (probe.video !== null && !COPYABLE_VIDEO.has(probe.video)) {
        return 'unsupported-video';
    }
    return 'relay';
}
