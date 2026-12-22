/**
 * What the scheduled-recordings service keeps and needs: its saved entry,
 * the dependencies it is given (Electron, ffmpeg, the database — swapped for
 * fakes in its spec), and the pure conversions around them.
 */
import type {
    ScheduledRecording,
    ScheduledRecordingMissedReason,
    ScheduleRecordingRequest,
} from '@iptvnator/shared/interfaces';
import { recordingFileName } from './scheduled-recording-plan';

/** What the service needs of a running ffmpeg. */
export interface CaptureProcess {
    /** Asks ffmpeg to stop cleanly (`q` on its stdin). */
    requestStop(): void;
    kill(): void;
    /** Called once, when ffmpeg exited or could not start. */
    onExit(listener: (code: number | null, errorTail: string) => void): void;
}

export interface RecordingRowValues {
    sessionId: string;
    filePath: string;
    channelName: string;
    channelLogoUrl?: string;
    playlistId?: string;
    playlistName?: string;
    sourceType?: ScheduleRecordingRequest['sourceType'];
    epgChannelId?: string;
    programTitle: string;
    programDescription?: string;
    programStart: string;
    programStop: string;
    startedAt: string;
}

export type FinishedRecordingStatus = 'completed' | 'interrupted' | 'failed';

export interface ScheduledRecordingsDeps {
    now(): number;
    newId(): string;
    /** The saved list (JSON), or null when nothing was ever scheduled. */
    load(): Promise<string | null>;
    save(json: string): Promise<void>;
    /** The ffmpeg to run, or null when this build has none. */
    binary(): string | null;
    spawn(binary: string, args: string[]): CaptureProcess;
    /** Creates the folder and reserves a free file name in it; full path. */
    reserveFile(directory: string, fileName: string): string;
    defaultDirectory(): string;
    /** Bytes on disk; 0 when absent; null when it could not be read. */
    fileSize(filePath: string): Promise<number | null>;
    removeFile(filePath: string): void;
    insertRow(values: RecordingRowValues): Promise<number>;
    finishRow(
        rowId: number,
        status: FinishedRecordingStatus,
        fileSizeBytes: number | null,
        errorMessage?: string
    ): Promise<void>;
    broadcast(): void;
    setTimer(callback: () => void, ms: number): unknown;
    clearTimer(handle: unknown): void;
    warn?(message: string): void;
}

/** One saved entry: the request, plus what the service decided for it. */
export interface ScheduledEntry {
    id: string;
    state: ScheduledRecording['state'];
    missedReason?: ScheduledRecordingMissedReason;
    request: ScheduleRecordingRequest;
    startAtMs: number;
    stopAtMs: number;
    programStopMs: number;
    recordingId?: number;
}

/** A missed entry no one dismissed leaves the list after 30 days. */
const MISSED_KEPT_MS = 30 * 24 * 60 * 60 * 1000;

/** The saved list, keeping only well-formed entries and recent misses. */
export function parseEntries(
    json: string | null,
    nowMs: number
): ScheduledEntry[] {
    if (!json) return [];
    let raw: unknown;
    try {
        raw = JSON.parse(json);
    } catch {
        return [];
    }
    if (!Array.isArray(raw)) return [];
    return raw.filter((value): value is ScheduledEntry => {
        if (!value || typeof value !== 'object') return false;
        const entry = value as Partial<ScheduledEntry>;
        if (
            typeof entry.id !== 'string' ||
            typeof entry.startAtMs !== 'number' ||
            typeof entry.stopAtMs !== 'number' ||
            typeof entry.programStopMs !== 'number' ||
            (entry.state !== 'scheduled' &&
                entry.state !== 'recording' &&
                entry.state !== 'missed') ||
            !entry.request ||
            typeof entry.request.url !== 'string' ||
            typeof entry.request.channelName !== 'string' ||
            !entry.request.program ||
            typeof entry.request.program.title !== 'string'
        ) {
            return false;
        }
        return !(
            entry.state === 'missed' &&
            nowMs - entry.programStopMs > MISSED_KEPT_MS
        );
    });
}

/** What the renderer sees of an entry — never the stream's address. */
export function toScheduledRecording(
    entry: ScheduledEntry
): ScheduledRecording {
    const { request } = entry;
    return {
        id: entry.id,
        state: entry.state,
        missedReason: entry.state === 'missed' ? entry.missedReason : undefined,
        channelName: request.channelName,
        channelLogoUrl: request.channelLogoUrl,
        playlistId: request.playlistId,
        epgChannelId: request.epgChannelId,
        programTitle: request.program.title,
        programStart: request.program.start,
        programStop: request.program.stop,
        captureStart: new Date(entry.startAtMs).toISOString(),
        captureStop: new Date(entry.stopAtMs).toISOString(),
        recordingId:
            entry.state === 'recording' ? entry.recordingId : undefined,
    };
}

/** A new empty file for the capture, or null when the folder refuses it. */
export function reserveCaptureFile(
    deps: ScheduledRecordingsDeps,
    entry: ScheduledEntry
): string | null {
    const fileName = recordingFileName(
        entry.request.program.title,
        entry.request.channelName,
        new Date(deps.now())
    );
    const directory =
        entry.request.directory?.trim() || deps.defaultDirectory();
    try {
        return deps.reserveFile(directory, fileName);
    } catch (error) {
        deps.warn?.(
            `[Recordings] no file for a scheduled capture: ${String(error)}`
        );
        return null;
    }
}

/** The `recordings` row of a capture: `sessionId` `scheduled:<id>`. */
export function captureRowValues(
    entry: ScheduledEntry,
    filePath: string,
    nowMs: number
): RecordingRowValues {
    const { request } = entry;
    return {
        sessionId: `scheduled:${entry.id}`,
        filePath,
        channelName: request.channelName,
        channelLogoUrl: request.channelLogoUrl,
        playlistId: request.playlistId,
        playlistName: request.playlistName,
        sourceType: request.sourceType,
        epgChannelId: request.epgChannelId,
        programTitle: request.program.title,
        programDescription: request.program.description,
        programStart: request.program.start,
        programStop: request.program.stop,
        startedAt: new Date(nowMs).toISOString(),
    };
}
