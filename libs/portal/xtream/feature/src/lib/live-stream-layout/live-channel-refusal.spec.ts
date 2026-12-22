import { Injector, runInInjectionContext } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    RELEASED_STREAM_GRACE_MS,
    XtreamApiService,
} from '@iptvnator/portal/xtream/data-access';
import { DownloadsService } from '@iptvnator/services';
import { PlayingStreamsService } from '@iptvnator/ui/playback';
import {
    REFUSAL_CHECK_TIMEOUT_MS,
    injectLiveRefusalCheck,
    refusalVerdict,
} from './live-channel-refusal';

const refusalIsTheChannels = (...args: Parameters<typeof refusalVerdict>) =>
    refusalVerdict(...args) === 'channel';

// S2-1 (Hugo, 28 Nov 2026 at 20:30): a channel his provider refuses with a
// 407 failed on its own — but only when nobody else is on the account, since
// a full account is never a dead channel.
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
    // « Quelqu'un est déjà sur ce compte » there.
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
