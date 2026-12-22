/**
 * IPC of the recordings scheduled from the guide: schedule one, list them,
 * cancel one. The renderer's request is rebuilt field by field — only
 * strings where strings belong, only an http(s) stream — before it reaches
 * the service that will hand its address to ffmpeg.
 */
import type {
    RecordingSourceType,
    ScheduledRecording,
    ScheduleRecordingRequest,
    ScheduleRecordingResult,
} from '@iptvnator/shared/interfaces';
import { ipcMain } from 'electron';
import { scheduledRecordings } from '../../services/scheduled-recordings/scheduled-recordings.instance';
import type { ScheduledRecordingsService } from '../../services/scheduled-recordings/scheduled-recordings.service';
import { UnsafeUrlError, validateRemoteUrl } from '../url-safety';

export const RECORDINGS_SCHEDULE = 'RECORDINGS_SCHEDULE';
export const RECORDINGS_SCHEDULED_LIST = 'RECORDINGS_SCHEDULED_LIST';
export const RECORDINGS_CANCEL_SCHEDULED = 'RECORDINGS_CANCEL_SCHEDULED';

const SOURCE_TYPES: readonly RecordingSourceType[] = [
    'm3u',
    'xtream',
    'stalker',
];

type Service = Pick<ScheduledRecordingsService, 'schedule' | 'list' | 'cancel'>;

/** A trimmed one-line string of at most `max` characters, or undefined. */
function text(value: unknown, max = 500): string | undefined {
    if (typeof value !== 'string') return undefined;
    const clean = value.replace(/[\r\n]+/g, ' ').trim();
    return clean ? clean.slice(0, max) : undefined;
}

/** An instant the guide showed, as ISO, or undefined. */
function instant(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined;
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

export async function scheduleRecording(
    payload: unknown,
    service: Service = scheduledRecordings
): Promise<ScheduleRecordingResult> {
    const raw = (payload ?? {}) as Partial<
        Record<keyof ScheduleRecordingRequest, unknown>
    >;
    const program = (raw.program ?? {}) as Record<string, unknown>;
    const channelName = text(raw.channelName, 300);
    const title = text(program['title'], 300);
    const start = instant(program['start']);
    const stop = instant(program['stop']);
    if (!channelName || !title || !start || !stop) {
        return { ok: false, reason: 'ended' };
    }
    const rawUrl = typeof raw.url === 'string' ? raw.url.trim() : '';
    let url: string;
    try {
        // Private networks allowed: a panel on the home network plays too.
        url = (
            await validateRemoteUrl(rawUrl, { allowPrivateNetworks: true })
        ).url.toString();
    } catch (error) {
        if (error instanceof UnsafeUrlError) {
            return { ok: false, reason: 'invalid-url' };
        }
        throw error;
    }
    // Absent fields stay undefined: the saved JSON leaves them out.
    return service.schedule({
        url,
        userAgent: text(raw.userAgent),
        referer: text(raw.referer, 2000),
        origin: text(raw.origin, 2000),
        channelName,
        channelLogoUrl: text(raw.channelLogoUrl, 2000),
        playlistId: text(raw.playlistId, 200),
        playlistName: text(raw.playlistName, 300),
        sourceType: SOURCE_TYPES.find((type) => type === raw.sourceType),
        epgChannelId: text(raw.epgChannelId, 300),
        program: {
            title,
            description: text(program['description'], 4000),
            start,
            stop,
        },
        directory: text(raw.directory, 1000),
    });
}

export function listScheduledRecordings(
    service: Service = scheduledRecordings
): Promise<ScheduledRecording[]> {
    return service.list();
}

export function cancelScheduledRecording(
    id: unknown,
    service: Service = scheduledRecordings
): Promise<boolean> {
    return typeof id === 'string' && id
        ? service.cancel(id)
        : Promise.resolve(false);
}

export function registerRecordingScheduleEvents(): void {
    ipcMain.handle(RECORDINGS_SCHEDULE, (_event, payload: unknown) =>
        scheduleRecording(payload)
    );
    ipcMain.handle(RECORDINGS_SCHEDULED_LIST, () => listScheduledRecordings());
    ipcMain.handle(RECORDINGS_CANCEL_SCHEDULED, (_event, id: unknown) =>
        cancelScheduledRecording(id)
    );
}
