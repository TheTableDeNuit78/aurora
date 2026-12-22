import { Injector, runInInjectionContext, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    RELEASED_STREAM_GRACE_MS,
    XtreamApiService,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { StreamProbeService } from '@iptvnator/services';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { PlayingStreamsService } from '@iptvnator/ui/playback';
import { AccountFullCheckService } from './account-full/account-full-check.service';
import { LIVE_PLACE_POLL_MS } from './live-stream-layout/live-channel-refusal';
import {
    XtreamFailedTitleCheck,
    failedTitleTarget,
    injectTitleFailureCheck,
    type FailedTitleTarget,
} from './xtream-failed-title-check';
import { XtreamMutedTitlesService } from './xtream-muted-titles';

// C425 B (Hugo, 9 Dec 2026 at 02:10: « tu mas dis brothers pour une case ,
// j'ai pris 2 screens le film ne marche pas »; « pareil pour : Le Message
// (1976) »; 02:30: « quand je clique dessus et erreur a cause du fournisseur
// mettre un triangle »).

const film = (
    over: Partial<ResolvedPortalPlayback> = {},
    info: Partial<NonNullable<ResolvedPortalPlayback['contentInfo']>> = {}
): ResolvedPortalPlayback => ({
    streamUrl: 'http://panel.test/movie/u/p/7.mkv',
    title: 'Brothers',
    ...over,
    contentInfo: {
        playlistId: 'p1',
        contentXtreamId: 7,
        contentType: 'vod',
        ...info,
    },
});

const episode = (seriesXtreamId?: number): ResolvedPortalPlayback =>
    film(
        { streamUrl: 'http://panel.test/series/u/p/501.mkv' },
        { contentXtreamId: 501, contentType: 'episode', seriesXtreamId }
    );

describe('The film, or the series of the episode, a failed playback names (C425 B)', () => {
    it('names a film by its own id on the account shown', () => {
        expect(failedTitleTarget(film(), 'p1')).toEqual({
            kind: 'vod',
            playlistId: 'p1',
            titleId: 7,
            streamUrl: 'http://panel.test/movie/u/p/7.mkv',
        });
    });

    it('names an episode by its series, the card that carries the ⚠', () => {
        expect(failedTitleTarget(episode(40), 'p1')).toEqual({
            kind: 'series',
            playlistId: 'p1',
            titleId: 40,
            streamUrl: 'http://panel.test/series/u/p/501.mkv',
        });
        // An episode without its series names nothing (never the episode).
        expect(failedTitleTarget(episode(), 'p1')).toBeNull();
        expect(failedTitleTarget(episode(0), 'p1')).toBeNull();
        expect(failedTitleTarget(episode(1.5), 'p1')).toBeNull();
    });

    it('names nothing for a channel, another account, or a playback without its title', () => {
        expect(failedTitleTarget(film({ isLive: true }), 'p1')).toBeNull();
        // A copy from another account (multi-source): that account's list.
        expect(failedTitleTarget(film(), 'p2')).toBeNull();
        expect(failedTitleTarget(film(), undefined)).toBeNull();
        expect(failedTitleTarget(film({ streamUrl: '' }), 'p1')).toBeNull();
        expect(
            failedTitleTarget(
                { streamUrl: 'http://panel.test/movie/u/p/7.mkv', title: 'x' },
                'p1'
            )
        ).toBeNull();
        expect(failedTitleTarget(null, 'p1')).toBeNull();
        expect(
            failedTitleTarget(film({}, { contentXtreamId: -3 }), 'p1')
        ).toBeNull();
    });
});

describe('A failed film is asked again: at once, then once more when a place is free (C425 B)', () => {
    const account = {
        id: 'p1',
        serverUrl: 'http://panel.test',
        username: 'u',
        password: 'p',
        userAgent: 'UA',
        referrer: 'http://ref.test',
        origin: 'http://origin.test',
    };
    const target: FailedTitleTarget = {
        kind: 'vod',
        playlistId: 'p1',
        titleId: 7,
        streamUrl: 'http://panel.test/movie/u/p/7.mkv',
    };

    function setup(
        answers: (boolean | null)[],
        infos: unknown[] = [{ active_cons: '0', max_connections: '1' }],
        playing: string[] = [],
        available = true,
        /** C510 B: the phone — no probe of its own, its PC's on demand. */
        phone = false
    ) {
        const probeTitle = jest.fn(async () =>
            answers.length ? (answers.shift() as boolean | null) : null
        );
        const getAccountInfo = jest.fn(async () => ({
            user_info: infos.length > 1 ? infos.shift() : infos[0],
        }));
        const startFailed = jest.fn();
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: XtreamMutedTitlesService,
                    useValue: { probeTitle },
                },
                {
                    provide: AccountFullCheckService,
                    useValue: { startFailed },
                },
                {
                    provide: StreamProbeService,
                    useValue: {
                        isAvailable: available && !phone,
                        onDemandAvailable: available,
                    },
                },
                { provide: XtreamApiService, useValue: { getAccountInfo } },
                {
                    provide: PlayingStreamsService,
                    useValue: { playingUrls: () => playing },
                },
            ],
        });
        const check = TestBed.inject(XtreamFailedTitleCheck);
        return { check, probeTitle, getAccountInfo, playing, startFailed };
    }

    beforeEach(() => jest.useFakeTimers());
    afterEach(() => {
        TestBed.resetTestingModule();
        jest.useRealTimers();
    });

    // C510 B (Hugo, 11 Dec 2026 at 15:51: « 510. On fait ton avis »): the
    // phone has no probe of its own; its PC asks for it, on demand.
    it('C510 B: on the phone, asks through its PC — the same fresh ask, on demand', async () => {
        const { check, probeTitle } = setup([true], undefined, [], true, true);
        await expect(check.afterFailure(target, account)).resolves.toBe(true);
        expect(probeTitle).toHaveBeenCalledTimes(1);
        expect(probeTitle).toHaveBeenCalledWith(
            'vod',
            'p1',
            7,
            'http://panel.test/movie/u/p/7.mkv',
            expect.anything(),
            { fresh: true, onDemand: true }
        );
    });

    it('asks nothing where no probe can run (the web build without its PC)', async () => {
        const { check, probeTitle, startFailed } = setup(
            [true],
            undefined,
            [],
            false
        );
        await expect(check.afterFailure(target, account)).resolves.toBeNull();
        expect(probeTitle).not.toHaveBeenCalled();
        // The start's hold protects nothing there either: let go.
        expect(startFailed).toHaveBeenCalledWith(
            'p1',
            'http://panel.test/movie/u/p/7.mkv'
        );
    });

    // 3R-DELAI-INJOIGNABLE-11S-F4 (the 4th window, 10 Dec 2026): the ask
    // waited for the hold « Compte plein » keeps 10 s after the start —
    // « Ton fournisseur ne répond pas » at 10.06 s in the exe, the player's
    // failure at 0.2 s.
    it('lets the failed start’s hold go before it asks, so the ask does not wait 10 s', async () => {
        const { check, probeTitle, startFailed } = setup([true]);
        await expect(check.afterFailure(target, account)).resolves.toBe(true);
        expect(startFailed).toHaveBeenCalledTimes(1);
        expect(startFailed).toHaveBeenCalledWith(
            'p1',
            'http://panel.test/movie/u/p/7.mkv'
        );
        expect(startFailed.mock.invocationCallOrder[0]).toBeLessThan(
            probeTitle.mock.invocationCallOrder[0]
        );
    });

    it('asks once, fresh, with the account’s headers — a muted film is told at once', async () => {
        const { check, probeTitle, getAccountInfo } = setup([true]);
        await expect(check.afterFailure(target, account)).resolves.toBe(true);
        expect(probeTitle).toHaveBeenCalledTimes(1);
        expect(probeTitle).toHaveBeenCalledWith(
            'vod',
            'p1',
            7,
            'http://panel.test/movie/u/p/7.mkv',
            {
                userAgent: 'UA',
                referer: 'http://ref.test',
                origin: 'http://origin.test',
            },
            { fresh: true, onDemand: true }
        );
        // No wait for a place after a verdict.
        expect(getAccountInfo).not.toHaveBeenCalled();
    });

    it('an answering film is asked once only', async () => {
        const { check, probeTitle } = setup([false]);
        await expect(check.afterFailure(target, account)).resolves.toBe(false);
        expect(probeTitle).toHaveBeenCalledTimes(1);
    });

    it('a first ask that says nothing waits for a free place, then asks once more', async () => {
        const { check, probeTitle, getAccountInfo } = setup(
            [null, true],
            [
                { active_cons: '1', max_connections: '1' },
                { active_cons: '0', max_connections: '1' },
            ]
        );
        let verdict: boolean | null | undefined;
        void check.afterFailure(target, account).then((v) => (verdict = v));
        await jest.advanceTimersByTimeAsync(LIVE_PLACE_POLL_MS);
        expect(getAccountInfo).toHaveBeenCalledTimes(1);
        expect(probeTitle).toHaveBeenCalledTimes(1);
        expect(verdict).toBeUndefined();
        await jest.advanceTimersByTimeAsync(LIVE_PLACE_POLL_MS);
        expect(probeTitle).toHaveBeenCalledTimes(2);
        expect(verdict).toBe(true);
    });

    it('never more than two asks: a second silence stays without a verdict', async () => {
        const { check, probeTitle } = setup([null, null]);
        let verdict: boolean | null | undefined;
        void check.afterFailure(target, account).then((v) => (verdict = v));
        await jest.advanceTimersByTimeAsync(5 * LIVE_PLACE_POLL_MS);
        expect(probeTitle).toHaveBeenCalledTimes(2);
        expect(verdict).toBeNull();
    });

    it('a place that never frees ends the wait with no second ask and no ⚠', async () => {
        const { check, probeTitle } = setup(
            [null, true],
            [{ active_cons: '1', max_connections: '1' }]
        );
        let verdict: boolean | null | undefined;
        void check.afterFailure(target, account).then((v) => (verdict = v));
        await jest.advanceTimersByTimeAsync(
            RELEASED_STREAM_GRACE_MS + LIVE_PLACE_POLL_MS
        );
        expect(probeTitle).toHaveBeenCalledTimes(1);
        expect(verdict).toBeNull();
    });

    it('a player of the app that reads on the account again ends the wait', async () => {
        const { check, probeTitle, playing } = setup(
            [null, true],
            [{ active_cons: '1', max_connections: '1' }]
        );
        let verdict: boolean | null | undefined;
        void check.afterFailure(target, account).then((v) => (verdict = v));
        await jest.advanceTimersByTimeAsync(LIVE_PLACE_POLL_MS);
        // « Réessayer », or another film, on the same account.
        playing.push('http://panel.test/movie/u/p/9.mkv');
        await jest.advanceTimersByTimeAsync(LIVE_PLACE_POLL_MS);
        expect(verdict).toBeNull();
        expect(probeTitle).toHaveBeenCalledTimes(1);
    });

    it('a second failure of the same address while it is asked adds no ask', async () => {
        const { check, probeTitle } = setup(
            [null, true],
            [
                { active_cons: '1', max_connections: '1' },
                { active_cons: '0', max_connections: '1' },
            ]
        );
        const first = check.afterFailure(target, account);
        await jest.advanceTimersByTimeAsync(1);
        await expect(check.afterFailure(target, account)).resolves.toBeNull();
        await jest.advanceTimersByTimeAsync(2 * LIVE_PLACE_POLL_MS);
        await expect(first).resolves.toBe(true);
        expect(probeTitle).toHaveBeenCalledTimes(2);
        // Once done, a new failure asks again.
        probeTitle.mockResolvedValueOnce(true);
        await expect(check.afterFailure(target, account)).resolves.toBe(true);
        expect(probeTitle).toHaveBeenCalledTimes(3);
    });
});

describe('A film’s page tells the provider’s silence and clears its ⚠ when frames come (C425 B)', () => {
    function setup(start: ResolvedPortalPlayback | null = film()) {
        const playback = signal<ResolvedPortalPlayback | null>(start);
        const currentPlaylist = signal<{
            id: string;
            serverUrl: string;
            username: string;
            password: string;
        } | null>({
            id: 'p1',
            serverUrl: 'http://panel.test',
            username: 'u',
            password: 'p',
        });
        const mutedIds = signal<ReadonlySet<number>>(new Set());
        const muted = {
            isMuted: jest.fn((_kind: 'vod' | 'series' | 'live', id: number) =>
                mutedIds().has(id)
            ),
            recordVerdict: jest.fn(),
        };
        const afterFailure = jest.fn(async () => null);
        TestBed.configureTestingModule({
            providers: [
                { provide: XtreamStore, useValue: { currentPlaylist } },
                { provide: XtreamMutedTitlesService, useValue: muted },
                {
                    provide: XtreamFailedTitleCheck,
                    useValue: { afterFailure },
                },
            ],
        });
        const page = runInInjectionContext(TestBed.inject(Injector), () =>
            injectTitleFailureCheck(playback)
        );
        return {
            page,
            playback,
            mutedIds,
            muted,
            afterFailure,
            currentPlaylist,
        };
    }

    afterEach(() => TestBed.resetTestingModule());

    it('says the provider’s silence while its film is muted, and follows the list', () => {
        const { page, mutedIds } = setup();
        expect(page.providerSilent()).toBe(false);
        mutedIds.set(new Set([7]));
        expect(page.providerSilent()).toBe(true);
        mutedIds.set(new Set());
        expect(page.providerSilent()).toBe(false);
    });

    it('says nothing for a playback that names no title of the account', () => {
        const { page, mutedIds, playback } = setup(film({ isLive: true }));
        mutedIds.set(new Set([7]));
        expect(page.providerSilent()).toBe(false);
        playback.set(null);
        expect(page.providerSilent()).toBe(false);
    });

    it('a failure before any frame asks the provider about the film', () => {
        const { page, afterFailure } = setup();
        page.failed();
        expect(afterFailure).toHaveBeenCalledWith(
            {
                kind: 'vod',
                playlistId: 'p1',
                titleId: 7,
                streamUrl: 'http://panel.test/movie/u/p/7.mkv',
            },
            expect.objectContaining({ id: 'p1', username: 'u' })
        );
    });

    it('a failure without an account shown asks nothing', () => {
        const { page, afterFailure, currentPlaylist } = setup();
        currentPlaylist.set(null);
        page.failed();
        expect(afterFailure).not.toHaveBeenCalled();
    });

    it('a first time report alone is no frame (the resume point’s seek): the failure still asks', () => {
        const { page, afterFailure } = setup();
        page.playing({ currentTime: 1800 });
        page.playing({ currentTime: 1800 });
        page.failed();
        expect(afterFailure).toHaveBeenCalledTimes(1);
    });

    it('a failure after frames of the same playback is not the provider’s: nothing asked', () => {
        const { page, afterFailure } = setup();
        page.playing({ currentTime: 0 });
        page.playing({ currentTime: 0.25 });
        page.failed();
        expect(afterFailure).not.toHaveBeenCalled();
    });

    it('a new playback (« Réessayer ») that fails before its frames asks again', () => {
        const { page, afterFailure, playback } = setup();
        page.playing({ currentTime: 0 });
        page.playing({ currentTime: 0.25 });
        playback.set(film());
        page.failed();
        expect(afterFailure).toHaveBeenCalledTimes(1);
    });

    it('frames of a muted film take it out of the list — its ⚠ goes', () => {
        const { page, muted, mutedIds } = setup();
        mutedIds.set(new Set([7]));
        page.playing({ currentTime: 0 });
        expect(muted.recordVerdict).not.toHaveBeenCalled();
        page.playing({ currentTime: 0.25 });
        expect(muted.recordVerdict).toHaveBeenCalledWith('vod', 'p1', 7, false);
        // Once per playback: the next reports write nothing more.
        page.playing({ currentTime: 0.5 });
        expect(muted.recordVerdict).toHaveBeenCalledTimes(1);
    });

    it('a new playback starts its own count: its first report is no frame', () => {
        const { page, muted, mutedIds, playback } = setup();
        mutedIds.set(new Set([7]));
        page.playing({ currentTime: 0 });
        // « Réessayer », resumed at 30 min: its seek reports first.
        playback.set(film());
        page.playing({ currentTime: 1800 });
        expect(muted.recordVerdict).not.toHaveBeenCalled();
        page.playing({ currentTime: 1800.25 });
        expect(muted.recordVerdict).toHaveBeenCalledWith('vod', 'p1', 7, false);
    });

    it('frames of an episode clear its series', () => {
        const { page, muted, mutedIds } = setup(episode(40));
        mutedIds.set(new Set([40]));
        page.playing({ currentTime: 10 });
        page.playing({ currentTime: 10.25 });
        expect(muted.recordVerdict).toHaveBeenCalledWith(
            'series',
            'p1',
            40,
            false
        );
    });

    it('frames of a film that is not muted write nothing', () => {
        const { page, muted } = setup();
        page.playing({ currentTime: 0 });
        page.playing({ currentTime: 0.25 });
        expect(muted.recordVerdict).not.toHaveBeenCalled();
    });
});
