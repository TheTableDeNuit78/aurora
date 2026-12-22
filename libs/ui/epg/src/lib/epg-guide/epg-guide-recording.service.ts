import { inject, Injectable } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateService } from '@ngx-translate/core';
import { RecordingsService, SettingsStore } from '@iptvnator/services';
import type {
    EpgProgram,
    ScheduledRecording,
    ScheduleRecordingResult,
} from '@iptvnator/shared/interfaces';
import type { EpgGuideRecordingTarget } from './epg-guide-source';

/** « Programmer l'enregistrement », « Programmé », or no button. */
export type EpgGuideRecordingState = 'schedule' | 'scheduled' | null;

/** A programme as the guide shows it: display offset already applied. */
export interface EpgGuideShownProgramme {
    readonly program: EpgProgram;
    readonly startMs: number;
    readonly stopMs: number;
}

type FailedReason = Extract<ScheduleRecordingResult, { ok: false }>['reason'];

const FAILED_KEYS: Readonly<Record<FailedReason, string>> = {
    ended: 'EPG.GUIDE.SCHEDULE_FAILED.ENDED',
    'invalid-url': 'EPG.GUIDE.SCHEDULE_FAILED.INVALID_URL',
    unavailable: 'EPG.GUIDE.SCHEDULE_FAILED.UNAVAILABLE',
    error: 'EPG.GUIDE.SCHEDULE_FAILED.ERROR',
};

/**
 * The guide's « Programmer l'enregistrement » (the old Aurora's
 * `GuidePage.tsx:479,884-893`, adapted): the main process records the
 * programme at its time (`RecordingsService.scheduleRecording`), and a toast
 * says so — « Enregistrement programmé », or why not.
 */
@Injectable({ providedIn: 'root' })
export class EpgGuideRecordingService {
    private readonly recordings = inject(RecordingsService);
    private readonly settings = inject(SettingsStore);
    private readonly snackBar = inject(MatSnackBar);
    private readonly translate = inject(TranslateService);

    /** Nothing once it ended, without ffmpeg, or for a row with no stream. */
    state(
        target: EpgGuideRecordingTarget | null,
        shown: EpgGuideShownProgramme,
        nowMs = Date.now()
    ): EpgGuideRecordingState {
        if (!target || !this.recordings.canSchedule() || shown.stopMs <= nowMs)
            return null;
        return this.entry(target, shown) ? 'scheduled' : 'schedule';
    }

    async schedule(
        target: EpgGuideRecordingTarget,
        shown: EpgGuideShownProgramme
    ): Promise<void> {
        const result = await this.recordings.scheduleRecording({
            ...target,
            program: {
                title: shown.program.title,
                description: shown.program.desc ?? undefined,
                start: new Date(shown.startMs).toISOString(),
                stop: new Date(shown.stopMs).toISOString(),
            },
            directory: this.settings.recordingFolder?.() || undefined,
        });
        this.toast(
            result.ok
                ? 'EPG.GUIDE.RECORDING_SCHEDULED'
                : FAILED_KEYS[result.reason],
            shown.program.title
        );
    }

    async cancel(
        target: EpgGuideRecordingTarget,
        shown: EpgGuideShownProgramme
    ): Promise<void> {
        const entry = this.entry(target, shown);
        if (entry && (await this.recordings.cancelScheduled(entry.id)))
            this.toast('EPG.GUIDE.RECORDING_CANCELLED', shown.program.title);
    }

    /** The same account, the same channel, the same start: not missed. */
    private entry(
        target: EpgGuideRecordingTarget,
        shown: EpgGuideShownProgramme
    ): ScheduledRecording | undefined {
        const channel = target.epgChannelId ?? target.channelName;
        return this.recordings
            .scheduled()
            .find(
                (entry) =>
                    entry.state !== 'missed' &&
                    entry.playlistId === target.playlistId &&
                    (entry.epgChannelId ?? entry.channelName) === channel &&
                    Date.parse(entry.programStart) === shown.startMs
            );
    }

    /** The old guide named the programme under « Enregistrement programmé ». */
    private toast(key: string, title: string): void {
        this.snackBar.open(this.translate.instant(key, { title }), undefined, {
            duration: 4000,
        });
    }
}
