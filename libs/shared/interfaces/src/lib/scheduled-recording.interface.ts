import type {
    RecordingProgramSnapshot,
    RecordingSourceType,
} from './recording-metadata.interface';

/**
 * A programme the user asked, from the guide, to record when it airs.
 *
 * The main process captures it with ffmpeg at that time, whatever the player
 * is doing; the capture itself becomes an ordinary `recordings` row
 * (`sessionId` `scheduled:<id>`), so the Recordings tab lists, plays and
 * removes it like any other.
 */
export interface ScheduleRecordingRequest {
    /** The live stream, http(s) only. */
    url: string;
    userAgent?: string | null;
    referer?: string | null;
    origin?: string | null;
    channelName: string;
    channelLogoUrl?: string;
    playlistId?: string;
    playlistName?: string;
    sourceType?: RecordingSourceType;
    epgChannelId?: string;
    /**
     * The programme, with `start` and `stop` as the instants the guide
     * shows (provider clock plus the user's EPG offset), in ISO.
     */
    program: RecordingProgramSnapshot;
    /** The user's recordings folder; the Downloads folder when empty. */
    directory?: string;
}

export type ScheduledRecordingState =
    /** Waiting for its time. */
    | 'scheduled'
    /** ffmpeg is capturing it; its `recordings` row is `recordingId`. */
    | 'recording'
    /** It ended while nothing could record it. */
    | 'missed';

/** Why a scheduled programme could not be recorded. */
export type ScheduledRecordingMissedReason =
    /** Aurora was closed when it aired. */
    | 'closed'
    /** The computer was asleep when it aired. */
    | 'asleep'
    /** The capture could not start (no ffmpeg, folder refused…). */
    | 'error';

export interface ScheduledRecording {
    id: string;
    state: ScheduledRecordingState;
    missedReason?: ScheduledRecordingMissedReason;
    channelName: string;
    channelLogoUrl?: string;
    playlistId?: string;
    epgChannelId?: string;
    programTitle: string;
    /** ISO, as the guide shows it. */
    programStart: string;
    /** ISO, as the guide shows it. */
    programStop: string;
    /** When the capture starts and stops, margins included (ISO). */
    captureStart: string;
    captureStop: string;
    /** The `recordings` row of the capture under way. */
    recordingId?: number;
}

export type ScheduleRecordingResult =
    | { ok: true; scheduled: ScheduledRecording }
    | {
          ok: false;
          reason:
              /** Not an http(s) address the main process may open. */
              | 'invalid-url'
              /** The programme already ended, or its times make no sense. */
              | 'ended'
              /** This build has no ffmpeg to record with. */
              | 'unavailable'
              /** The request failed on its way (renderer side only). */
              | 'error';
      };
