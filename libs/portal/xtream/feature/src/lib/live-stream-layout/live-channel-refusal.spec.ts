import { Injector, runInInjectionContext } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    RELEASED_STREAM_GRACE_MS,
    XtreamApiService,
} from '@iptvnator/portal/xtream/data-access';
import { DownloadsService } from '@iptvnator/services';
import { PlayingStreamsService } from '@iptvnator/ui/playback';
import {
    LIVE_PLACE_POLL_MS,
    REFUSAL_CHECK_TIMEOUT_MS,
    askAgainOncePlaceFreed,
    injectLivePlaceWait,
    injectLiveRefusalCheck,
    refusalIsTheChannels,
    refusalVerdict,
} from './live-channel-refusal';

// S2-1 (Hugo, 28 Nov 2026 at 20:30): a channel his provider refuses with a
// 407 gets Direct's ⚠ — but only when nobody else is on the account, since a
// full account is never a dead channel.
describe('A 407 is the channel’s own refusal only when nobody else holds the account (S2-1)', () => {
    const account = {
        id: 'p1',
        serverUrl: 'http://panel.test',
        username: 'u',
        password: 'p',
        userAgent: ' VLC ',
    };
    const refused = 'http://panel.test/live/u/p/721822.m3u8';

    it('reads the provider’s count against what this app holds', () => {
        const info = (active: string, max = '1') => ({
            active_cons: active,
            max_connections: max,
        });
        expect(refusalIsTheChannels(info('0'), 0)).toBe(true);
        // The channel watched just before still counts at the provider.
        expect(refusalIsTheChannels(info('1'), 1)).toBe(true);
        // Someone else is on the account: no verdict.
        expect(refusalIsTheChannels(info('1'), 0)).toBe(false);
        expect(refusalIsTheChannels(info('2', '2'), 1)).toBe(false);
        // Nothing readable: no verdict either.
        expect(refusalIsTheChannels(null, 0)).toBe(false);
        expect(refusalIsTheChannels(undefined, 0)).toBe(false);
        expect(refusalIsTheChannels(info(''), 0)).toBe(false);
    });

    // C179 (Hugo, 29 Nov 2026 at 02:27: « s'il y a déjà une personne dessus,
    // mettre du coup le message. Pour dire qu'il y a quelqu'un sur le
    // compte »): the same count, read three ways.
    it('tells the channel’s own refusal from somebody else on the account, or no verdict (C179)', () => {
        const info = (active: string, max = '1') => ({
            active_cons: active,
            max_connections: max,
        });
        expect(refusalVerdict(info('0'), 0)).toBe('channel');
        expect(refusalVerdict(info('1'), 1)).toBe('channel');
        expect(refusalVerdict(info('1'), 0)).toBe('others');
        expect(refusalVerdict(info('2', '2'), 1)).toBe('others');
        expect(refusalVerdict(null, 0)).toBeNull();
        expect(refusalVerdict(undefined, 0)).toBeNull();
        expect(refusalVerdict(info(''), 0)).toBeNull();
    });

    function setup(
        userInfo: unknown,
        playing: string[] = [],
        stopped: string[] = [],
        downloads: unknown[] = [],
        onVerdict?: (refusedUrl: string, verdict: unknown) => void,
        answered: string[] = [],
        refusedOpen: string[] = []
    ) {
        const getAccountInfo = jest.fn<
            Promise<unknown>,
            [unknown, { signal?: AbortSignal }?]
        >(async () => ({ user_info: userInfo }));
        TestBed.configureTestingModule({
            providers: [
                { provide: XtreamApiService, useValue: { getAccountInfo } },
                {
                    provide: PlayingStreamsService,
                    useValue: {
                        playingUrls: () => playing,
                        stoppedWithin: jest.fn(() => stopped),
                        answeredWithin: jest.fn(() => answered),
                        refusedUrls: () => refusedOpen,
                    },
                },
                {
                    provide: DownloadsService,
                    useValue: { downloads: () => downloads },
                },
            ],
        });
        const check = runInInjectionContext(TestBed.inject(Injector), () =>
            injectLiveRefusalCheck(onVerdict)
        );
        return { check, getAccountInfo };
    }

    afterEach(() => TestBed.resetTestingModule());

    it('asks the account once, with its own User-Agent, and calls a lone 407 the channel’s', async () => {
        const { check, getAccountInfo } = setup({
            active_cons: '0',
            max_connections: '1',
        });

        await expect(check(account, refused)).resolves.toBe(true);
        expect(getAccountInfo).toHaveBeenCalledTimes(1);
        expect(getAccountInfo).toHaveBeenCalledWith(
            {
                serverUrl: 'http://panel.test',
                username: 'u',
                password: 'p',
                userAgent: 'VLC',
            },
            expect.objectContaining({ suppressErrorLog: true })
        );
    });

    it('takes out the channel watched a moment ago, never the refused address itself', async () => {
        const before = 'http://other.test/live/u/p/543149.ts';
        // The refused address is still in the player: it opened nothing.
        const counted = setup(
            { active_cons: '1', max_connections: '1' },
            [refused],
            [before]
        );
        await expect(counted.check(account, refused)).resolves.toBe(true);
        TestBed.resetTestingModule();

        const someoneElse = setup(
            { active_cons: '1', max_connections: '1' },
            [refused],
            [refused]
        );
        await expect(someoneElse.check(account, refused)).resolves.toBe(false);
        TestBed.resetTestingModule();

        // Another account's stream is not this account's place.
        const elsewhere = setup({ active_cons: '1', max_connections: '1' }, [
            'http://x.test/live/v/q/1.ts',
        ]);
        await expect(elsewhere.check(account, refused)).resolves.toBe(false);
    });

    // 3R-C179-M3U8-F4 (the 4th window, 10 Dec 2026): Hugo's « TF1 HEVC »
    // has six versions, tried one after the other while somebody else was on
    // his account — each refused with a 407 was taken for a place of his.
    it('never counts a player open on another refused address — a version tried before (C179)', async () => {
        const heard: unknown[] = [];
        const hear = (url: string, verdict: unknown) =>
            heard.push([url, verdict]);
        const version = 'http://panel.test/live/u/p/10001.m3u8';
        const refusedVersion = setup(
            { active_cons: '1', max_connections: '2' },
            [version],
            [],
            [],
            hear,
            [],
            [version]
        );
        await expect(refusedVersion.check(account, refused)).resolves.toBe(
            false
        );
        expect(heard).toEqual([[refused, 'others']]);
        TestBed.resetTestingModule();

        // The same player, answered: a place of ours.
        const playing = setup(
            { active_cons: '1', max_connections: '2' },
            [version],
            [],
            [],
            hear
        );
        await expect(playing.check(account, refused)).resolves.toBe(true);
        expect(heard).toEqual([
            [refused, 'others'],
            [refused, 'channel'],
        ]);
    });

    it('counts this account’s downloads as its own', async () => {
        const { check } = setup(
            { active_cons: '1', max_connections: '2' },
            [],
            [],
            [
                { playlistId: 'p1', status: 'downloading', title: 'Film' },
                { playlistId: 'p2', status: 'downloading', title: 'Autre' },
            ]
        );
        await expect(check(account, refused)).resolves.toBe(true);
    });

    it('gives no verdict without credentials, on an error, or past its 2 s', async () => {
        const { check, getAccountInfo } = setup({
            active_cons: '0',
            max_connections: '1',
        });
        await expect(check({ id: 'p1' }, refused)).resolves.toBe(false);
        expect(getAccountInfo).not.toHaveBeenCalled();

        getAccountInfo.mockRejectedValueOnce(new Error('offline'));
        await expect(check(account, refused)).resolves.toBe(false);

        jest.useFakeTimers();
        try {
            let signal: AbortSignal | undefined;
            getAccountInfo.mockImplementationOnce(
                (_c: unknown, options?: { signal?: AbortSignal }) =>
                    new Promise((_resolve, reject) => {
                        signal = options?.signal;
                        signal?.addEventListener('abort', () =>
                            reject(new Error('aborted'))
                        );
                    })
            );
            const late = check(account, refused);
            await Promise.resolve();
            jest.advanceTimersByTime(REFUSAL_CHECK_TIMEOUT_MS);
            await expect(late).resolves.toBe(false);
            expect(signal?.aborted).toBe(true);
        } finally {
            jest.useRealTimers();
        }
    });

    it('tells the one that asked each verdict it reads, with the refused address (C179)', async () => {
        const heard: unknown[] = [];
        const { check } = setup(
            { active_cons: '1', max_connections: '1' },
            [],
            [],
            [],
            (url, verdict) => heard.push([url, verdict])
        );
        await expect(check(account, refused)).resolves.toBe(false);
        expect(heard).toEqual([[refused, 'others']]);
    });

    // 3R-C361A-EXE-SANS-WARN (the 5th window, 5 Dec 2026): in the exe, a
    // dead channel's probe met a 407 while the provider still counted the
    // place our own player had just held on it — and the player said
    // « Quelqu'un est déjà sur ce compte », with no ⚠.
    it('calls a 407 met only by our own player’s place « ours »: neither the channel’s nor somebody else’s', async () => {
        const heard: unknown[] = [];
        const { check } = setup(
            { active_cons: '1', max_connections: '1' },
            [],
            [refused],
            [],
            (url, verdict) => heard.push([url, verdict]),
            [refused]
        );
        await expect(check(account, refused)).resolves.toBe(false);
        expect(heard).toEqual([[refused, 'ours']]);
    });

    it('keeps « somebody else » when the player itself was refused, or when another holds a place too (C179)', async () => {
        const heard: unknown[] = [];
        const hear = (url: string, verdict: unknown) =>
            heard.push([url, verdict]);
        // The player got no answer (a 407 opened nothing): not ours.
        const refusedToo = setup(
            { active_cons: '1', max_connections: '1' },
            [],
            [refused],
            [],
            hear
        );
        await expect(refusedToo.check(account, refused)).resolves.toBe(false);
        TestBed.resetTestingModule();
        // Ours and somebody else's: somebody is on the account.
        const twoPlaces = setup(
            { active_cons: '2', max_connections: '2' },
            [],
            [refused],
            [],
            hear,
            [refused]
        );
        await expect(twoPlaces.check(account, refused)).resolves.toBe(false);
        // Another address answered: it says nothing of the refused one.
        TestBed.resetTestingModule();
        const otherAnswered = setup(
            { active_cons: '1', max_connections: '1' },
            [],
            [],
            [],
            hear,
            ['http://panel.test/live/u/p/9.ts']
        );
        await expect(otherAnswered.check(account, refused)).resolves.toBe(
            false
        );
        expect(heard).toEqual([
            [refused, 'others'],
            [refused, 'others'],
            [refused, 'others'],
        ]);
    });
});

describe('Direct waits for its own place to go before asking again (3R-C361A-EXE-SANS-WARN)', () => {
    const account = {
        id: 'p1',
        serverUrl: 'http://panel.test',
        username: 'u',
        password: 'p',
    };

    function setup(infos: unknown[], playing: string[] = []) {
        const getAccountInfo = jest.fn(async () => ({
            user_info: infos.length > 1 ? infos.shift() : infos[0],
        }));
        TestBed.configureTestingModule({
            providers: [
                { provide: XtreamApiService, useValue: { getAccountInfo } },
                {
                    provide: PlayingStreamsService,
                    useValue: { playingUrls: () => playing },
                },
            ],
        });
        const placeFreed = runInInjectionContext(TestBed.inject(Injector), () =>
            injectLivePlaceWait()
        );
        return { placeFreed, getAccountInfo, playing };
    }

    beforeEach(() => jest.useFakeTimers());
    afterEach(() => {
        TestBed.resetTestingModule();
        jest.useRealTimers();
    });

    it('reads the account every 10 s, without a stream, until a place is free', async () => {
        const { placeFreed, getAccountInfo } = setup([
            { active_cons: '1', max_connections: '1' },
            { active_cons: '1', max_connections: '1' },
            { active_cons: '0', max_connections: '1' },
        ]);
        let freed: boolean | undefined;
        void placeFreed(account).then((value) => (freed = value));
        await jest.advanceTimersByTimeAsync(LIVE_PLACE_POLL_MS - 1);
        expect(getAccountInfo).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        expect(getAccountInfo).toHaveBeenCalledTimes(1);
        expect(freed).toBeUndefined();
        await jest.advanceTimersByTimeAsync(2 * LIVE_PLACE_POLL_MS);
        expect(getAccountInfo).toHaveBeenCalledTimes(3);
        expect(freed).toBe(true);
    });

    it('gives up once a player of ours reads on the account, past the provider’s grace, or on a count it cannot read', async () => {
        const full = { active_cons: '1', max_connections: '1' };
        const zap = setup([full]);
        let replayed: boolean | undefined;
        void zap.placeFreed(account).then((value) => (replayed = value));
        await jest.advanceTimersByTimeAsync(LIVE_PLACE_POLL_MS);
        zap.playing.push('http://panel.test/live/u/p/5.ts');
        await jest.advanceTimersByTimeAsync(LIVE_PLACE_POLL_MS);
        expect(replayed).toBe(false);
        expect(zap.getAccountInfo).toHaveBeenCalledTimes(1);
        TestBed.resetTestingModule();

        const stuck = setup([full]);
        let late: boolean | undefined;
        void stuck.placeFreed(account).then((value) => (late = value));
        await jest.advanceTimersByTimeAsync(RELEASED_STREAM_GRACE_MS - 1);
        expect(late).toBeUndefined();
        await jest.advanceTimersByTimeAsync(LIVE_PLACE_POLL_MS);
        expect(late).toBe(false);
        TestBed.resetTestingModule();

        const noPlan = setup([{ active_cons: '1', max_connections: '0' }]);
        let unknown: boolean | undefined;
        void noPlan.placeFreed(account).then((value) => (unknown = value));
        await jest.advanceTimersByTimeAsync(LIVE_PLACE_POLL_MS);
        expect(unknown).toBe(false);
        await expect(noPlan.placeFreed({ id: 'p1' })).resolves.toBe(false);
    });

    // 3R-C361A-ATTENTE-LECTEUR-ECHOUE (the exe, 5 Dec 2026 at 04:29): the
    // failed player stays open on the dead channel's address; taken for a
    // player that reads, it ended the wait at its first read — no ⚠ in 180 s.
    it('keeps waiting while the failed player still shows the stopped channel, and a newer wait for it takes over', async () => {
        const dead = 'http://panel.test/live/u/p/7.ts';
        const full = { active_cons: '1', max_connections: '1' };
        const { placeFreed, getAccountInfo } = setup(
            [full, full, { active_cons: '0', max_connections: '1' }],
            [dead]
        );
        let freed: boolean | undefined;
        void placeFreed(account, dead).then((value) => (freed = value));
        await jest.advanceTimersByTimeAsync(3 * LIVE_PLACE_POLL_MS);
        expect(getAccountInfo).toHaveBeenCalledTimes(3);
        expect(freed).toBe(true);
        TestBed.resetTestingModule();

        const again = setup([full], [dead]);
        let older: boolean | undefined;
        let newer: boolean | undefined;
        void again.placeFreed(account, dead).then((value) => (older = value));
        await jest.advanceTimersByTimeAsync(LIVE_PLACE_POLL_MS);
        void again.placeFreed(account, dead).then((value) => (newer = value));
        await jest.advanceTimersByTimeAsync(LIVE_PLACE_POLL_MS);
        expect(older).toBe(false);
        expect(newer).toBeUndefined();
        // Another channel of ours that reads on the account still ends it.
        again.playing.push('http://panel.test/live/u/p/9.ts');
        await jest.advanceTimersByTimeAsync(LIVE_PLACE_POLL_MS);
        expect(newer).toBe(false);
    });

    it('asks a stopped channel once more only when its 407 met our own place, and once that place is gone', async () => {
        const run = async (
            answers: (boolean | null)[],
            ownPlace: boolean,
            freed: boolean
        ) => {
            const ask = jest.fn(async () => answers.shift() ?? null);
            const metOwnPlace = jest.fn(() => ownPlace);
            const placeFreed = jest.fn(async () => freed);
            const muted = await askAgainOncePlaceFreed(
                ask,
                metOwnPlace,
                placeFreed
            );
            return {
                muted,
                asks: ask.mock.calls.length,
                waited: placeFreed.mock.calls.length,
            };
        };
        // The dead channel of the exe: ours, then freed, then its ⚠.
        await expect(run([null, true], true, true)).resolves.toEqual({
            muted: true,
            asks: 2,
            waited: 1,
        });
        // A clear first answer stands: no wait.
        await expect(run([true], true, true)).resolves.toEqual({
            muted: true,
            asks: 1,
            waited: 0,
        });
        await expect(run([false], true, true)).resolves.toEqual({
            muted: false,
            asks: 1,
            waited: 0,
        });
        // Somebody else's place, or no answer: nothing more (C179).
        await expect(run([null], false, true)).resolves.toEqual({
            muted: null,
            asks: 1,
            waited: 0,
        });
        // Our place never went (a player took it back, Direct closed).
        await expect(run([null, true], true, false)).resolves.toEqual({
            muted: null,
            asks: 1,
            waited: 1,
        });
        // The second ask stays the last, whatever it says.
        await expect(run([null, null, true], true, true)).resolves.toEqual({
            muted: null,
            asks: 2,
            waited: 1,
        });
    });

    it('gives up once Direct closes', async () => {
        const { placeFreed, getAccountInfo } = setup([
            { active_cons: '1', max_connections: '1' },
        ]);
        let freed: boolean | undefined;
        void placeFreed(account).then((value) => (freed = value));
        TestBed.resetTestingModule();
        await jest.advanceTimersByTimeAsync(LIVE_PLACE_POLL_MS);
        expect(freed).toBe(false);
        expect(getAccountInfo).not.toHaveBeenCalled();
    });
});
