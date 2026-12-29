import { Injector, runInInjectionContext, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    XtreamApiService,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    DownloadsService,
    NetworkStatusService,
    StreamRefusalService,
} from '@iptvnator/services';
import { PlayingStreamsService } from '@iptvnator/ui/playback';
import { AccountFullCheckService } from '../account-full/account-full-check.service';
import {
    LIVE_FAILED_ANSWER_MS,
    LIVE_SESSION_KEPT_MS,
    injectLiveSessionFailures,
} from './live-session-failures';

// 3R-ENLEVER-NE-REPONDENT-PAS (Hugo, 18 Dec 2026 at 23:19: « c'est chiant si
// ça fouille en arrière-plan »): Direct asks nothing of the provider on its
// own; after a failure it only remembers it, for the twins and the versions,
// and says when somebody else is on the account (C179).

const ACCOUNT = {
    id: 'p1',
    serverUrl: 'http://panel.test',
    username: 'u',
    password: 'p',
};
const URL_7 = 'http://panel.test/live/u/p/7.ts';
const CHANNEL = { xtream_id: 7 };

const flush = async () => {
    for (let turn = 0; turn < 6; turn++) await Promise.resolve();
};

function setup(userInfo: unknown = { active_cons: '0', max_connections: '1' }) {
    const currentPlaylist = signal<{ id: string } | null>({ id: 'p1' });
    const refused = new Map<string, number | null>();
    const answeredAt = new Map<string, number>();
    const silentAt = new Map<string, number>();
    const offlineSince = signal<number | null>(null);
    // 4.29: its account in order, with a free place.
    const afterRefusal = jest.fn(async () => ({
        userInfo: { auth: 1, status: 'Active' },
        full: false,
    }));
    const getAccountInfo = jest.fn(async () => {
        if (userInfo instanceof Error) throw userInfo;
        return { user_info: userInfo };
    });
    TestBed.configureTestingModule({
        providers: [
            { provide: XtreamStore, useValue: { currentPlaylist } },
            { provide: XtreamApiService, useValue: { getAccountInfo } },
            { provide: DownloadsService, useValue: { downloads: () => [] } },
            { provide: NetworkStatusService, useValue: { offlineSince } },
            { provide: AccountFullCheckService, useValue: { afterRefusal } },
            {
                provide: PlayingStreamsService,
                useValue: {
                    refusedUrls: () => [...refused.keys()],
                    refusalStatus: (url: string) => refused.get(url),
                    playingUrls: () => [URL_7],
                    stoppedWithin: () => [],
                    answeredWithin: () => [],
                    answeredAt: (url: string) => answeredAt.get(url),
                    silences: { at: (url: string) => silentAt.get(url) },
                },
            },
        ],
    });
    const direct = () =>
        runInInjectionContext(TestBed.inject(Injector), () =>
            injectLiveSessionFailures()
        );
    return {
        starts: direct(),
        direct,
        currentPlaylist,
        refused,
        answeredAt,
        silentAt,
        offlineSince,
        getAccountInfo,
        afterRefusal,
    };
}

describe('What Direct remembers of the channels he started', () => {
    beforeEach(() => {
        localStorage.clear();
        jest.useFakeTimers();
    });
    afterEach(() => {
        TestBed.resetTestingModule();
        jest.useRealTimers();
    });

    it('asks nothing and knows nothing when Direct opens, however long it stays', async () => {
        const { starts, getAccountInfo } = setup();
        await jest.advanceTimersByTimeAsync(3 * 60 * 60_000);
        expect(getAccountInfo).not.toHaveBeenCalled();
        expect(starts.failed(7)).toBe(false);
        expect(starts.works(7)).toBe(false);
        expect(starts.accountInUse()).toBeNull();
    });

    it('a channel that failed after its server answered is known to fail, with nothing asked or kept', () => {
        const { starts, getAccountInfo } = setup();
        starts.failedWithoutPicture(ACCOUNT, CHANNEL);
        expect(starts.failed(7)).toBe(true);
        expect(starts.works(7)).toBe(false);
        expect(starts.failed(8)).toBe(false);
        expect(getAccountInfo).not.toHaveBeenCalled();
        expect(localStorage.length).toBe(0);
    });

    it('its picture makes it work again', () => {
        const { starts } = setup();
        starts.failedWithoutPicture(ACCOUNT, CHANNEL);
        starts.playing(ACCOUNT, CHANNEL);
        expect(starts.failed(7)).toBe(false);
        expect(starts.works(7)).toBe(true);
    });

    it('a channel its provider did not refuse reads no account', async () => {
        const { starts, getAccountInfo } = setup();
        starts.stopped(ACCOUNT, CHANNEL, URL_7);
        await flush();
        expect(getAccountInfo).not.toHaveBeenCalled();
        expect(starts.failed(7)).toBe(false);
    });

    it('a refusal with nobody else on the account is the channel’s own: one read, no word (S2-1)', async () => {
        const { starts, refused, getAccountInfo } = setup();
        refused.set(URL_7, null);
        starts.stopped(ACCOUNT, CHANNEL, URL_7);
        await flush();
        expect(getAccountInfo).toHaveBeenCalledTimes(1);
        expect(starts.failed(7)).toBe(true);
        expect(starts.accountInUse()).toBeNull();
    });

    it('a refusal while somebody else is on the account says it, and blames no channel (C179)', async () => {
        const { starts, refused } = setup({
            active_cons: '1',
            max_connections: '1',
        });
        refused.set(URL_7, null);
        starts.stopped(ACCOUNT, CHANNEL, URL_7);
        await flush();
        expect(starts.accountInUse()).toBe(URL_7);
        expect(starts.failed(7)).toBe(false);
        // Another channel plays: the word goes.
        starts.playing(ACCOUNT, { xtream_id: 9 });
        expect(starts.accountInUse()).toBeNull();
    });

    it('says when its provider refuses 4G, at the second channel seen on Wi-Fi, and asks nothing elsewhere (4.29)', async () => {
        const app = globalThis as { AuroraPhone?: unknown };
        const goOn = (network: '4G' | 'Wi-Fi') => {
            app.AuroraPhone = {
                tell: jest.fn(),
                network: { state: 'internet', counted: network === '4G' },
            };
        };
        try {
            const { starts, refused, afterRefusal } = setup();
            const refusals = TestBed.inject(StreamRefusalService);
            /** Its provider refuses this channel: the reason the player says. */
            const refuse = async (id: number) => {
                const url = `http://panel.test/live/u/p/${id}.ts`;
                refused.set(url, 404);
                starts.stopped(ACCOUNT, { xtream_id: id }, url);
                await flush();
                return refusals.reasonOf(url);
            };
            goOn('Wi-Fi');
            starts.playing(ACCOUNT, CHANNEL);
            starts.playing(ACCOUNT, { xtream_id: 8 });
            expect(await refuse(7)).toBeNull();
            expect(afterRefusal).not.toHaveBeenCalled();

            goOn('4G');
            // Never seen here: an event's channel, while its event is not on.
            expect(await refuse(5)).toBeNull();
            expect(await refuse(7)).toBeNull();
            expect(await refuse(8)).toBe('network');
            expect(starts.failed(8)).toBe(true);

            // One plays there: each is refused for itself.
            starts.playing(ACCOUNT, { xtream_id: 9 });
            expect(await refuse(7)).toBeNull();
            expect(await refuse(8)).toBeNull();
        } finally {
            delete app.AuroraPhone;
        }
    });

    it.each([404, 410])(
        'a %i is the channel’s own: known to fail, no account read',
        async (status) => {
            const { starts, refused, getAccountInfo } = setup({
                active_cons: '1',
                max_connections: '1',
            });
            refused.set(URL_7, status);
            starts.stopped(ACCOUNT, CHANNEL, URL_7);
            await flush();
            expect(starts.failed(7)).toBe(true);
            expect(starts.accountInUse()).toBeNull();
            expect(getAccountInfo).not.toHaveBeenCalled();
        }
    );

    it('another error of its server (a 503) says nothing, and reads nothing', async () => {
        const { starts, refused, getAccountInfo } = setup();
        refused.set(URL_7, 503);
        starts.stopped(ACCOUNT, CHANNEL, URL_7);
        await flush();
        expect(starts.failed(7)).toBe(false);
        expect(getAccountInfo).not.toHaveBeenCalled();
    });

    it('a 407 is read on the account, as a refusal without a code', async () => {
        const { starts, refused, getAccountInfo } = setup();
        refused.set(URL_7, 407);
        starts.stopped(ACCOUNT, CHANNEL, URL_7);
        await flush();
        expect(getAccountInfo).toHaveBeenCalledTimes(1);
        expect(starts.failed(7)).toBe(true);
    });

    it('an account that cannot be read (no Internet) says nothing of the channel', async () => {
        const { starts, refused } = setup(new Error('offline'));
        refused.set(URL_7, null);
        starts.stopped(ACCOUNT, CHANNEL, URL_7);
        await flush();
        expect(starts.failed(7)).toBe(false);
        expect(starts.accountInUse()).toBeNull();
    });

    it('is forgotten after 30 minutes, and belongs to its account', () => {
        const { starts, currentPlaylist } = setup();
        starts.failedWithoutPicture(ACCOUNT, CHANNEL);
        currentPlaylist.set({ id: 'p2' });
        expect(starts.failed(7)).toBe(false);
        currentPlaylist.set({ id: 'p1' });
        expect(starts.failed(7)).toBe(true);
        jest.advanceTimersByTime(LIVE_SESSION_KEPT_MS);
        expect(starts.failed(7)).toBe(false);
    });

    it('holds when Direct is left and opened again', () => {
        const { starts, direct } = setup();
        starts.failedWithoutPicture(ACCOUNT, CHANNEL);
        expect(direct().failed(7)).toBe(true);
    });

    it('only a fresh answer of the server, or a fresh silence, belongs to this failure', () => {
        const { starts, answeredAt, silentAt, offlineSince } = setup();
        expect(starts.answeredNow(URL_7)).toBe(false);
        expect(starts.silentNow(URL_7)).toBe(false);
        answeredAt.set(URL_7, Date.now());
        expect(starts.answeredNow(URL_7)).toBe(true);
        expect(starts.silentNow(URL_7)).toBe(false);
        silentAt.set(URL_7, Date.now());
        expect(starts.silentNow(URL_7)).toBe(true);
        // Without the Internet, nothing says anything.
        offlineSince.set(Date.now());
        expect(starts.silentNow(URL_7)).toBe(false);
        offlineSince.set(null);
        jest.advanceTimersByTime(LIVE_FAILED_ANSWER_MS);
        expect(starts.answeredNow(URL_7)).toBe(false);
        expect(starts.silentNow(URL_7)).toBe(false);
    });
});
