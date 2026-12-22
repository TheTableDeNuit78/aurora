import {
    EnvironmentInjector,
    Injector,
    createEnvironmentInjector,
    runInInjectionContext,
} from '@angular/core';
import type {
    ScheduledRecording,
    ScheduleRecordingRequest,
} from '@iptvnator/shared/interfaces';
import { RecordingsService } from './recordings.service';
import { RuntimeCapabilitiesService } from './runtime-capabilities.service';

/**
 * Guide programmes recorded at their time: the renderer's side of the
 * scheduler (`recording-schedule.events.ts` in the main process).
 */
type ElectronStub = {
    recordingsGetList?: jest.Mock;
    onRecordingsUpdate?: jest.Mock;
    recordingsSchedule?: jest.Mock;
    recordingsGetScheduled?: jest.Mock;
    recordingsCancelScheduled?: jest.Mock;
};

describe('RecordingsService — guide-scheduled recordings', () => {
    const testWindow = window as unknown as { electron?: ElectronStub };
    const originalElectron = testWindow.electron;

    afterEach(() => {
        testWindow.electron = originalElectron;
        jest.restoreAllMocks();
    });

    const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

    function scheduled(
        id: string,
        overrides: Partial<ScheduledRecording> = {}
    ): ScheduledRecording {
        return {
            id,
            state: 'scheduled',
            channelName: 'Arte',
            programTitle: `Programme ${id}`,
            programStart: '2026-11-20T20:00:00.000Z',
            programStop: '2026-11-20T21:00:00.000Z',
            captureStart: '2026-11-20T19:59:00.000Z',
            captureStop: '2026-11-20T21:02:00.000Z',
            ...overrides,
        };
    }

    const request: ScheduleRecordingRequest = {
        url: 'http://provider.test/live/u/p/1.ts',
        channelName: 'Arte',
        program: {
            title: 'Programme a',
            start: '2026-11-20T20:00:00.000Z',
            stop: '2026-11-20T21:00:00.000Z',
        },
    };

    function deferred<T>() {
        let resolve!: (value: T) => void;
        const promise = new Promise<T>((done) => (resolve = done));
        return { promise, resolve };
    }

    function createService(
        electron: ElectronStub,
        capabilities = {
            supportsRecordings: true,
            supportsScheduledRecordings: true,
        }
    ) {
        testWindow.electron = {
            recordingsGetList: jest.fn(async () => []),
            ...electron,
        };
        const injector = createEnvironmentInjector(
            [
                RecordingsService,
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: capabilities,
                },
            ],
            Injector.NULL as unknown as EnvironmentInjector
        );
        const service = runInInjectionContext(
            injector,
            () => new RecordingsService()
        );
        return { injector, service };
    }

    it('loads the list on init and again on every recordings ping', async () => {
        let ping: (() => void) | undefined;
        const electron: ElectronStub = {
            onRecordingsUpdate: jest.fn((callback: () => void) => {
                ping = callback;
                return jest.fn();
            }),
            recordingsGetScheduled: jest
                .fn()
                .mockResolvedValueOnce([scheduled('a')])
                .mockResolvedValueOnce([scheduled('a', { state: 'missed' })]),
        };
        const { injector, service } = createService(electron);
        try {
            await flush();
            expect(service.canSchedule()).toBe(true);
            expect(service.scheduled()).toEqual([scheduled('a')]);

            ping?.();
            await flush();
            expect(electron.recordingsGetScheduled).toHaveBeenCalledTimes(2);
            expect(service.scheduled()[0].state).toBe('missed');
        } finally {
            injector.destroy();
        }
    });

    it('keeps the newest answer when two list requests cross', async () => {
        const older = deferred<ScheduledRecording[]>();
        const newer = deferred<ScheduledRecording[]>();
        const electron: ElectronStub = {
            recordingsGetScheduled: jest
                .fn()
                .mockResolvedValueOnce([])
                .mockReturnValueOnce(older.promise)
                .mockReturnValueOnce(newer.promise),
        };
        const { injector, service } = createService(electron);
        try {
            await flush();
            const first = service.loadScheduled();
            const second = service.loadScheduled();
            newer.resolve([scheduled('b')]);
            await second;
            older.resolve([scheduled('a')]);
            await first;

            expect(service.scheduled()).toEqual([scheduled('b')]);
        } finally {
            injector.destroy();
        }
    });

    it('schedules through the bridge, refreshes on success, and says why it did not', async () => {
        const electron: ElectronStub = {
            recordingsGetScheduled: jest.fn(async () => []),
            recordingsSchedule: jest
                .fn()
                .mockResolvedValueOnce({ ok: true, scheduled: scheduled('a') })
                .mockResolvedValueOnce({ ok: false, reason: 'ended' })
                .mockRejectedValueOnce(new Error('ipc closed')),
        };
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        const { injector, service } = createService(electron);
        try {
            await flush();
            electron.recordingsGetScheduled?.mockClear();

            await expect(service.scheduleRecording(request)).resolves.toEqual({
                ok: true,
                scheduled: scheduled('a'),
            });
            expect(electron.recordingsSchedule).toHaveBeenCalledWith(request);
            expect(electron.recordingsGetScheduled).toHaveBeenCalledTimes(1);

            await expect(service.scheduleRecording(request)).resolves.toEqual({
                ok: false,
                reason: 'ended',
            });
            await expect(service.scheduleRecording(request)).resolves.toEqual({
                ok: false,
                reason: 'error',
            });
            // Only the success refreshed the list.
            expect(electron.recordingsGetScheduled).toHaveBeenCalledTimes(1);
        } finally {
            injector.destroy();
        }
    });

    it('cancels through the bridge and refreshes only when one was forgotten', async () => {
        const electron: ElectronStub = {
            recordingsGetScheduled: jest.fn(async () => []),
            recordingsCancelScheduled: jest
                .fn()
                .mockResolvedValueOnce(true)
                .mockResolvedValueOnce(false),
        };
        const { injector, service } = createService(electron);
        try {
            await flush();
            electron.recordingsGetScheduled?.mockClear();

            await expect(service.cancelScheduled('a')).resolves.toBe(true);
            expect(electron.recordingsCancelScheduled).toHaveBeenCalledWith(
                'a'
            );
            expect(electron.recordingsGetScheduled).toHaveBeenCalledTimes(1);

            await expect(service.cancelScheduled('gone')).resolves.toBe(false);
            expect(electron.recordingsGetScheduled).toHaveBeenCalledTimes(1);
        } finally {
            injector.destroy();
        }
    });

    it('never calls the scheduler on a build without it, and keeps the recordings', async () => {
        const electron: ElectronStub = {
            recordingsSchedule: jest.fn(),
            recordingsGetScheduled: jest.fn(),
            recordingsCancelScheduled: jest.fn(),
        };
        const { injector, service } = createService(electron, {
            supportsRecordings: true,
            supportsScheduledRecordings: false,
        });
        try {
            await flush();
            expect(service.isAvailable()).toBe(true);
            expect(service.canSchedule()).toBe(false);
            expect(testWindow.electron?.recordingsGetList).toHaveBeenCalled();

            await expect(service.scheduleRecording(request)).resolves.toEqual({
                ok: false,
                reason: 'unavailable',
            });
            await expect(service.cancelScheduled('a')).resolves.toBe(false);
            expect(electron.recordingsGetScheduled).not.toHaveBeenCalled();
            expect(electron.recordingsSchedule).not.toHaveBeenCalled();
            expect(electron.recordingsCancelScheduled).not.toHaveBeenCalled();
        } finally {
            injector.destroy();
        }
    });
});
