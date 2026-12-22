import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    XtreamApiService,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { DownloadsService, StreamProbeService } from '@iptvnator/services';
import { PlayingAnywhereService } from '@iptvnator/ui/playback';
import {
    MUTED_RECHECK_EVERY_MS,
    MUTED_RECHECK_STORAGE_PREFIX,
    MUTED_RECHECK_TICK_MS,
    XtreamMutedRecheck,
    dueRechecks,
    readKeptRechecks,
    recheckAddressFor,
    recheckAddressOf,
    type RecheckAsk,
} from './xtream-muted-recheck';
import { MUTED_TITLES_STORAGE_PREFIX } from './xtream-muted-titles';

// C425 (Hugo, 9 Dec 2026 at 02:30: « verifie tout les X si le ou les films ou
// series sont revenus capte ? »): the muted films and series are asked again
// every 3 h, only while the window is hidden and nothing reads on the account.

const FILM = 'http://panel.test/movie/hugo/secret/7.mkv';
const KEPT_FILM = 'http://panel.test/movie/{u}/{p}/7.mkv';
const FILM_8 = 'http://panel.test/movie/hugo/secret/8.mkv';

describe('The address a muted title is asked again on keeps no account (C425)', () => {
    it('takes the name and the password out, and puts them back', () => {
        expect(recheckAddressOf(FILM, 'hugo', 'secret')).toBe(KEPT_FILM);
        expect(recheckAddressFor(KEPT_FILM, 'hugo', 'secret')).toBe(FILM);
    });

    it('keeps nothing without the account, or when the address is not its own', () => {
        expect(recheckAddressOf(FILM, undefined, 'secret')).toBeNull();
        expect(recheckAddressOf(FILM, 'hugo', undefined)).toBeNull();
        expect(recheckAddressOf(FILM, 'hugo', 'other')).toBeNull();
        expect(
            recheckAddressOf('http://panel.test/movie/7.mkv', 'hugo', 'secret')
        ).toBeNull();
    });

    it('keeps nothing without a name or a password, even where the address holds those words', () => {
        expect(
            recheckAddressOf(
                'http://panel.test/movie/undefined/secret/7.mkv',
                undefined,
                'secret'
            )
        ).toBeNull();
        expect(
            recheckAddressOf(
                'http://panel.test/movie/hugo/undefined/7.mkv',
                'hugo',
                undefined
            )
        ).toBeNull();
        expect(
            recheckAddressOf(
                'http://panel.test/movie//secret/7.mkv',
                '',
                'secret'
            )
        ).toBeNull();
    });

    it('finds the account at the very start of the address', () => {
        expect(recheckAddressOf('/hugo/secret/7.mkv', 'hugo', 'secret')).toBe(
            '/{u}/{p}/7.mkv'
        );
    });

    it('asks again after 3 h (the « X » of C425), kept under its own name', () => {
        expect(MUTED_RECHECK_EVERY_MS).toBe(3 * 60 * 60 * 1000);
        expect(MUTED_RECHECK_STORAGE_PREFIX).toBe('aurora-muted-recheck:');
    });
});

describe('The kept addresses read back (C425)', () => {
    afterEach(() => localStorage.clear());

    it('reads nothing from a missing, broken or foreign entry', () => {
        expect(readKeptRechecks('p1')).toEqual({});
        for (const raw of ['{broken', '5', '"text"', '[1]', 'null']) {
            localStorage.setItem(`${MUTED_RECHECK_STORAGE_PREFIX}p1`, raw);
            expect(readKeptRechecks('p1')).toEqual({});
        }
    });
});

describe('The titles due for a new ask (C425)', () => {
    const muted = (vod: number[], series: number[] = []) => ({
        vod: new Set(vod),
        series: new Set(series),
    });

    it('asks a title 3 h after its last ask, not before', () => {
        const kept = { 'vod:7': { url: KEPT_FILM, at: 1_000 } };
        expect(
            dueRechecks(kept, muted([7]), 1_000 + MUTED_RECHECK_EVERY_MS - 1)
                .due
        ).toEqual([]);
        expect(
            dueRechecks(kept, muted([7]), 1_000 + MUTED_RECHECK_EVERY_MS).due
        ).toEqual([{ kind: 'vod', titleId: 7, url: KEPT_FILM }]);
    });

    it('the oldest ask first, films and series alike', () => {
        const kept = {
            'vod:7': { url: KEPT_FILM, at: 500 },
            'series:40': { url: 'http://s/{u}/{p}/1.mkv', at: 100 },
            'vod:8': { url: 'http://s/{u}/{p}/8.mkv', at: 300 },
        };
        const { due } = dueRechecks(
            kept,
            muted([7, 8], [40]),
            MUTED_RECHECK_EVERY_MS + 1_000
        );
        expect(due.map((title) => `${title.kind}:${title.titleId}`)).toEqual([
            'series:40',
            'vod:8',
            'vod:7',
        ]);
    });

    it('forgets the titles no list holds any more, and the unreadable entries', () => {
        const kept = {
            'vod:7': { url: KEPT_FILM, at: 0 },
            // Answered since (« Lire » played it): out of the list.
            'vod:9': { url: 'http://s/{u}/{p}/9.mkv', at: 0 },
            'live:3': { url: 'http://s/{u}/{p}/3.ts', at: 0 },
            'vod:10': { url: 42, at: 0 },
            'vod:11': { url: 'http://s/{u}/{p}/11.mkv' },
            'vod:12': null,
        } as unknown as Parameters<typeof dueRechecks>[0];
        const result = dueRechecks(
            kept,
            muted([7, 10, 11, 12]),
            MUTED_RECHECK_EVERY_MS
        );
        expect(Object.keys(result.kept)).toEqual(['vod:7']);
        expect(result.due).toEqual([
            { kind: 'vod', titleId: 7, url: KEPT_FILM },
        ]);
    });
});

describe('The muted films and series are asked again while the window is hidden (C425)', () => {
    const account = {
        id: 'p1',
        serverUrl: 'http://panel.test',
        username: 'hugo',
        password: 'secret',
        userAgent: 'UA',
        referrer: 'http://ref.test',
        origin: 'http://origin.test',
    };
    let hidden = true;

    function setup(
        options: {
            readonly info?: unknown;
            readonly playing?: string[];
            readonly downloads?: unknown[];
            readonly available?: boolean;
        } = {}
    ) {
        const currentPlaylist = signal<typeof account | null>(account);
        const playing = options.playing ?? [];
        const downloads = signal(options.downloads ?? []);
        const getAccountInfo = jest.fn(async () => ({
            user_info: options.info ?? {
                active_cons: '0',
                max_connections: '1',
            },
        }));
        TestBed.configureTestingModule({
            providers: [
                { provide: XtreamStore, useValue: { currentPlaylist } },
                {
                    provide: StreamProbeService,
                    useValue: { isAvailable: options.available ?? true },
                },
                { provide: XtreamApiService, useValue: { getAccountInfo } },
                {
                    provide: PlayingAnywhereService,
                    useValue: { playingUrls: () => playing },
                },
                { provide: DownloadsService, useValue: { downloads } },
            ],
        });
        const recheck = TestBed.inject(XtreamMutedRecheck);
        const ask = jest.fn<ReturnType<RecheckAsk>, Parameters<RecheckAsk>>(
            async () => true
        );
        return {
            recheck,
            ask,
            playing,
            downloads,
            getAccountInfo,
            currentPlaylist,
        };
    }

    const keepMuted = (kind: 'vod' | 'series', ids: number[]) =>
        localStorage.setItem(
            `${MUTED_TITLES_STORAGE_PREFIX}p1-${kind}`,
            JSON.stringify(ids)
        );
    const due = MUTED_RECHECK_EVERY_MS + 10_000;

    beforeEach(() => {
        hidden = true;
        Object.defineProperty(document, 'hidden', {
            configurable: true,
            get: () => hidden,
        });
    });
    afterEach(() => {
        Reflect.deleteProperty(document, 'hidden');
        localStorage.clear();
        TestBed.resetTestingModule();
        jest.useRealTimers();
    });

    it('keeps a muted title’s address without the account, and forgets an answering one', () => {
        const { recheck } = setup();
        recheck.note('vod', 'p1', 7, FILM, true, 5_000);
        expect(readKeptRechecks('p1')).toEqual({
            'vod:7': { url: KEPT_FILM, at: 5_000 },
        });
        expect(
            localStorage.getItem(`${MUTED_RECHECK_STORAGE_PREFIX}p1`)
        ).not.toContain('secret');
        recheck.note('vod', 'p1', 7, FILM, false);
        expect(readKeptRechecks('p1')).toEqual({});
        expect(
            localStorage.getItem(`${MUTED_RECHECK_STORAGE_PREFIX}p1`)
        ).toBeNull();
    });

    it('keeps nothing for another account than the one shown, nor without one', () => {
        const { recheck, currentPlaylist } = setup();
        recheck.note('vod', 'p2', 7, FILM, true);
        expect(readKeptRechecks('p2')).toEqual({});
        currentPlaylist.set(null);
        recheck.note('vod', 'p1', 7, FILM, true);
        expect(readKeptRechecks('p1')).toEqual({});
    });

    it('writes nothing when a title never kept answers', () => {
        const { recheck } = setup();
        recheck.note('vod', 'p1', 8, FILM, true, 0);
        const set = jest.spyOn(Storage.prototype, 'setItem');
        const remove = jest.spyOn(Storage.prototype, 'removeItem');
        try {
            recheck.note('vod', 'p1', 7, FILM, false);
            expect(set).not.toHaveBeenCalled();
            expect(remove).not.toHaveBeenCalled();
        } finally {
            set.mockRestore();
            remove.mockRestore();
        }
        expect(Object.keys(readKeptRechecks('p1'))).toEqual(['vod:8']);
    });

    it('asks nothing before the muted lists hand their ask, nor for an account it cannot reach', async () => {
        const { recheck, ask, getAccountInfo, currentPlaylist } = setup();
        keepMuted('vod', [7]);
        recheck.note('vod', 'p1', 7, FILM, true, 0);
        await recheck.tick(due);
        expect(getAccountInfo).not.toHaveBeenCalled();

        recheck.attach(ask);
        for (const shown of [
            null,
            { ...account, serverUrl: '' },
            { ...account, username: '' },
            { ...account, password: '' },
        ]) {
            currentPlaylist.set(shown);
            await recheck.tick(due);
        }
        expect(getAccountInfo).not.toHaveBeenCalled();
        expect(ask).not.toHaveBeenCalled();
    });

    it('asks each due title once, with its full address and the account’s headers', async () => {
        const { recheck, ask, getAccountInfo } = setup();
        const before = Date.now();
        keepMuted('vod', [7]);
        keepMuted('series', [40]);
        recheck.note('vod', 'p1', 7, FILM, true, 0);
        recheck.note(
            'series',
            'p1',
            40,
            'http://panel.test/series/hugo/secret/501.mkv',
            true,
            1
        );
        recheck.attach(ask);
        await recheck.tick(due);
        // The provider's count, read with the account's own credentials.
        expect(getAccountInfo).toHaveBeenCalledTimes(1);
        expect(getAccountInfo).toHaveBeenCalledWith(
            {
                serverUrl: 'http://panel.test',
                username: 'hugo',
                password: 'secret',
                userAgent: 'UA',
            },
            expect.anything()
        );
        expect(ask).toHaveBeenCalledTimes(2);
        // The time of each ask is kept with its address.
        const kept = readKeptRechecks('p1')['vod:7'];
        expect(kept.url).toBe(KEPT_FILM);
        expect(kept.at).toBeGreaterThanOrEqual(before);
        expect(ask.mock.calls[0].slice(0, 5)).toEqual([
            'vod',
            'p1',
            7,
            FILM,
            {
                userAgent: 'UA',
                referer: 'http://ref.test',
                origin: 'http://origin.test',
            },
        ]);
        expect(ask.mock.calls[1].slice(0, 4)).toEqual([
            'series',
            'p1',
            40,
            'http://panel.test/series/hugo/secret/501.mkv',
        ]);
        // Its ask is noted: not again before 3 h.
        ask.mockClear();
        await recheck.tick(due + 1);
        expect(ask).not.toHaveBeenCalled();
    });

    it('asks nothing while the window is shown', async () => {
        const { recheck, ask, getAccountInfo } = setup();
        keepMuted('vod', [7]);
        recheck.note('vod', 'p1', 7, FILM, true, 0);
        recheck.attach(ask);
        hidden = false;
        await recheck.tick(due);
        expect(ask).not.toHaveBeenCalled();
        expect(getAccountInfo).not.toHaveBeenCalled();
    });

    it('asks nothing while something reads on the account, here or on the phone', async () => {
        const { recheck, ask } = setup({
            playing: ['http://panel.test/live/hugo/secret/3.ts'],
        });
        keepMuted('vod', [7]);
        recheck.note('vod', 'p1', 7, FILM, true, 0);
        recheck.attach(ask);
        await recheck.tick(due);
        expect(ask).not.toHaveBeenCalled();
    });

    it('asks nothing while a download pulls from the account', async () => {
        const { recheck, ask } = setup({
            downloads: [{ playlistId: 'p1', status: 'downloading' }],
        });
        keepMuted('vod', [7]);
        recheck.note('vod', 'p1', 7, FILM, true, 0);
        recheck.attach(ask);
        await recheck.tick(due);
        expect(ask).not.toHaveBeenCalled();
    });

    it('asks nothing when the provider counts no free place', async () => {
        const { recheck, ask, getAccountInfo } = setup({
            info: { active_cons: '1', max_connections: '1' },
        });
        keepMuted('vod', [7]);
        recheck.note('vod', 'p1', 7, FILM, true, 0);
        recheck.attach(ask);
        await recheck.tick(due);
        expect(getAccountInfo).toHaveBeenCalledTimes(1);
        expect(ask).not.toHaveBeenCalled();
    });

    it('reads no account when nothing is due', async () => {
        const { recheck, ask, getAccountInfo } = setup();
        keepMuted('vod', [7]);
        recheck.note('vod', 'p1', 7, FILM, true, 0);
        recheck.attach(ask);
        await recheck.tick(MUTED_RECHECK_EVERY_MS - 1);
        expect(getAccountInfo).not.toHaveBeenCalled();
        expect(ask).not.toHaveBeenCalled();
    });

    it('the window shown again ends the round, and drops the answer under way', async () => {
        const { recheck, ask } = setup();
        keepMuted('vod', [7, 8]);
        recheck.note('vod', 'p1', 7, FILM, true, 0);
        recheck.note(
            'vod',
            'p1',
            8,
            'http://panel.test/movie/hugo/secret/8.mkv',
            true,
            1
        );
        let keptDuringAsk: boolean | undefined;
        ask.mockImplementationOnce(async (...args) => {
            hidden = false;
            keptDuringAsk = args[5].keepIf();
            return true;
        });
        recheck.attach(ask);
        await recheck.tick(due);
        expect(ask).toHaveBeenCalledTimes(1);
        expect(keptDuringAsk).toBe(false);
    });

    it('one round at a time: a look during a round asks nothing', async () => {
        const { recheck, ask } = setup();
        keepMuted('vod', [7, 8]);
        recheck.note('vod', 'p1', 7, FILM, true, 0);
        recheck.note('vod', 'p1', 8, FILM_8, true, 1);
        let release: (() => void) | undefined;
        ask.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    release = () => resolve(true);
                })
        );
        recheck.attach(ask);
        const first = recheck.tick(due);
        // The round waits on its first ask (7); 8 is still due.
        for (let i = 0; i < 20 && ask.mock.calls.length === 0; i += 1)
            await Promise.resolve();
        expect(ask).toHaveBeenCalledTimes(1);
        await recheck.tick(due);
        expect(ask).toHaveBeenCalledTimes(1);
        release?.();
        await first;
        // The round itself goes on to 8.
        expect(ask.mock.calls.map((call) => call[2])).toEqual([7, 8]);
    });

    it('a round that finds no free place lets the next look ask', async () => {
        const { recheck, ask, getAccountInfo } = setup();
        keepMuted('vod', [7]);
        recheck.note('vod', 'p1', 7, FILM, true, 0);
        getAccountInfo.mockResolvedValueOnce({
            user_info: { active_cons: '1', max_connections: '1' },
        });
        recheck.attach(ask);
        await recheck.tick(due);
        expect(ask).not.toHaveBeenCalled();
        await recheck.tick(due);
        expect(ask).toHaveBeenCalledTimes(1);
    });

    it('another account shown, or none, ends the round', async () => {
        for (const shown of [{ ...account, id: 'p2' }, null]) {
            const { recheck, ask, currentPlaylist } = setup();
            keepMuted('vod', [7, 8]);
            recheck.note('vod', 'p1', 7, FILM, true, 0);
            recheck.note('vod', 'p1', 8, FILM_8, true, 1);
            let keptDuringAsk: boolean | undefined;
            ask.mockImplementationOnce(async (...args) => {
                currentPlaylist.set(shown);
                keptDuringAsk = args[5].keepIf();
                return true;
            });
            recheck.attach(ask);
            await recheck.tick(due);
            expect(ask).toHaveBeenCalledTimes(1);
            expect(keptDuringAsk).toBe(false);
            localStorage.clear();
            TestBed.resetTestingModule();
        }
    });

    it('a title that answered meanwhile is not kept again by the round', async () => {
        const { recheck, ask } = setup();
        keepMuted('vod', [7, 8]);
        recheck.note('vod', 'p1', 7, FILM, true, 0);
        recheck.note('vod', 'p1', 8, FILM_8, true, 1);
        // While 7 is asked, « Lire » plays 8: its list lets it go.
        ask.mockImplementationOnce(async () => {
            recheck.note('vod', 'p1', 8, FILM_8, false);
            return true;
        });
        recheck.attach(ask);
        await recheck.tick(due);
        expect(Object.keys(readKeptRechecks('p1'))).toEqual(['vod:7']);
    });

    it('looks every minute where a probe can run, never in the web build', async () => {
        jest.useFakeTimers();
        const { recheck, ask } = setup();
        const tick = jest.spyOn(recheck, 'tick').mockResolvedValue();
        recheck.attach(ask);
        recheck.attach(ask);
        // Attached twice: one look only.
        expect(jest.getTimerCount()).toBe(1);
        await jest.advanceTimersByTimeAsync(MUTED_RECHECK_TICK_MS);
        expect(tick).toHaveBeenCalledTimes(1);
        TestBed.resetTestingModule();
        await jest.advanceTimersByTimeAsync(MUTED_RECHECK_TICK_MS);
        expect(tick).toHaveBeenCalledTimes(1);

        const web = setup({ available: false });
        const webTick = jest.spyOn(web.recheck, 'tick').mockResolvedValue();
        web.recheck.attach(web.ask);
        await jest.advanceTimersByTimeAsync(3 * MUTED_RECHECK_TICK_MS);
        expect(webTick).not.toHaveBeenCalled();
    });
});
