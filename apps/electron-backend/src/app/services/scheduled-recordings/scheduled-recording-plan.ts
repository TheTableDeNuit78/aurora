/**
 * The decisions of a recording scheduled from the guide, kept free of
 * Electron, ffmpeg and the database so each one is tested on its own.
 *
 * IPTVnator only records what its embedded mpv is playing; Aurora's old app
 * also scheduled a programme from the guide and captured it with ffmpeg at
 * the time it airs. What it learned is kept here, adapted:
 * - a programme that already ended is never caught up — starting then would
 *   record whatever airs now, under the old programme's name (old D134);
 * - a programme already under way records until ITS end (old D391);
 * - a Node timer longer than 24.8 days fires at once, so long waits are
 *   sliced (old D961).
 */

/** Started a minute early: guides drift, and the opening is what matters. */
export const RECORDING_LEAD_MS = 60_000;
/** Kept two minutes past the end: programmes overrun their slot. */
export const RECORDING_TAIL_MS = 120_000;
/** `setTimeout` runs at once beyond 2^31 − 1 ms; waits are cut into days. */
export const MAX_TIMER_SLICE_MS = 24 * 60 * 60 * 1000;
/** A dropped stream is tried again this many times before the capture ends. */
export const MAX_RESTARTS = 30;

export interface RecordingWindow {
    /** When ffmpeg starts: the programme's start minus the lead. */
    readonly startAtMs: number;
    /** When ffmpeg is asked to stop: the programme's end plus the tail. */
    readonly stopAtMs: number;
}

/**
 * The capture window of a programme, from the instants the guide shows
 * (provider clock plus the user's EPG offset). `null` for a programme that
 * already ended or whose times make no sense — nothing can be recorded.
 */
export function recordingWindow(
    programStartMs: number,
    programStopMs: number,
    nowMs: number
): RecordingWindow | null {
    if (
        !Number.isFinite(programStartMs) ||
        !Number.isFinite(programStopMs) ||
        programStopMs <= programStartMs ||
        programStopMs <= nowMs
    ) {
        return null;
    }
    return {
        startAtMs: programStartMs - RECORDING_LEAD_MS,
        stopAtMs: programStopMs + RECORDING_TAIL_MS,
    };
}

export type ScheduleDecision =
    /** Not yet: wake up again in `inMs`. */
    | { readonly kind: 'wait'; readonly inMs: number }
    /** Under way (or due): capture now, stop in `stopInMs`. */
    | { readonly kind: 'start'; readonly stopInMs: number }
    /** The programme ended while nothing could record it. */
    | { readonly kind: 'missed' };

/**
 * What a scheduled entry does at `nowMs` — on launch, on wake from sleep, or
 * when its own timer fires. Late but before the programme's end, it starts
 * and still stops at the planned time; after the programme's end, it is
 * missed (the tail alone is not the programme).
 */
export function decideSchedule(
    entry: {
        readonly startAtMs: number;
        readonly stopAtMs: number;
        readonly programStopMs: number;
    },
    nowMs: number
): ScheduleDecision {
    if (nowMs >= entry.programStopMs || nowMs >= entry.stopAtMs) {
        return { kind: 'missed' };
    }
    if (nowMs >= entry.startAtMs) {
        return { kind: 'start', stopInMs: entry.stopAtMs - nowMs };
    }
    return { kind: 'wait', inMs: entry.startAtMs - nowMs };
}

/** The next timer to arm toward a deadline `inMs` away. */
export function timerSliceMs(inMs: number): number {
    return Math.max(0, Math.min(inMs, MAX_TIMER_SLICE_MS));
}

/** 2 s, 4 s… up to 15 s between two tries of a dropped stream. */
export function restartDelayMs(attempt: number): number {
    return Math.min(15_000, 2_000 * Math.max(1, attempt));
}

export interface RecordingSource {
    /** http(s) only; validated before it reaches here. */
    readonly url: string;
    readonly userAgent?: string | null;
    readonly referer?: string | null;
    readonly origin?: string | null;
}

/** A header value ffmpeg writes on one line: no CR, no LF, trimmed. */
function headerValue(value: string | null | undefined): string {
    return (value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

/**
 * ffmpeg copies the live stream as it comes — every picture and sound track,
 * nothing re-encoded — into MPEG-TS, the container IPTVnator's own recordings
 * use, readable even when cut short. It reads only from the network, retries
 * a dropped connection itself for 5 s, and stops cleanly on `q` (stdin).
 */
export function buildRecordingArgs(
    source: RecordingSource,
    targetPath: string
): string[] {
    const args = [
        '-hide_banner',
        '-loglevel',
        'error',
        '-protocol_whitelist',
        'http,https,tcp,tls,crypto,hls,httpproxy',
    ];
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
    args.push(
        '-reconnect',
        '1',
        '-reconnect_streamed',
        '1',
        '-reconnect_delay_max',
        '5',
        '-i',
        source.url,
        // `?`: a radio without a picture, or a feed without a sound, still
        // records.
        '-map',
        '0:v?',
        '-map',
        '0:a?',
        '-c',
        'copy',
        // Subtitles and data tracks may not fit MPEG-TS as they come.
        '-sn',
        '-dn',
        '-f',
        'mpegts',
        '-y',
        targetPath
    );
    return args;
}

/** Characters Windows refuses in a file name; the range is deliberate. */
// eslint-disable-next-line no-control-regex
const UNSAFE_FILE_CHARS = /[<>:"/\\|?*\u0000-\u001f]/g;

/**
 * `<programme> (<channel>)-<YYYYMMDD-HHMMSS>.ts`, the shape of IPTVnator's
 * own recordings (`embedded-mpv-native.service.ts`) with the programme's name
 * first, since that is what was asked for.
 */
export function recordingFileName(
    programTitle: string,
    channelName: string,
    startedAt: Date
): string {
    const label = [programTitle.trim(), channelName.trim()]
        .filter(Boolean)
        .join(' (')
        .concat(programTitle.trim() && channelName.trim() ? ')' : '');
    const base =
        label.replace(UNSAFE_FILE_CHARS, '_').replace(/\s+/g, ' ').trim() ||
        'Aurora recording';
    const parts = [
        startedAt.getFullYear(),
        startedAt.getMonth() + 1,
        startedAt.getDate(),
        startedAt.getHours(),
        startedAt.getMinutes(),
        startedAt.getSeconds(),
    ].map((part) => String(part).padStart(2, '0'));
    const stamp = `${parts[0]}${parts[1]}${parts[2]}-${parts[3]}${parts[4]}${parts[5]}`;
    return `${base.slice(0, 120)}-${stamp}.ts`;
}
