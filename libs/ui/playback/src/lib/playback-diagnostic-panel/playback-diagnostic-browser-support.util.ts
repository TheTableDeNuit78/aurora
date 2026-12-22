import {
    PlaybackDiagnosticSource,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';

/**
 * 3R-DIAG-NATIF-CANPLAYTYPE-F4 — what this browser says it reads, told in a
 * copied diagnostic when its own <video> refused a file (Hugo's phone, 11 Dec
 * 2026 at 23:16: « unsupported-container », a native 4, a .mkv his PC reads).
 * One copy then tells a refused container (Matroska) from a refused sound
 * (AC-3, E-AC-3) or picture (HEVC): the first a newer engine could read, the
 * last only a PC that converts it. Fixed types only: never the film's own
 * address, name or headers.
 */
export const BROWSER_SUPPORT_PROBES = [
    { id: 'matroska', kind: 'video', type: 'video/x-matroska' },
    {
        id: 'matroska-h264',
        kind: 'video',
        type: 'video/x-matroska; codecs="avc1.640028"',
    },
    { id: 'mp4-h264', kind: 'video', type: 'video/mp4; codecs="avc1.640028"' },
    {
        id: 'mp4-hevc',
        kind: 'video',
        type: 'video/mp4; codecs="hvc1.1.6.L120.90"',
    },
    { id: 'mp4-aac', kind: 'audio', type: 'audio/mp4; codecs="mp4a.40.2"' },
    { id: 'mp4-ac3', kind: 'audio', type: 'audio/mp4; codecs="ac-3"' },
    { id: 'mp4-eac3', kind: 'audio', type: 'audio/mp4; codecs="ec-3"' },
] as const;

export type BrowserSupportProbeId =
    (typeof BROWSER_SUPPORT_PROBES)[number]['id'];

/** `canPlayType`'s answer, its empty string named. */
export type BrowserFileSupport = 'probably' | 'maybe' | 'no';

export interface BrowserTypeSupport {
    /** `<video>.canPlayType`: the native player, a file. */
    readonly file?: BrowserFileSupport;
    /** `MediaSource.isTypeSupported`: the engines that feed the page. */
    readonly mediaSource?: boolean;
    /** `mediaCapabilities.decodingInfo({ type: 'file' }).supported`. */
    readonly decodingFile?: boolean;
    /** `mediaCapabilities.decodingInfo({ type: 'media-source' }).supported`. */
    readonly decodingMediaSource?: boolean;
}

export type BrowserMediaSupport = Partial<
    Record<BrowserSupportProbeId, BrowserTypeSupport>
>;

/** A browser that says nothing within this time says nothing. */
export const DECODING_INFO_TIMEOUT_MS = 2000;

/**
 * Only a refusal of the native player that had no answer yet: its 4 (« not
 * supported ») or its 3 (« decode »). A source this app already read is a
 * fetch that failed (a network error): the browser reads its container.
 */
export function asksBrowserSupport(issue: PlaybackDiagnostic): boolean {
    return (
        issue.source === PlaybackDiagnosticSource.Native &&
        (issue.nativeErrorCode === 3 || issue.nativeErrorCode === 4) &&
        issue.sourceReadBefore !== true
    );
}

type ProbeWindow = Pick<Window, 'document' | 'navigator'> & {
    readonly MediaSource?: { isTypeSupported?(type: string): boolean };
};

/** What the browser answers at once: `canPlayType` and `isTypeSupported`. */
export function probeBrowserMediaSupport(
    view: ProbeWindow | null | undefined
): BrowserMediaSupport {
    if (!view) return {};
    let video: HTMLVideoElement | undefined;
    try {
        video = view.document.createElement('video');
    } catch {
        video = undefined;
    }
    const support: BrowserMediaSupport = {};
    for (const probe of BROWSER_SUPPORT_PROBES) {
        const file = fileSupport(video, probe.type);
        const mediaSource = mediaSourceSupport(view, probe.type);
        if (file === undefined && mediaSource === undefined) continue;
        support[probe.id] = {
            ...(file !== undefined ? { file } : {}),
            ...(mediaSource !== undefined ? { mediaSource } : {}),
        };
    }
    return support;
}

/**
 * What `mediaCapabilities.decodingInfo` answers, for a file and for the
 * engines' MediaSource; a type without codecs is not asked (the API refuses
 * it), and an answer later than `timeoutMs` is no answer.
 */
export async function probeBrowserDecoding(
    view: ProbeWindow | null | undefined,
    timeoutMs = DECODING_INFO_TIMEOUT_MS
): Promise<BrowserMediaSupport> {
    const capabilities = view?.navigator?.mediaCapabilities;
    if (!capabilities || typeof capabilities.decodingInfo !== 'function') {
        return {};
    }
    const asked = BROWSER_SUPPORT_PROBES.filter((probe) =>
        probe.type.includes('codecs=')
    );
    const answers = await Promise.all(
        asked.map(async (probe) => {
            const [decodingFile, decodingMediaSource] = await Promise.all([
                decodingSupport(capabilities, probe, 'file', timeoutMs),
                decodingSupport(capabilities, probe, 'media-source', timeoutMs),
            ]);
            return { id: probe.id, decodingFile, decodingMediaSource };
        })
    );
    const support: BrowserMediaSupport = {};
    for (const { id, decodingFile, decodingMediaSource } of answers) {
        if (decodingFile === undefined && decodingMediaSource === undefined) {
            continue;
        }
        support[id] = {
            ...(decodingFile !== undefined ? { decodingFile } : {}),
            ...(decodingMediaSource !== undefined
                ? { decodingMediaSource }
                : {}),
        };
    }
    return support;
}

/** Both answers for one probe, side by side. */
export function mergeBrowserSupport(
    now: BrowserMediaSupport,
    decoding: BrowserMediaSupport
): BrowserMediaSupport {
    const merged: BrowserMediaSupport = { ...now };
    for (const probe of BROWSER_SUPPORT_PROBES) {
        const later = decoding[probe.id];
        if (later) merged[probe.id] = { ...merged[probe.id], ...later };
    }
    return merged;
}

function fileSupport(
    video: HTMLVideoElement | undefined,
    type: string
): BrowserFileSupport | undefined {
    if (!video || typeof video.canPlayType !== 'function') return undefined;
    try {
        const answer = video.canPlayType(type);
        return answer === 'probably' || answer === 'maybe' ? answer : 'no';
    } catch {
        return undefined;
    }
}

function mediaSourceSupport(
    view: ProbeWindow,
    type: string
): boolean | undefined {
    const isTypeSupported = view.MediaSource?.isTypeSupported;
    if (typeof isTypeSupported !== 'function') return undefined;
    try {
        const answer = isTypeSupported.call(view.MediaSource, type);
        return typeof answer === 'boolean' ? answer : undefined;
    } catch {
        return undefined;
    }
}

async function decodingSupport(
    capabilities: MediaCapabilities,
    probe: (typeof BROWSER_SUPPORT_PROBES)[number],
    type: MediaDecodingType,
    timeoutMs: number
): Promise<boolean | undefined> {
    const configuration: MediaDecodingConfiguration =
        probe.kind === 'video'
            ? {
                  type,
                  video: {
                      contentType: probe.type,
                      width: 1920,
                      height: 1080,
                      bitrate: 8_000_000,
                      framerate: 25,
                  },
              }
            : { type, audio: { contentType: probe.type } };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        const answer = await Promise.race([
            capabilities.decodingInfo(configuration),
            new Promise<undefined>((resolve) => {
                timer = setTimeout(() => resolve(undefined), timeoutMs);
            }),
        ]);
        return typeof answer?.supported === 'boolean'
            ? answer.supported
            : undefined;
    } catch {
        return undefined;
    } finally {
        if (timer !== undefined) clearTimeout(timer);
    }
}
