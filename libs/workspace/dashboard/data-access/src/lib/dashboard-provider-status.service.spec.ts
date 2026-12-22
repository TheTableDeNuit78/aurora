import { TestBed } from '@angular/core/testing';
import { XtreamApiService } from '@iptvnator/portal/xtream/data-access';
import { DataService } from '@iptvnator/services';
import {
    CONNECTIVITY_GUARD_RESET,
    type PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import {
    DASHBOARD_PROVIDER_STATUS_TTL_MS,
    DashboardProviderStatusService,
} from './dashboard-provider-status.service';

const ACTIVE = { user_info: { auth: 1, status: 'Active', exp_date: null } };
const EXPIRED = { user_info: { auth: 1, status: 'Expired', exp_date: null } };
const SWITCHED_OFF = { user_info: { auth: 0, status: 'Disabled' } };

function xtream(id: string, extra: Partial<PlaylistMeta> = {}): PlaylistMeta {
    return {
        _id: id,
        title: `Compte ${id}`,
        serverUrl: `http://${id}.example`,
        username: 'user',
        password: 'pass',
        ...extra,
    } as PlaylistMeta;
}

const m3u = {
    _id: 'm3u',
    title: 'Liste',
    url: 'http://list.m3u',
} as PlaylistMeta;

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

describe('DashboardProviderStatusService (4-2)', () => {
    let getAccountInfo: jest.Mock;
    let sendIpcEvent: jest.Mock;
    let service: DashboardProviderStatusService;
    const problem = (id: string) => service.verdicts().get(id)?.problem;

    beforeEach(() => {
        getAccountInfo = jest.fn().mockResolvedValue(ACTIVE);
        sendIpcEvent = jest.fn().mockResolvedValue(undefined);
        TestBed.configureTestingModule({
            providers: [
                { provide: XtreamApiService, useValue: { getAccountInfo } },
                { provide: DataService, useValue: { sendIpcEvent } },
            ],
        });
        service = TestBed.inject(DashboardProviderStatusService);
    });

    it('asks each Xtream account its account info, as Films asks it, and nothing of a list', async () => {
        await service.check([
            xtream('a'),
            m3u,
            xtream('b', { userAgent: ' Agent ' }),
        ]);

        expect(getAccountInfo).toHaveBeenCalledTimes(2);
        expect(getAccountInfo).toHaveBeenCalledWith(
            {
                serverUrl: 'http://a.example',
                username: 'user',
                password: 'pass',
                userAgent: undefined,
            },
            { suppressErrorLog: true }
        );
        expect(getAccountInfo).toHaveBeenCalledWith(
            expect.objectContaining({ userAgent: 'Agent' }),
            { suppressErrorLog: true }
        );
        expect(problem('a')).toBeNull();
        expect(problem('b')).toBeNull();
        expect(service.verdicts().has('m3u')).toBe(false);
    });

    it('reads the answer as Films does: down, over, or switched off', async () => {
        getAccountInfo.mockImplementation(({ serverUrl }) =>
            serverUrl === 'http://down.example'
                ? Promise.reject(new Error('Bad Gateway (ECONNREFUSED)'))
                : Promise.resolve(
                      serverUrl === 'http://over.example'
                          ? EXPIRED
                          : SWITCHED_OFF
                  )
        );

        await service.check([xtream('down'), xtream('over'), xtream('off')]);

        expect(problem('down')).toBe('unavailable');
        expect(problem('over')).toBe('expired');
        expect(problem('off')).toBe('inactive');
    });

    it('reads the end date in the same answer, none when the provider gives none', async () => {
        getAccountInfo.mockImplementation(({ serverUrl }) =>
            serverUrl === 'http://down.example'
                ? Promise.reject(new Error('Bad Gateway (ECONNREFUSED)'))
                : Promise.resolve(
                      serverUrl === 'http://dated.example'
                          ? {
                                user_info: {
                                    auth: 1,
                                    status: 'Active',
                                    exp_date: '4102444800',
                                },
                            }
                          : ACTIVE
                  )
        );

        await service.check([xtream('dated'), xtream('free'), xtream('down')]);

        const end = (id: string) =>
            service.verdicts().get(id)?.expiresAtSeconds;
        expect(end('dated')).toBe(4_102_444_800);
        expect(end('free')).toBeNull();
        expect(end('down')).toBeNull();
        expect(getAccountInfo).toHaveBeenCalledTimes(3);
    });

    it('keeps every « Masquer » of the run, beyond the page', () => {
        expect(service.hiddenEnds().size).toBe(0);
        service.hideEnd('a|1|4');
        service.hideEnd('b|2|5');
        expect([...service.hiddenEnds()]).toEqual(['a|1|4', 'b|2|5']);
    });

    it('asks nothing again within 30 s, and again after them', async () => {
        const account = xtream('a');
        await service.check([account]);
        await service.check([account], {
            now: Date.now() + DASHBOARD_PROVIDER_STATUS_TTL_MS - 1_000,
        });
        expect(getAccountInfo).toHaveBeenCalledTimes(1);

        await service.check([account], {
            now: Date.now() + DASHBOARD_PROVIDER_STATUS_TTL_MS + 1_000,
        });
        expect(getAccountInfo).toHaveBeenCalledTimes(2);
    });

    it('asks an edited account again at once', async () => {
        await service.check([xtream('a')]);
        await service.check([xtream('a', { password: 'new' })]);

        expect(getAccountInfo).toHaveBeenCalledTimes(2);
        expect(getAccountInfo).toHaveBeenLastCalledWith(
            expect.objectContaining({ password: 'new' }),
            { suppressErrorLog: true }
        );
    });

    it('shares one request between two asks for one account', async () => {
        const pending = deferred<typeof ACTIVE>();
        getAccountInfo.mockReturnValue(pending.promise);

        const first = service.check([xtream('a')]);
        const second = service.check([xtream('a')]);
        pending.resolve(ACTIVE);
        await Promise.all([first, second]);

        expect(getAccountInfo).toHaveBeenCalledTimes(1);
        expect(problem('a')).toBeNull();
    });

    it('drops the verdict of an account no longer listed', async () => {
        await service.check([xtream('a'), xtream('b')]);
        await service.check([xtream('b')]);

        expect([...service.verdicts().keys()]).toEqual(['b']);
    });

    it('« Réessayer » forgets the failures of the failing hosts, asks them again, and says it is checking', async () => {
        getAccountInfo.mockImplementation(({ serverUrl }) =>
            serverUrl === 'http://down.example'
                ? Promise.reject(new Error('Bad Gateway (ECONNREFUSED)'))
                : Promise.resolve(ACTIVE)
        );
        const accounts = [xtream('down'), xtream('up')];
        await service.check(accounts);
        expect(problem('down')).toBe('unavailable');
        getAccountInfo.mockClear();

        const answer = deferred<typeof ACTIVE>();
        getAccountInfo.mockReturnValue(answer.promise);
        const retried = service.retry(accounts);
        await Promise.resolve();
        expect(service.checking()).toBe(true);
        // A second click while it asks does nothing more.
        await service.retry(accounts);

        answer.resolve(ACTIVE);
        await retried;

        expect(sendIpcEvent).toHaveBeenCalledTimes(1);
        expect(sendIpcEvent).toHaveBeenCalledWith(CONNECTIVITY_GUARD_RESET, {
            url: 'http://down.example',
        });
        // Asked for real, within the 30 s: only the failing account.
        expect(getAccountInfo).toHaveBeenCalledTimes(1);
        expect(getAccountInfo).toHaveBeenCalledWith(
            expect.objectContaining({ serverUrl: 'http://down.example' }),
            { suppressErrorLog: true }
        );
        expect(problem('down')).toBeNull();
        expect(service.checking()).toBe(false);
    });

    it('« Réessayer » with every account serving asks nothing', async () => {
        await service.check([xtream('a')]);
        getAccountInfo.mockClear();

        await service.retry([xtream('a')]);

        expect(sendIpcEvent).not.toHaveBeenCalled();
        expect(getAccountInfo).not.toHaveBeenCalled();
        expect(service.checking()).toBe(false);
    });

    it('still says the provider is down when it fails again', async () => {
        getAccountInfo.mockRejectedValue(new Error('timeout'));
        await service.check([xtream('a')]);

        await service.retry([xtream('a')]);

        expect(problem('a')).toBe('unavailable');
        expect(service.checking()).toBe(false);
    });
});
