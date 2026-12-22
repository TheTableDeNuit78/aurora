import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateService } from '@ngx-translate/core';
import { RecordingsService, SettingsStore } from '@iptvnator/services';
import type {
    EpgProgram,
    ScheduledRecording,
    ScheduleRecordingResult,
} from '@iptvnator/shared/interfaces';
import {
    EpgGuideRecordingService,
    type EpgGuideShownProgramme,
} from './epg-guide-recording.service';
import type { EpgGuideRecordingTarget } from './epg-guide-source';

/** The toast names the programme, as the old guide did. */
const TITLED = '{"title":"Evening News"}';
const START = Date.parse('2026-11-20T20:00:00.000Z');
const STOP = Date.parse('2026-11-20T21:00:00.000Z');

const target: EpgGuideRecordingTarget = {
    url: 'http://provider.example/live/u/p/101.ts',
    userAgent: 'Agent',
    referer: null,
    origin: null,
    channelName: 'Synthetic One',
    playlistId: 'p1',
    playlistName: 'Synthetic Portal',
    sourceType: 'xtream',
    epgChannelId: 'p1:101',
};

function shown(
    desc: string | null = 'The evening news.'
): EpgGuideShownProgramme {
    const program: EpgProgram = {
        start: '2026-11-20T19:00:00.000Z',
        stop: '2026-11-20T20:00:00.000Z',
        channel: 'one',
        title: 'Evening News',
        desc,
        category: null,
    };
    return { program, startMs: START, stopMs: STOP };
}

function entry(patch: Partial<ScheduledRecording> = {}): ScheduledRecording {
    return {
        id: 'sched-1',
        state: 'scheduled',
        channelName: 'Synthetic One',
        playlistId: 'p1',
        epgChannelId: 'p1:101',
        programTitle: 'Evening News',
        programStart: new Date(START).toISOString(),
        programStop: new Date(STOP).toISOString(),
        captureStart: new Date(START - 60_000).toISOString(),
        captureStop: new Date(STOP + 120_000).toISOString(),
        ...patch,
    };
}

describe('EpgGuideRecordingService', () => {
    const canSchedule = signal(true);
    const scheduled = signal<ScheduledRecording[]>([]);
    const recordingFolder = signal('');
    const scheduleRecording = jest.fn<
        Promise<ScheduleRecordingResult>,
        [unknown]
    >();
    const cancelScheduled = jest.fn<Promise<boolean>, [string]>();
    const open = jest.fn();
    let service: EpgGuideRecordingService;

    beforeEach(() => {
        canSchedule.set(true);
        scheduled.set([]);
        recordingFolder.set('');
        scheduleRecording.mockReset();
        cancelScheduled.mockReset();
        open.mockReset();
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: RecordingsService,
                    useValue: {
                        canSchedule,
                        scheduled,
                        scheduleRecording,
                        cancelScheduled,
                    },
                },
                { provide: SettingsStore, useValue: { recordingFolder } },
                { provide: MatSnackBar, useValue: { open } },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string, params?: object) =>
                            `t:${key} ${JSON.stringify(params)}`,
                    },
                },
            ],
        });
        service = TestBed.inject(EpgGuideRecordingService);
    });

    it('offers the button until the programme ends, and only with a stream and ffmpeg', () => {
        expect(service.state(target, shown(), START - 3_600_000)).toBe(
            'schedule'
        );
        // On air: still offered, as the old guide did (`prog.end > now`).
        expect(service.state(target, shown(), START + 60_000)).toBe('schedule');
        expect(service.state(target, shown(), STOP)).toBeNull();
        expect(service.state(null, shown(), START)).toBeNull();
        canSchedule.set(false);
        expect(service.state(target, shown(), START)).toBeNull();
    });

    it('says « Programmé » for the same account, channel and start only, never for a missed one', () => {
        scheduled.set([entry()]);
        expect(service.state(target, shown(), START)).toBe('scheduled');
        scheduled.set([entry({ state: 'recording' })]);
        expect(service.state(target, shown(), START)).toBe('scheduled');
        for (const other of [
            entry({ state: 'missed', missedReason: 'closed' }),
            entry({ playlistId: 'p2' }),
            entry({ epgChannelId: 'p1:102' }),
            entry({ programStart: new Date(START + 60_000).toISOString() }),
        ]) {
            scheduled.set([other]);
            expect(service.state(target, shown(), START)).toBe('schedule');
        }
        // Without an EPG key, the channel name tells them apart.
        const unkeyed = { ...target, epgChannelId: undefined };
        scheduled.set([entry({ epgChannelId: undefined })]);
        expect(service.state(unkeyed, shown(), START)).toBe('scheduled');
        scheduled.set([
            entry({ epgChannelId: undefined, channelName: 'Synthetic Two' }),
        ]);
        expect(service.state(unkeyed, shown(), START)).toBe('schedule');
    });

    it('schedules the shown times, the description and the recordings folder, then says so', async () => {
        recordingFolder.set('D:/Recordings');
        scheduleRecording.mockResolvedValue({ ok: true, scheduled: entry() });
        await service.schedule(target, shown());
        expect(scheduleRecording).toHaveBeenCalledWith({
            ...target,
            program: {
                title: 'Evening News',
                description: 'The evening news.',
                start: '2026-11-20T20:00:00.000Z',
                stop: '2026-11-20T21:00:00.000Z',
            },
            directory: 'D:/Recordings',
        });
        expect(open).toHaveBeenCalledWith(
            `t:EPG.GUIDE.RECORDING_SCHEDULED ${TITLED}`,
            undefined,
            { duration: 4000 }
        );
    });

    it('sends no folder when none is set, and no description when there is none', async () => {
        scheduleRecording.mockResolvedValue({ ok: true, scheduled: entry() });
        await service.schedule(target, shown(null));
        const request = scheduleRecording.mock.calls[0][0] as {
            directory?: string;
            program: { description?: string };
        };
        expect(request.directory).toBeUndefined();
        expect(request.program.description).toBeUndefined();
    });

    it.each([
        ['ended', 'EPG.GUIDE.SCHEDULE_FAILED.ENDED'],
        ['invalid-url', 'EPG.GUIDE.SCHEDULE_FAILED.INVALID_URL'],
        ['unavailable', 'EPG.GUIDE.SCHEDULE_FAILED.UNAVAILABLE'],
        ['error', 'EPG.GUIDE.SCHEDULE_FAILED.ERROR'],
    ] as const)('says why it could not schedule (%s)', async (reason, key) => {
        scheduleRecording.mockResolvedValue({ ok: false, reason });
        await service.schedule(target, shown());
        expect(open).toHaveBeenCalledWith(`t:${key} ${TITLED}`, undefined, {
            duration: 4000,
        });
    });

    it('cancels the matching entry and says so; nothing when it is gone or refused', async () => {
        scheduled.set([entry({ id: 'other', playlistId: 'p2' }), entry()]);
        cancelScheduled.mockResolvedValue(true);
        await service.cancel(target, shown());
        expect(cancelScheduled).toHaveBeenCalledWith('sched-1');
        expect(open).toHaveBeenCalledWith(
            `t:EPG.GUIDE.RECORDING_CANCELLED ${TITLED}`,
            undefined,
            { duration: 4000 }
        );

        open.mockReset();
        cancelScheduled.mockResolvedValue(false);
        await service.cancel(target, shown());
        expect(open).not.toHaveBeenCalled();

        cancelScheduled.mockReset();
        scheduled.set([]);
        await service.cancel(target, shown());
        expect(cancelScheduled).not.toHaveBeenCalled();
    });
});
