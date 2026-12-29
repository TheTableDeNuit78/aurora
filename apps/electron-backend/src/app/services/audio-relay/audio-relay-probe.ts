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

/** In pixels. */
export interface AudioRelayVideoSize {
    readonly height: number;
    readonly width: number;
}

export interface AudioRelayProbe {
    /** The first picture's codec, cover art left aside; null without one. */
    readonly video: string | null;
    /** That picture's size; absent when ffmpeg gave none. */
    readonly videoSize?: AudioRelayVideoSize;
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

// `…: hevc (Main 10) (hvc1 / 0x31637668), yuv420p10le(tv, bt709), 3840x1600 [SAR…`
const VIDEO_SIZE = /, (\d+)x(\d+)(?=[\s,]|$)/;

function videoSizeOf(line: string): AudioRelayVideoSize | undefined {
    const [, width, height] = (VIDEO_SIZE.exec(line) ?? []).map(Number);
    return width > 0 && height > 0 ? { height, width } : undefined;
}

/** The tracks ffmpeg printed, or null when it never opened the source. */
export function parseAudioRelayProbe(stderr: string): AudioRelayProbe | null {
    if (!/Input #0/.test(stderr)) return null;
    let video: string | null = null;
    let videoSize: AudioRelayVideoSize | undefined;
    const audio: string[] = [];
    for (const line of stderr.split(/\r?\n/)) {
        const match = STREAM_LINE.exec(line);
        if (!match) continue;
        const [, kind, codec] = match;
        if (kind === 'Audio') {
            audio.push(codec);
        } else if (video === null && !line.includes('(attached pic)')) {
            video = codec;
            videoSize = videoSizeOf(line);
        }
    }
    return { video, audio, ...(videoSize ? { videoSize } : {}) };
}

// `  Duration: 01:58:20.04, start: 0.000000, bitrate: 4012 kb/s`
const DURATION_LINE = /Duration: (\d+):(\d{2}):(\d{2}(?:\.\d+)?)/;

/**
 * The film's length as ffmpeg read it, in seconds; null for a live stream
 * (`Duration: N/A`) or when the source never opened. A film sent to the TV
 * (C228 d) needs it when the catalogue gives none: the TV is told the
 * relay is live, so it never knows the length by itself.
 */
export function parseAudioRelayDuration(stderr: string): number | null {
    const match = DURATION_LINE.exec(stderr);
    if (!match) return null;
    const seconds =
        Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
    return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

// The same line's `bitrate: 4012 kb/s`; `bitrate: N/A` for a live stream.
const BIT_RATE = /Duration: [^\n]*?bitrate: (\d+) kb\/s/;

/**
 * The source's average bit rate as ffmpeg read it (its size over its
 * length), in kb/s; null when it gave none. The DLNA TV's stream is
 * announced with a length worked out from it (`relayTsPlan`).
 */
export function parseAudioRelayBitRate(stderr: string): number | null {
    const match = BIT_RATE.exec(stderr);
    if (!match) return null;
    const kbps = Number(match[1]);
    return Number.isFinite(kbps) && kbps > 0 ? kbps : null;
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
