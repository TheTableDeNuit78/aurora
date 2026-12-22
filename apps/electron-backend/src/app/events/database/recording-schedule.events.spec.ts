const mockHandlers = new Map<string, (...args: unknown[]) => unknown>();
jest.mock('electron', () => ({
    ipcMain: {
        handle: jest.fn(
            (channel: string, handler: (...args: unknown[]) => unknown) => {
                mockHandlers.set(channel, handler);
            }
        ),
    },
}));
const mockService = {
    schedule: jest.fn(),
    list: jest.fn(),
    cancel: jest.fn(),
};
jest.mock(
    '../../services/scheduled-recordings/scheduled-recordings.instance',
    () => ({ scheduledRecordings: mockService })
);

import {
    cancelScheduledRecording,
    RECORDINGS_CANCEL_SCHEDULED,
    RECORDINGS_SCHEDULE,
    RECORDINGS_SCHEDULED_LIST,
    registerRecordingScheduleEvents,
    scheduleRecording,
} from './recording-schedule.events';

const valid = {
    url: 'http://192.168.1.20:8080/live/u/p/7.ts',
    channelName: 'Ciné Rivage\r\n',
    sourceType: 'xtream',
    epgChannelId: 'cine.fr',
    program: {
        title: ' Trois Lunes ',
        start: '2026-11-20T21:05:00.000Z',
        stop: '2026-11-20T22:45:00+00:00',
    },
};

describe('recording schedule events', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockService.schedule.mockResolvedValue({ ok: true, scheduled: {} });
    });

    it('hands the service a clean request, a home-network panel included', async () => {
        await scheduleRecording(valid);
        expect(mockService.schedule).toHaveBeenCalledWith(
            expect.objectContaining({
                url: 'http://192.168.1.20:8080/live/u/p/7.ts',
                channelName: 'Ciné Rivage',
                sourceType: 'xtream',
                epgChannelId: 'cine.fr',
                program: expect.objectContaining({
                    title: 'Trois Lunes',
                    start: '2026-11-20T21:05:00.000Z',
                    stop: '2026-11-20T22:45:00.000Z',
                }),
            })
        );
        const request = mockService.schedule.mock.calls[0][0];
        expect(request.userAgent).toBeUndefined();
        expect(JSON.parse(JSON.stringify(request))).not.toHaveProperty(
            'directory'
        );
    });

    it('never lets ffmpeg open a file, a pipe or an address with credentials', async () => {
        for (const url of [
            'file:///C:/Windows/win.ini',
            'pipe:0',
            'http://user:pass@panel.example/live.ts',
            'not a url',
            42,
        ]) {
            expect(await scheduleRecording({ ...valid, url })).toEqual({
                ok: false,
                reason: 'invalid-url',
            });
        }
        expect(mockService.schedule).not.toHaveBeenCalled();
    });

    it('refuses a programme without a name or with unreadable times', async () => {
        for (const program of [
            { ...valid.program, title: '  ' },
            { ...valid.program, start: 'tomorrow-ish' },
            { ...valid.program, stop: 12 },
        ]) {
            expect(await scheduleRecording({ ...valid, program })).toEqual({
                ok: false,
                reason: 'ended',
            });
        }
        expect(await scheduleRecording(null)).toEqual({
            ok: false,
            reason: 'ended',
        });
    });

    it('drops an unknown source type', async () => {
        await scheduleRecording({ ...valid, sourceType: 'ftp' });
        expect(
            mockService.schedule.mock.calls[0][0].sourceType
        ).toBeUndefined();
    });

    it('cancels only by a string id', async () => {
        mockService.cancel.mockResolvedValue(true);
        expect(await cancelScheduledRecording(7)).toBe(false);
        expect(await cancelScheduledRecording('s1')).toBe(true);
        expect(mockService.cancel).toHaveBeenCalledTimes(1);
    });

    it('registers its three channels', async () => {
        registerRecordingScheduleEvents();
        expect([...mockHandlers.keys()]).toEqual([
            RECORDINGS_SCHEDULE,
            RECORDINGS_SCHEDULED_LIST,
            RECORDINGS_CANCEL_SCHEDULED,
        ]);
        mockService.list.mockResolvedValue([{ id: 's1' }]);
        expect(await mockHandlers.get(RECORDINGS_SCHEDULED_LIST)?.()).toEqual([
            { id: 's1' },
        ]);
    });
});
