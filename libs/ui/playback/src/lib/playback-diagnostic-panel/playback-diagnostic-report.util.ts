import {
    collectPlaybackCodecs,
    InlinePlaybackPlayer,
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
    PlaybackDrmSystem,
    PlaybackPhase,
    PlaybackRuntimeSupport,
    SHAKA_ERROR_CODE,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import type { StreamRefusal } from '@iptvnator/services';
import type { PlaybackCut } from '@iptvnator/shared/interfaces';
import { getDiagnosticEvidence } from './playback-diagnostic-summary.util';
import {
    BROWSER_SUPPORT_PROBES,
    type BrowserMediaSupport,
    type BrowserTypeSupport,
} from './playback-diagnostic-browser-support.util';

/**
 * 3R-DIAG-SANS-CAUSE-F5 (Hugo, 10 Dec 2026 at 02:07: his copied diagnostic
 * could not tell the provider from the app): what the page knows of the
 * provider's server for this failure. `probe`: the host's probe cannot ask
 * here (`unavailable`: the phone), heard nothing from this address lately
 * (`none`), found no way in (`unreachable`), or got an answer (`answered`,
 * with its status and whether the body was empty).
 */
export interface DiagnosticProviderFacts {
    readonly probe: 'unavailable' | 'none' | 'unreachable' | 'answered';
    readonly httpStatus?: number;
    readonly emptyBody?: boolean;
    /** The provider sends nothing for this title (C425 B). */
    readonly silent?: boolean;
    /** Somebody else on the account (C179). */
    readonly accountInUse?: boolean;
    /** Why it refused this title, as its account says (4.29). */
    readonly refusal?: StreamRefusal | null;
    /**
     * 4-27: the device said it was offline, and nothing answered since —
     * the cause the panel tells first.
     */
    readonly deviceOffline?: boolean;
    /** What the app asked and tried for a film cut while it played. */
    readonly cut?: DiagnosticCutFacts | null;
}

/**
 * 3R-FILM-COUPE-DIAGNOSTIC-MUET-F1 (C647 B; Hugo, 22 Dec 2026 at 21:24: two
 * copied diagnostics, and neither said that a parent held the account): what
 * the account answered last (null: not asked), and how many tries were made.
 */
export interface DiagnosticCutFacts {
    readonly place: PlaybackCut['place'];
    readonly attempts: number;
}

/** The containers a report names, once each (an extension or a MIME subtype). */
const CONTAINERS = [
    'mpd',
    'dash',
    'hls',
    'm3u8',
    'm3u',
    'mp4',
    'm4v',
    'm4s',
    'webm',
    'matroska',
    'mpegts',
    'mpeg-ts',
    'ts',
    'm2ts',
    'mpeg',
    'mpg',
    'vob',
    'avi',
    'divx',
    'asf',
    'wmv',
    'rm',
    'rmvb',
    'mov',
    'flv',
    'ogg',
    'ogv',
    'oga',
    'flac',
    'mp3',
    'aac',
] as const;
const CONTAINER_NAMES: ReadonlyMap<unknown, string> = new Map([
    ['mkv', 'matroska'],
    ['x-matroska', 'matroska'],
    ['quicktime', 'mov'],
    ['x-msvideo', 'avi'],
    ['mp2t', 'mpegts'],
    ['vnd.apple.mpegurl', 'm3u8'],
    ['x-mpegurl', 'm3u8'],
    ['dash+xml', 'mpd'],
]);
/** A week: no film or recording is longer. */
const MAX_SECONDS = 7 * 24 * 3600;
/**
 * Chromium's own name for what failed (« PIPELINE_ERROR_READ » in
 * « PipelineStatus::PIPELINE_ERROR_READ: FFmpegDemuxer: data source error »,
 * « MEDIA_ELEMENT_ERROR » in « MEDIA_ELEMENT_ERROR: Format error »): at the
 * message's head only, capitals and underscores alone — never the rest,
 * which may hold an address (a password in capitals included).
 */
const NATIVE_ERROR_KIND =
    /^(?:[A-Za-z]{1,32}::)?([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)(?::|$)/;
/**
 * The network's own word after Android's name for it (`PhoneFilm.words`:
 * « ERROR_CODE_IO_NETWORK_CONNECTION_FAILED: ERR_EMPTY_RESPONSE »): that word
 * alone, and nothing else in the message.
 */
const NATIVE_ERROR_CAUSE = /^[A-Z][A-Z0-9_]{1,63}: (ERR_[A-Z0-9_]{1,48})$/;

function allowed<T extends string>(
    value: unknown,
    choices: readonly T[]
): T | undefined {
    return choices.find((choice) => choice === value);
}
function integer(value: unknown, min: number, max: number): number | undefined {
    return typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= min &&
        value <= max
        ? value
        : undefined;
}
/** NaN and ±Infinity fall outside the bounds: no `Number.isFinite` needed. */
function seconds(value: unknown): number | undefined {
    return typeof value === 'number' && value >= 0 && value <= MAX_SECONDS
        ? Math.floor(value)
        : undefined;
}
function onlyTrue(value: unknown): true | undefined {
    return value === true ? true : undefined;
}
function nativeErrorKind(message: unknown): string | undefined {
    if (typeof message !== 'string') return undefined;
    const kind = NATIVE_ERROR_KIND.exec(message)?.[1];
    return kind && kind.length <= 64 ? kind : undefined;
}
function nativeErrorCause(message: unknown): string | undefined {
    return typeof message === 'string'
        ? NATIVE_ERROR_CAUSE.exec(message)?.[1]
        : undefined;
}
function booleanOnly(value: unknown): boolean | undefined {
    return typeof value === 'boolean' ? value : undefined;
}
/**
 * 3R-DIAG-NATIF-CANPLAYTYPE-F4: the browser's answers for the fixed probe
 * types, each value from its closed set; nothing when nothing was asked.
 */
function browserSupportReport(
    support: BrowserMediaSupport | undefined
): Record<string, BrowserTypeSupport> | undefined {
    if (!support) return undefined;
    const report: Record<string, BrowserTypeSupport> = {};
    for (const probe of BROWSER_SUPPORT_PROBES) {
        const answer = support[probe.id];
        if (!answer) continue;
        const kept: BrowserTypeSupport = {
            file: allowed(answer.file, ['probably', 'maybe', 'no']),
            mediaSource: booleanOnly(answer.mediaSource),
            decodingFile: booleanOnly(answer.decodingFile),
            decodingMediaSource: booleanOnly(answer.decodingMediaSource),
        };
        if (Object.values(kept).some((value) => value !== undefined)) {
            report[probe.id] = kept;
        }
    }
    return Object.keys(report).length > 0 ? report : undefined;
}
function operatingSystem(agent: string): string {
    if (/Android/i.test(agent)) return 'Android';
    if (/iPhone|iPad|iPod/i.test(agent)) return 'iOS';
    if (/Windows/i.test(agent)) return 'Windows';
    if (/Macintosh|Mac OS X/i.test(agent)) return 'macOS';
    if (/CrOS/i.test(agent)) return 'ChromeOS';
    if (/Linux/i.test(agent)) return 'Linux';
    return 'unknown';
}

/** Explicit allowlist: never serialize the diagnostic, source, or raw error. */
export function createDiagnosticReport(
    issue: PlaybackDiagnostic,
    appVersion: string,
    userAgent: string,
    provider?: DiagnosticProviderFacts,
    browserSupport?: BrowserMediaSupport
): string {
    const evidence = getDiagnosticEvidence(issue);
    const moment = issue.moment;
    const answered = provider?.probe === 'answered';
    const codecs = collectPlaybackCodecs([
        ...issue.videoCodecs.slice(0, 16).map((videoCodec) => ({ videoCodec })),
        ...issue.audioCodecs.slice(0, 16).map((audioCodec) => ({ audioCodec })),
    ]);
    const shakaCode =
        issue.source === 'shaka' ? issue.shaka?.engineCode : undefined;
    return JSON.stringify(
        {
            schemaVersion: 1,
            app: 'Aurora',
            appVersion:
                /^\d{1,4}\.\d{1,4}\.\d{1,4}(?:-(?:alpha|beta|rc)\.?\d{1,5})?$/.test(
                    appVersion
                )
                    ? appVersion
                    : 'unknown',
            os: operatingSystem(userAgent),
            runtime: /Electron\//i.test(userAgent) ? 'electron' : 'browser',
            code: allowed(issue.code, Object.values(PlaybackDiagnosticCode)),
            engine: allowed(
                issue.source,
                Object.values(PlaybackDiagnosticSource)
            ),
            player: allowed(issue.player, Object.values(InlinePlaybackPlayer)),
            runtimeSupport: allowed(
                issue.runtimeSupport,
                Object.values(PlaybackRuntimeSupport)
            ),
            stage: allowed(evidence?.stage, [
                'manifest',
                'level',
                'segment',
                'key',
                'license',
                'media',
                'loader',
                'demux',
                'media-source',
            ]),
            engineCode: Object.values(SHAKA_ERROR_CODE).find(
                (code) => code === shakaCode
            ),
            nativeErrorCode: integer(issue.nativeErrorCode, 0, 99999),
            nativeErrorKind: nativeErrorKind(issue.nativeErrorMessage),
            nativeErrorCause: nativeErrorCause(issue.nativeErrorMessage),
            // 3R-DIAG-SANS-CAUSE-F5: what the player was doing, and where.
            phase: allowed(moment?.phase, Object.values(PlaybackPhase)),
            positionSeconds: seconds(moment?.positionSeconds),
            durationSeconds: seconds(moment?.durationSeconds),
            positionBuffered:
                typeof moment?.positionBuffered === 'boolean'
                    ? moment.positionBuffered
                    : undefined,
            sourceReadBefore: onlyTrue(issue.sourceReadBefore),
            // 3R-SAUT-BLOQUE-SANS-MESSAGE-F4: no error came — stuck this long.
            stalledSeconds: integer(issue.stalledSeconds, 1, 3600),
            httpStatus: integer(
                evidence?.httpStatus ?? issue.httpStatus,
                100,
                599
            ),
            container: allowed(
                CONTAINER_NAMES.get(issue.container) ?? issue.container,
                CONTAINERS
            ),
            ...codecs,
            drmSystems: Object.values(PlaybackDrmSystem).filter((system) =>
                issue.drmSystems?.includes(system)
            ),
            providerProbe: allowed(provider?.probe, [
                'unavailable',
                'none',
                'unreachable',
                'answered',
            ]),
            providerHttpStatus: answered
                ? integer(provider.httpStatus, 100, 599)
                : undefined,
            providerEmptyBody:
                answered && typeof provider.emptyBody === 'boolean'
                    ? provider.emptyBody
                    : undefined,
            providerSilent: onlyTrue(provider?.silent),
            accountInUse: onlyTrue(provider?.accountInUse),
            providerRefusal: allowed(provider?.refusal, [
                'expired',
                'closed',
                'full',
                'network',
            ]),
            // 3R-FILM-COUPE-DIAGNOSTIC-MUET-F1: absent, nothing was cut.
            accountPlace: allowed(provider?.cut?.place, [
                'free',
                'full',
                'unreachable',
                'unknown',
            ]),
            restartAttempts: integer(provider?.cut?.attempts, 0, 3),
            deviceOffline: onlyTrue(provider?.deviceOffline),
            browserSupport: browserSupportReport(browserSupport),
        },
        null,
        2
    );
}
