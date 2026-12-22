import { TestBed } from '@angular/core/testing';
import { XtreamApiService } from '@iptvnator/portal/xtream/data-access';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { AccountFactsService } from './account-facts.service';
import {
    BACKUP_ANSWER_TIMEOUT_MS,
    ServerHealthService,
} from './server-health.service';

// 4-19 « Re-tester tout »: every account again, and each of its backups by
// itself — never until asked.
const B1 = 'http://b1.example.test';
const B2 = 'http://b2.example.test';

const SALON = {
    _id: 'salon',
    title: 'Salon',
    serverUrl: 'http://main.example.test',
    username: 'hugo',
    password: 'secret',
    userAgent: ' VLC ',
    backupServerUrls: [B1, B2],
} as unknown as PlaylistMeta;

const BUREAU = {
    _id: 'bureau',
    title: 'Bureau',
    serverUrl: 'http://alone.example.test',
    username: 'u',
    password: 'p',
} as unknown as PlaylistMeta;

const PORTAL = {
    _id: 'portal',
    title: 'Portail',
    portalUrl: 'http://portal.example.test/c/',
    macAddress: '00:1A:79:00:00:01',
} as unknown as PlaylistMeta;

describe('ServerHealthService (4-19)', () => {
    let getAccountInfo: jest.Mock;
    let read: jest.Mock;
    let service: ServerHealthService;

    beforeEach(() => {
        getAccountInfo = jest.fn().mockResolvedValue({ user_info: {} });
        read = jest.fn().mockResolvedValue(undefined);
        TestBed.configureTestingModule({
            providers: [
                { provide: XtreamApiService, useValue: { getAccountInfo } },
                { provide: AccountFactsService, useValue: { read } },
            ],
        });
        service = TestBed.inject(ServerHealthService);
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('asks nothing by itself', () => {
        expect(service.answersOf(SALON)).toBeNull();
        expect(service.testing()).toBe(false);
        expect(getAccountInfo).not.toHaveBeenCalled();
        expect(read).not.toHaveBeenCalled();
    });

    it('reads every account afresh, and asks each backup once, with the account’s own player name', async () => {
        const accounts = [SALON, BUREAU, PORTAL];

        await service.test(accounts);

        expect(read).toHaveBeenCalledTimes(1);
        expect(read).toHaveBeenCalledWith(accounts, { fresh: true });
        // The principal is the account's own read: not asked twice.
        expect(getAccountInfo.mock.calls.map(([asked]) => asked)).toEqual([
            {
                serverUrl: B1,
                username: 'hugo',
                password: 'secret',
                userAgent: 'VLC',
            },
            {
                serverUrl: B2,
                username: 'hugo',
                password: 'secret',
                userAgent: 'VLC',
            },
        ]);
        expect(service.answersOf(SALON)).toEqual([
            { url: B1, latencyMs: expect.any(Number) },
            { url: B2, latencyMs: expect.any(Number) },
        ]);
        expect(service.answersOf(BUREAU)).toBeNull();
        expect(service.answersOf(PORTAL)).toBeNull();
    });

    it('times each backup by itself: an error is silent, the other keeps its time', async () => {
        let clock = 0;
        jest.spyOn(performance, 'now').mockImplementation(() => clock);
        getAccountInfo.mockImplementation(async ({ serverUrl }) => {
            if (serverUrl === B1) throw new Error('refused');
            await Promise.resolve();
            clock = 240.4;
            return { user_info: {} };
        });

        await service.test([SALON]);

        expect(service.answersOf(SALON)).toEqual([
            { url: B1, latencyMs: null },
            { url: B2, latencyMs: 240 },
        ]);
    });

    it('calls a backup silent after its wait, the other asked meanwhile, and cuts the request', async () => {
        jest.useFakeTimers();
        let signal: AbortSignal | undefined;
        getAccountInfo.mockImplementation(({ serverUrl }, options) => {
            if (serverUrl === B2) return Promise.resolve({ user_info: {} });
            signal = options.signal;
            return new Promise(() => undefined);
        });

        const done = service.test([SALON]);
        expect(service.testing()).toBe(true);
        await jest.advanceTimersByTimeAsync(BACKUP_ANSWER_TIMEOUT_MS - 1);
        expect(signal?.aborted).toBe(false);
        expect(getAccountInfo).toHaveBeenCalledTimes(2);
        expect(service.testing()).toBe(true);
        await jest.advanceTimersByTimeAsync(1);
        await done;

        expect(signal?.aborted).toBe(true);
        expect(service.testing()).toBe(false);
        expect(service.answersOf(SALON)?.[0]).toEqual({
            url: B1,
            latencyMs: null,
        });
    });

    it('runs one test at a time, and comes back after a failed read', async () => {
        read.mockRejectedValueOnce(new Error('ipc closed'));
        const first = service.test([BUREAU]);
        await service.test([BUREAU]);
        expect(read).toHaveBeenCalledTimes(1);
        await expect(first).rejects.toThrow('ipc closed');

        expect(service.testing()).toBe(false);
        await service.test([BUREAU]);
        expect(read).toHaveBeenCalledTimes(2);
    });

    it('forgets the answers of an account whose address or backups changed', async () => {
        await service.test([SALON]);

        expect(
            service.answersOf({ ...SALON, backupServerUrls: [B1] })
        ).toBeNull();
        expect(service.answersOf({ ...SALON, password: 'new' })).toBeNull();
        expect(service.answersOf({ ...SALON, title: 'Renommé' })).toHaveLength(
            2
        );
    });
});
