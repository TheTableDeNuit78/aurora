import { TestBed } from '@angular/core/testing';
import {
    sourceHealthFingerprint,
    SourceHealthHistoryService,
    SourceHealthService,
} from '@iptvnator/portal/shared/data-access';
import {
    XtreamApiService,
    XtreamServerMirrorsService,
} from '@iptvnator/portal/xtream/data-access';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import {
    ACCOUNT_FACTS_TTL_MS,
    AccountFactsService,
} from './account-facts.service';
import { CHECKING_FACTS } from './account-poster';

// T19 « Comptes »: each account read once, timed, never invented.
const NOW = Date.UTC(2026, 10, 20, 10);
const FEB_1 = Date.UTC(2027, 1, 1, 12) / 1000;

function xtream(id: string, overrides: Partial<PlaylistMeta> = {}) {
    return {
        _id: id,
        title: id,
        count: 0,
        importDate: '2026-11-01T00:00:00.000Z',
        autoRefresh: false,
        serverUrl: 'http://provider.example.test',
        username: 'hugo',
        password: 'secret',
        ...overrides,
    } as PlaylistMeta;
}

const STALKER = {
    _id: 'stalker',
    title: 'Chalet',
    count: 0,
    importDate: '2026-11-01T00:00:00.000Z',
    autoRefresh: false,
    portalUrl: 'http://portal.example.test/c/',
    macAddress: '00:1A:79:00:00:01',
} as PlaylistMeta;

const M3U = {
    _id: 'm3u',
    title: 'Liste',
    count: 3,
    importDate: '2026-11-01T00:00:00.000Z',
    autoRefresh: false,
    url: 'http://lists.example.test/a.m3u',
} as PlaylistMeta;

function answer(userInfo: Record<string, unknown>) {
    return { user_info: userInfo, server_info: {} };
}

describe('AccountFactsService (T19 Comptes)', () => {
    let getAccountInfo: jest.Mock;
    let check: jest.Mock;
    let service: AccountFactsService;

    beforeEach(() => {
        localStorage.clear();
        getAccountInfo = jest.fn();
        check = jest.fn();
        TestBed.configureTestingModule({
            providers: [
                { provide: XtreamApiService, useValue: { getAccountInfo } },
                { provide: SourceHealthService, useValue: { check } },
            ],
        });
        service = TestBed.inject(AccountFactsService);
    });

    it('reads an Xtream account once: its date, its state, its connections and the time it took', async () => {
        getAccountInfo.mockResolvedValue(
            answer({
                status: 'Active',
                exp_date: String(FEB_1),
                active_cons: '1',
                max_connections: '1',
            })
        );
        const account = xtream('salon', { userAgent: '  VLC  ' });
        expect(service.factsOf(account)).toBe(CHECKING_FACTS);
        expect(service.readAt(account)).toBeNull();
        await service.read([account, M3U], { nowMs: NOW });
        expect(getAccountInfo).toHaveBeenCalledTimes(1);
        // 4-19: when it was read, for this address and these credentials.
        expect(service.readAt(account)).toBe(NOW);
        expect(service.readAt({ ...account, password: 'new' })).toBeNull();
        // A read the screen makes on its own is silent: a server that does
        // not answer is said on the card, never in a toast — that toast
        // chased « Success! The playlist was successfully updated. » away
        // after a save (sources.e2e.ts:59, 21 Nov 2026).
        expect(getAccountInfo).toHaveBeenCalledWith(
            {
                serverUrl: 'http://provider.example.test',
                username: 'hugo',
                password: 'secret',
                userAgent: 'VLC',
            },
            { suppressErrorLog: true }
        );
        const facts = service.factsOf(account);
        expect(facts).toEqual({
            reach: 'ok',
            expiresAtSeconds: FEB_1,
            reportedExpired: false,
            disabled: false,
            connections: { active: 1, max: 1 },
            latencyMs: expect.any(Number),
        });
        expect(facts.latencyMs).toBeGreaterThanOrEqual(0);
    });

    it('says when a backup address answered for the account (C96-2 B)', async () => {
        const mirrors = TestBed.inject(XtreamServerMirrorsService);
        const mirrored = xtream('miroir');
        getAccountInfo.mockImplementation(async (credentials) => {
            // The main process served this account from its backup.
            mirrors.noteServedBy(credentials, 'http://backup.example.test');
            return answer({ status: 'Active' });
        });

        await service.read([mirrored], { nowMs: NOW });

        expect(service.factsOf(mirrored)).toMatchObject({
            reach: 'ok',
            servedByBackup: true,
        });

        // The principal answers again: the poster says so.
        getAccountInfo.mockImplementation(async (credentials) => {
            mirrors.noteServedBy(credentials, 'http://provider.example.test');
            return answer({ status: 'Active' });
        });
        await service.read([mirrored], { nowMs: NOW, fresh: true });

        expect(service.factsOf(mirrored)).not.toHaveProperty('servedByBackup');
    });

    it('says expired, disabled or refused as the provider says it', async () => {
        getAccountInfo
            .mockResolvedValueOnce(answer({ status: 'Expired' }))
            .mockResolvedValueOnce(answer({ status: 'Banned' }))
            .mockRejectedValueOnce(new Error('HTTP Error 401'));
        const [a, b, c] = [xtream('a'), xtream('b'), xtream('c')];
        await service.read([a], { nowMs: NOW });
        await service.read([b], { nowMs: NOW });
        await service.read([c], { nowMs: NOW });
        expect(service.factsOf(a)).toMatchObject({
            reach: 'ok',
            reportedExpired: true,
        });
        expect(service.factsOf(b)).toMatchObject({
            reach: 'ok',
            disabled: true,
        });
        expect(service.factsOf(c)).toMatchObject({
            reach: 'ok',
            disabled: true,
            latencyMs: null,
        });
    });

    it('says « Disabled » with a past date disabled, as the portal gate says « Account inactive », and « Active » with it neither', async () => {
        const read = async (status: string) => {
            getAccountInfo.mockResolvedValue(
                answer({ status, auth: 1, exp_date: '1577836800' })
            );
            const account = xtream(status);
            await service.read([account], { nowMs: NOW });
            return service.factsOf(account);
        };
        expect(await read('Disabled')).toMatchObject({
            reach: 'ok',
            reportedExpired: false,
            disabled: true,
            expiresAtSeconds: 1577836800,
        });
        // The provider accepts it: its date is told, it is not « expired ».
        expect(await read('Active')).toMatchObject({
            reach: 'ok',
            reportedExpired: false,
            disabled: false,
            expiresAtSeconds: 1577836800,
        });
    });

    it('keeps an answer with an unknown status reachable, and a failed request unreachable', async () => {
        getAccountInfo
            .mockResolvedValueOnce(answer({ status: '', exp_date: null }))
            .mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
        const [a, b] = [xtream('a'), xtream('b')];
        await service.read([a, b], { nowMs: NOW });
        expect(service.factsOf(a)).toMatchObject({
            reach: 'ok',
            expiresAtSeconds: null,
            reportedExpired: false,
            disabled: false,
        });
        expect(service.factsOf(b)).toEqual({
            ...CHECKING_FACTS,
            reach: 'unreachable',
        });
    });

    it('reads an account again only after 30 s, its last answer kept meanwhile, at once when asked fresh, never twice at the same time', async () => {
        let release: (value: unknown) => void = () => undefined;
        getAccountInfo.mockReturnValueOnce(
            new Promise((resolve) => (release = resolve))
        );
        const account = xtream('salon');
        const first = service.read([account], { nowMs: NOW });
        const second = service.read([account], { nowMs: NOW });
        release(answer({ status: 'Active' }));
        await Promise.all([first, second]);
        expect(getAccountInfo).toHaveBeenCalledTimes(1);

        getAccountInfo.mockResolvedValue(answer({ status: 'Active' }));
        await service.read([account], {
            nowMs: NOW + ACCOUNT_FACTS_TTL_MS - 1,
        });
        expect(getAccountInfo).toHaveBeenCalledTimes(1);
        const again = service.read([account], {
            nowMs: NOW + ACCOUNT_FACTS_TTL_MS,
        });
        expect(service.factsOf(account).reach).toBe('ok');
        await again;
        expect(getAccountInfo).toHaveBeenCalledTimes(2);
        await service.read([account], { fresh: true });
        expect(getAccountInfo).toHaveBeenCalledTimes(3);
    });

    it('re-reads an account whose address or credentials were edited', async () => {
        getAccountInfo.mockResolvedValue(answer({ status: 'Active' }));
        await service.read([xtream('salon')], { nowMs: NOW });
        const edited = xtream('salon', { password: 'new' });
        expect(service.factsOf(edited)).toBe(CHECKING_FACTS);
        await service.read([edited], { nowMs: NOW });
        expect(getAccountInfo).toHaveBeenCalledTimes(2);
    });

    // 5-COMPTES-DATE-DE-FIN-TOUT-DE-SUITE-F7: after a restart, « … » stood for
    // the date until the provider answered.
    it('gives the day read last time until the provider answers, never another connection’s', async () => {
        const account = xtream('salon');
        TestBed.inject(SourceHealthHistoryService).record(
            ['salon'],
            {
                state: 'active',
                reason: 'available',
                confirmedInactive: false,
                expiresAtSeconds: FEB_1,
                checkedAt: NOW,
            },
            sourceHealthFingerprint(account)
        );
        const waiting = { ...CHECKING_FACTS, expiresAtSeconds: FEB_1 };
        expect(service.factsOf(account)).toEqual(waiting);
        expect(service.factsOf({ ...account, password: 'new' })).toBe(
            CHECKING_FACTS
        );
        expect(service.readAt(account)).toBeNull();

        // The provider has the last word, even without a date.
        getAccountInfo.mockResolvedValue(
            answer({ status: 'Active', exp_date: null })
        );
        const read = service.read([account], { nowMs: NOW });
        expect(service.factsOf(account)).toEqual(waiting);
        await read;
        expect(service.factsOf(account)).toMatchObject({
            reach: 'ok',
            expiresAtSeconds: null,
        });
    });

    it('reads a Stalker account through the health check, without connections or time', async () => {
        check.mockResolvedValue({
            state: 'active',
            reason: 'available',
            confirmedInactive: false,
            expiresAtSeconds: FEB_1,
            checkedAt: NOW,
        });
        await service.read([STALKER], { nowMs: NOW });
        expect(check).toHaveBeenCalledWith(STALKER);
        expect(getAccountInfo).not.toHaveBeenCalled();
        expect(service.factsOf(STALKER)).toEqual({
            reach: 'ok',
            expiresAtSeconds: FEB_1,
            reportedExpired: false,
            disabled: false,
            connections: null,
            latencyMs: null,
        });
    });
});
