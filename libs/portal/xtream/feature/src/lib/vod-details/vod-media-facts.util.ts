import {
    qualityFromDimensions,
    readStreamInfo,
} from '@iptvnator/portal/shared/data-access';

/**
 * Idea 5 (CHOISIES.md:25): the file's real quality on a film's sheet — the
 * provider's own scan of it (`get_vod_info` → `info.video`, `info.bitrate`),
 * never guessed from the title, as the old sheet showed it
 * (MediaChips.tsx:19-52): « 4K » (« 3840×1600 px »), « H.265 », « 8.2 Mb/s »,
 * « 23.98 i/s ». Nothing scanned: no chip — empty beats wrong.
 */
export interface VodMediaFacts {
    readonly resolution: {
        readonly label: string;
        /** « 1920×1080 px », when both sides are known. */
        readonly tooltip: string | null;
    } | null;
    readonly codec: string | null;
    readonly bitrate: string | null;
    /** Frames per second as text (« 23.98 »); the template adds the unit. */
    readonly frameRate: string | null;
}

/** ffprobe's video stream, as panels relay it (all optional, all untyped). */
interface ScannedVideo {
    codec_name?: unknown;
    codec_long_name?: unknown;
    width?: unknown;
    height?: unknown;
    coded_width?: unknown;
    coded_height?: unknown;
    bit_rate?: unknown;
    avg_frame_rate?: unknown;
    r_frame_rate?: unknown;
    fps?: unknown;
}

interface ScannedInfo {
    video?: unknown;
    bitrate?: unknown;
    width?: unknown;
    height?: unknown;
    video_codec?: unknown;
}

/**
 * Above this, `info.bitrate` cannot be kb/s (a UHD Blu-ray peaks near
 * 128 Mb/s): a panel sending bits per second there is not read as a fact.
 */
const MAX_PLAUSIBLE_KBPS = 200_000;

export function vodMediaFacts(info: unknown): VodMediaFacts | null {
    if (!info || typeof info !== 'object' || Array.isArray(info)) {
        return null;
    }
    const scanned = info as ScannedInfo;
    const video = (readStreamInfo(scanned.video) ?? {}) as ScannedVideo;

    const width =
        positive(video.width) ??
        positive(video.coded_width) ??
        positive(scanned.width);
    const height =
        positive(video.height) ??
        positive(video.coded_height) ??
        positive(scanned.height);
    const quality = qualityFromDimensions(width, height);
    const resolution = quality
        ? {
              // The old sheet's « 4K », the name everyone reads for 2160p.
              label: quality === '2160p' ? '4K' : quality,
              tooltip: width && height ? `${width}×${height} px` : null,
          }
        : null;

    const codec = prettyCodec(
        text(video.codec_name) ??
            text(video.codec_long_name) ??
            text(scanned.video_codec)
    );

    const providerKbps = positive(scanned.bitrate);
    const streamBps = positive(video.bit_rate);
    const kbps =
        providerKbps !== null && providerKbps <= MAX_PLAUSIBLE_KBPS
            ? providerKbps
            : streamBps !== null
              ? streamBps / 1000
              : null;
    const bitrate =
        kbps === null
            ? null
            : kbps >= 1000
              ? `${(kbps / 1000).toFixed(1)} Mb/s`
              : `${Math.round(kbps)} kb/s`;

    // Each field in turn: a « 0/0 » average does not hide a real nominal rate.
    const fps = [video.avg_frame_rate, video.r_frame_rate, video.fps]
        .map(parseFrameRate)
        .find((value): value is number => value !== null);
    const frameRate = fps === undefined ? null : String(fps);

    return resolution || codec || bitrate || frameRate
        ? { resolution, codec, bitrate, frameRate }
        : null;
}

/** The names the old sheet wrote (MediaChips.tsx:4-12); others in capitals. */
function prettyCodec(raw: string | null): string | null {
    if (!raw) return null;
    const lower = raw.toLowerCase();
    if (lower.includes('hevc') || lower.includes('265')) return 'H.265';
    if (lower.includes('avc') || lower.includes('264')) return 'H.264';
    if (lower.includes('av1')) return 'AV1';
    if (lower.includes('vp9')) return 'VP9';
    return raw.toUpperCase();
}

/** « 24000/1001 », « 25 » or 23.976 → frames per second, to the hundredth. */
function parseFrameRate(value: unknown): number | null {
    let fps: number;
    if (typeof value === 'number') {
        fps = value;
    } else {
        const raw = text(value);
        if (!raw) return null;
        const [numerator, denominator] = raw.split('/');
        fps =
            Number(numerator) /
            (denominator === undefined ? 1 : Number(denominator));
    }
    return Number.isFinite(fps) && fps > 0 && fps < 1000
        ? Math.round(fps * 100) / 100
        : null;
}

function positive(value: unknown): number | null {
    const number =
        typeof value === 'string' && value.trim() !== ''
            ? Number(value)
            : value;
    return typeof number === 'number' && Number.isFinite(number) && number > 0
        ? number
        : null;
}

function text(value: unknown): string | null {
    return typeof value === 'string' && value.trim() !== ''
        ? value.trim()
        : null;
}
