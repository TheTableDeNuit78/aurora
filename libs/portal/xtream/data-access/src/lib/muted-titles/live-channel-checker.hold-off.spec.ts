import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DownloadsService, StreamProbeService } from '@iptvnator/services';
import { XTREAM_DATA_SOURCE } from '../data-sources/xtream-data-source.interface';
import { XtreamApiService } from '../services/xtream-api.service';
import { XtreamUrlService } from '../services/xtream-url.service';
import {
    LiveChannelChecker,
    type LiveCheckAccount,
} from './live-channel-checker';
import { LIVE_RECHECK_EVERY_MS } from './live-check-rules';
import {
    LIVE_SWEEP_FIRST_DELAY_MS,
    LIVE_SWEEP_OWN_HOLD_MS,
} from './live-muted-sweep';
import { keepMutedVerdict } from './muted-titles-storage';

// 3R-SONDE-COMPTE-PLEIN-FAUX (the 5th window, 4 Dec 2026): « Compte plein »
// holds the channels' probe off while it checks a start (`holdOff`), and
// reads until when the provider may still count an ask of ours
// (`ownHoldUntil`). The set-up is live-channel-checker.spec.ts's.

const account: LiveCheckAccount = {
    id: 'acc',
    serverUrl: 'http://provider.test',
    username: 'u',
    password: 'p',
};
const other: LiveCheckAccount = {
    id: 'other',
    serverUrl: 'http://other.test',
    username: 'o',
    password: 'q',
};
const MIN = 60_000;
const idOfUrl = (url: string) => Number(/(\d+)\.ts$/u.exec(url)?.[1]);

describe('LiveChannelChecker — held off by « Compte plein » (3R-SONDE-COMPTE-PLEIN-FAUX)', () => {
    let playing: ReturnType<typeof signal<readonly string[]>>;
    let probed: number[];
    let answers: Map<number, 'muted' | 'plays' | 'unclear' | 'refused'>;
    let room: boolean;
    let downloads: ReturnType<
        typeof signal<{ playlistId: string; status: string }[]>
    >;
    let probeMs: number;
    /** When the last probe answered or was cut. */
    let answeredAt: number;

    let lastChecker: LiveChannelChecker | undefined;
    const create = () => {
        const checker = TestBed.inject(LiveChannelChecker);
        lastChecker = checker;
        checker.usePlayback(() => ({
            playingNow: playing,
            playingUrls: () => [...playing()],
            stoppedWithin: () => [],
        }));
        return checker;
    };
    const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);
    /** The promises due now run, the clock still. */
    const settle = async () => {
        for (let i = 0; i < 10; i++) await pass(0);
    };
    const signalOf = (call: number) =>
        (TestBed.inject(StreamProbeService).probe as jest.Mock).mock.calls[
            call
        ]?.[4] as AbortSignal | undefined;

    beforeEach(() => {
        jest.useFakeTimers({ now: 1_000 * MIN });
        localStorage.clear();
        playing = signal<readonly string[]>([]);
        probed = [];
        answers = new Map();
        room = true;
        downloads = signal([]);
        probeMs = 100;
        answeredAt = Number.NaN;
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: StreamProbeService,
                    useValue: {
                        isAvailable: true,
                        probe: jest.fn(
                            async (
                                url: string,
                                _method?: unknown,
                                _headers?: unknown,
                                _options?: unknown,
                                signal?: AbortSignal
                            ) => {
                                const id = idOfUrl(url);
                                probed.push(id);
                                const cut = await new Promise<boolean>(
                                    (resolve) => {
                                        const timer = setTimeout(
                                            () => resolve(false),
                                            probeMs
                                        );
                                        signal?.addEventListener(
                                            'abort',
                                            () => {
                                                clearTimeout(timer);
                                                resolve(true);
                                            },
                                            { once: true }
                                        );
                                    }
                                );
                                answeredAt = Date.now();
                                if (cut) return { status: 'unknown' };
                                const answer = answers.get(id) ?? 'plays';
                                if (answer === 'refused')
                                    return { status: 'error', httpStatus: 407 };
                                return answer === 'unclear'
                                    ? { status: 'error', httpStatus: 503 }
                                    : {
                                          status: 'ok',
                                          httpStatus: 200,
                                          emptyBody: answer === 'muted',
                                      };
                            }
                        ),
                    },
                },
                {
                    provide: XtreamApiService,
                    useValue: {
                        getAccountInfo: jest.fn(async () => ({
                            // Two places: the minute recheck (C362 c paces
                            // one place's at 5 min).
                            user_info: {
                                active_cons: room ? '0' : '2',
                                max_connections: '2',
                            },
                        })),
                    },
                },
                {
                    provide: XtreamUrlService,
                    useValue: {
                        constructLiveUrl: (
                            credentials: { serverUrl: string },
                            id: number
                        ) => `${credentials.serverUrl}/live/u/p/${id}.ts`,
                    },
                },
                { provide: DownloadsService, useValue: { downloads } },
                {
                    provide: XTREAM_DATA_SOURCE,
                    useValue: { getCachedContent: jest.fn(async () => []) },
                },
            ],
        });
    });
    afterEach(async () => {
        // A test that fails halfway may leave an ask under way, and the
        // account's ask lock is the module's: cut every ask (and ask no
        // more) before the clock goes back, or the next tests wait on it.
        lastChecker?.holdOff('acc');
        lastChecker?.holdOff('other');
        lastChecker = undefined;
        await jest.advanceTimersByTimeAsync(0);
        jest.useRealTimers();
    });

    it('(1) cuts the round’s ask under way, asks nothing while held — the minute recheck neither —, and asks again once let go', async () => {
        const checker = create();
        keepMutedVerdict('acc', 'live', 9, true);
        probeMs = 1_000;
        checker.show('direct', account, { visible: [1, 2, 3, 9] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 200);
        expect(probed).toEqual([1]);
        const cut = signalOf(0);
        expect(cut?.aborted).toBe(false);

        const release = checker.holdOff('acc');
        expect(cut?.aborted).toBe(true);
        // Minutes pass: the round's retries and the minute recheck (9, muted
        // and shown) would have asked; nothing reaches the probe.
        await pass(10 * MIN);
        expect(probed).toEqual([1]);

        release();
        await pass(5_000);
        // The round comes back at once; 1, cut, stayed due.
        expect(probed).toEqual([1, 1, 2, 3]);
        await pass(LIVE_RECHECK_EVERY_MS);
        expect(probed).toEqual([1, 1, 2, 3, 9]);
    });

    it('(1) cuts the minute recheck’s ask under way too', async () => {
        const checker = create();
        keepMutedVerdict('acc', 'live', 5, true);
        probeMs = 1_000;
        checker.show('direct', account, { visible: [5] });
        await pass(LIVE_RECHECK_EVERY_MS + 200);
        expect(probed).toEqual([5]);
        const cut = signalOf(0);
        expect(cut?.aborted).toBe(false);

        const release = checker.holdOff('acc');
        expect(cut?.aborted).toBe(true);
        await pass(5 * MIN);
        expect(probed).toEqual([5]);
        release();
        await pass(LIVE_RECHECK_EVERY_MS + 2_000);
        expect(probed).toEqual([5, 5]);
    });

    it('(2) with two holds, the asking comes back at the last one let go only; a release called twice counts once', async () => {
        const checker = create();
        checker.show('direct', account, { visible: [1] });
        const first = checker.holdOff('acc');
        const second = checker.holdOff('acc');
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 5 * MIN);
        expect(probed).toEqual([]);

        first();
        first();
        await pass(5 * MIN);
        expect(probed).toEqual([]);

        second();
        await pass(5_000);
        expect(probed).toEqual([1]);
        second();
        first();
        await pass(5_000);
        expect(probed).toEqual([1]);
    });

    it('(2) holds one account only: another one is asked meanwhile', async () => {
        const checker = create();
        checker.show('direct', account, { visible: [1] });
        checker.show('other-direct', other, { visible: [7] });
        const release = checker.holdOff('acc');
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 5_000);
        expect(probed).toEqual([7]);
        release();
        await pass(5_000);
        expect(probed).toEqual([7, 1]);
    });

    it('(3) ownHoldUntil: minus infinity never asked, from now while an ask runs', async () => {
        const checker = create();
        expect(checker.ownHoldUntil('acc')).toBe(Number.NEGATIVE_INFINITY);
        probeMs = 1_000;
        checker.show('direct', account, { visible: [1] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS - 100);
        expect(checker.ownHoldUntil('acc')).toBe(Number.NEGATIVE_INFINITY);
        await pass(300);
        expect(probed).toEqual([1]);
        expect(checker.ownHoldUntil('acc')).toBeGreaterThanOrEqual(
            Date.now() + LIVE_SWEEP_OWN_HOLD_MS
        );
        await pass(500);
        expect(checker.ownHoldUntil('acc')).toBeGreaterThanOrEqual(
            Date.now() + LIVE_SWEEP_OWN_HOLD_MS
        );
        // Over before the test ends: the account's ask lock is the
        // module's, and an ask left under way would hold the next tests.
        await pass(500);
        expect(checker.ownHoldUntil('acc')).toBe(
            answeredAt + LIVE_SWEEP_OWN_HOLD_MS
        );
    });

    it('(3) ownHoldUntil: the end of a cut ask plus the provider’s hold', async () => {
        const checker = create();
        probeMs = 1_000;
        checker.show('direct', account, { visible: [1] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 200);
        const cutAt = Date.now();
        const release = checker.holdOff('acc');
        await settle();
        expect(answeredAt).toBe(cutAt);
        expect(checker.ownHoldUntil('acc')).toBe(
            cutAt + LIVE_SWEEP_OWN_HOLD_MS
        );
        // Held, nothing more is asked: the hold ends then, past it.
        await pass(LIVE_SWEEP_OWN_HOLD_MS + 1);
        expect(checker.ownHoldUntil('acc')).toBe(
            cutAt + LIVE_SWEEP_OWN_HOLD_MS
        );
        expect(checker.ownHoldUntil('acc')).toBeLessThan(Date.now());
        release();
    });

    it.each(['refused', 'muted', 'plays'] as const)(
        '(3) ownHoldUntil: the end of an ask answered « %s » plus the provider’s hold',
        async (answer) => {
            const checker = create();
            answers.set(1, answer);
            probeMs = 1_000;
            checker.show('direct', account, { visible: [1] });
            await pass(LIVE_SWEEP_FIRST_DELAY_MS + 1_100);
            expect(probed).toEqual([1]);
            const endedAt = answeredAt;
            expect(endedAt).toBeLessThan(Date.now());
            expect(checker.ownHoldUntil('acc')).toBe(
                endedAt + LIVE_SWEEP_OWN_HOLD_MS
            );
        }
    );

    it('(3) ownHoldUntil: the minute recheck’s ask counts too', async () => {
        const checker = create();
        keepMutedVerdict('acc', 'live', 5, true);
        probeMs = 1_000;
        checker.show('direct', account, { visible: [5] });
        await pass(LIVE_RECHECK_EVERY_MS - 100);
        // The round leaves a muted channel: nothing asked yet.
        expect(probed).toEqual([]);
        expect(checker.ownHoldUntil('acc')).toBe(Number.NEGATIVE_INFINITY);
        await pass(300);
        expect(probed).toEqual([5]);
        expect(checker.ownHoldUntil('acc')).toBeGreaterThanOrEqual(
            Date.now() + LIVE_SWEEP_OWN_HOLD_MS
        );
        await pass(1_000);
        expect(checker.ownHoldUntil('acc')).toBe(
            answeredAt + LIVE_SWEEP_OWN_HOLD_MS
        );
    });

    it('(4) an account it does not know: a release without effect, never an exception', async () => {
        const checker = create();
        checker.show('direct', account, { visible: [1] });
        let release: () => void = () => undefined;
        expect(() => (release = checker.holdOff('unknown'))).not.toThrow();
        expect(checker.ownHoldUntil('unknown')).toBe(Number.NEGATIVE_INFINITY);
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 2_000);
        expect(probed).toEqual([1]);
        expect(() => {
            release();
            release();
        }).not.toThrow();
        await pass(5_000);
        expect(probed).toEqual([1]);
    });

    it('(4) an account the checker learns while held stays held until let go', async () => {
        const checker = create();
        const release = checker.holdOff('acc');
        checker.show('direct', account, { visible: [1] });
        await pass(LIVE_SWEEP_FIRST_DELAY_MS + 2 * MIN);
        expect(probed).toEqual([]);
        release();
        await pass(5_000);
        expect(probed).toEqual([1]);
    });
});

// 3R-SONDE-FILMS-COMPTE-PLEIN (the 5th window, 4 Dec 2026): this app's asks
// outside the round — a film's or a series' page, a channel that failed to
// play — go through `ownAsk`: noted in the very holds `ownHoldUntil` reads,
// and none made while a start is checked on the account. No account is
// given to the checker: each one here is one it does not know.
describe('LiveChannelChecker — asks outside the round (3R-SONDE-FILMS-COMPTE-PLEIN)', () => {
    const T0 = 5_000 * MIN;
    /** An ask that answers when told, in the order they came. */
    const asks = () => {
        const answers: Array<(value: boolean) => void> = [];
        const ask = jest.fn(
            () =>
                new Promise<boolean>((resolve) => {
                    answers.push(resolve);
                })
        );
        return { ask, answer: (value = false) => answers.shift()?.(value) };
    };

    beforeEach(() => {
        jest.useFakeTimers({ now: T0 });
        // 3R-FAUX-COMPTE-PLEIN-GUIDE: our asks' end is kept in localStorage
        // (it outlives a reload); each test starts with none, as above.
        localStorage.clear();
    });

    afterEach(() => {
        jest.useRealTimers();
        TestBed.resetTestingModule();
    });

    it('notes its start at once and its end, on its account only', async () => {
        const checker = TestBed.inject(LiveChannelChecker);
        const { ask, answer } = asks();
        expect(checker.ownHoldUntil('acc')).toBe(Number.NEGATIVE_INFINITY);

        const done = checker.ownAsk('acc', ask);
        expect(ask).toHaveBeenCalledTimes(1);
        expect(checker.ownHoldUntil('acc')).toBe(T0 + LIVE_SWEEP_OWN_HOLD_MS);
        // Still under way: the hold from now, however long it runs.
        jest.setSystemTime(T0 + 30_000);
        expect(checker.ownHoldUntil('acc')).toBe(
            T0 + 30_000 + LIVE_SWEEP_OWN_HOLD_MS
        );

        jest.setSystemTime(T0 + 40_000);
        answer(true);
        await expect(done).resolves.toBe(true);
        jest.setSystemTime(T0 + 50_000);
        expect(checker.ownHoldUntil('acc')).toBe(
            T0 + 40_000 + LIVE_SWEEP_OWN_HOLD_MS
        );
        expect(checker.ownHoldUntil('other')).toBe(Number.NEGATIVE_INFINITY);
    });

    it('notes its end when it rejects, and passes the rejection on', async () => {
        const checker = TestBed.inject(LiveChannelChecker);
        const cuts: Array<(error: Error) => void> = [];
        const done = checker.ownAsk(
            'acc',
            () =>
                new Promise<boolean>((_resolve, reject) => {
                    cuts.push(reject);
                })
        );
        jest.setSystemTime(T0 + 7_000);
        cuts.shift()?.(new Error('cut'));
        await expect(done).rejects.toThrow('cut');
        jest.setSystemTime(T0 + 9_000);
        expect(checker.ownHoldUntil('acc')).toBe(
            T0 + 7_000 + LIVE_SWEEP_OWN_HOLD_MS
        );

        // One that throws before it even asks is noted the same way.
        await expect(
            checker.ownAsk('acc', () => {
                throw new Error('at once');
            })
        ).rejects.toThrow('at once');
        expect(checker.ownHoldUntil('acc')).toBe(
            T0 + 9_000 + LIVE_SWEEP_OWN_HOLD_MS
        );
    });

    it("counts two asks in a row up to the provider's hold after the last one ends", async () => {
        const checker = TestBed.inject(LiveChannelChecker);
        const { ask, answer } = asks();
        const first = checker.ownAsk('acc', ask);
        const second = checker.ownAsk('acc', ask);
        expect(ask).toHaveBeenCalledTimes(2);

        jest.setSystemTime(T0 + 2_000);
        answer();
        await first;
        jest.setSystemTime(T0 + 3_000);
        // The second still runs.
        expect(checker.ownHoldUntil('acc')).toBe(
            T0 + 3_000 + LIVE_SWEEP_OWN_HOLD_MS
        );

        jest.setSystemTime(T0 + 4_000);
        answer();
        await second;
        jest.setSystemTime(T0 + 10_000);
        expect(checker.ownHoldUntil('acc')).toBe(
            T0 + 4_000 + LIVE_SWEEP_OWN_HOLD_MS
        );
    });

    it('asks nothing while a start is checked on the account, until its last hold goes, and holds no other account', async () => {
        const checker = TestBed.inject(LiveChannelChecker);
        const { ask, answer } = asks();
        const first = checker.holdOff('acc');
        const second = checker.holdOff('acc');

        const held = checker.ownAsk('acc', ask);
        expect(ask).not.toHaveBeenCalled();
        expect(checker.ownHoldUntil('acc')).toBe(Number.NEGATIVE_INFINITY);
        await expect(held).resolves.toBeNull();

        first();
        first(); // A 2nd call does nothing.
        const stillHeld = checker.ownAsk('acc', ask);
        expect(ask).not.toHaveBeenCalled();
        await expect(stillHeld).resolves.toBeNull();

        const elsewhere = checker.ownAsk('other', ask);
        expect(ask).toHaveBeenCalledTimes(1);
        answer(true);
        await expect(elsewhere).resolves.toBe(true);

        second();
        const again = checker.ownAsk('acc', ask);
        expect(ask).toHaveBeenCalledTimes(2);
        expect(checker.ownHoldUntil('acc')).toBe(T0 + LIVE_SWEEP_OWN_HOLD_MS);
        answer(false);
        await expect(again).resolves.toBe(false);
    });

    it('keeps an ask under way when a start comes to be checked, and counts it until it ends', async () => {
        const checker = TestBed.inject(LiveChannelChecker);
        const { ask, answer } = asks();
        const done = checker.ownAsk('acc', ask);
        const release = checker.holdOff('acc');

        jest.setSystemTime(T0 + 6_000);
        expect(checker.ownHoldUntil('acc')).toBe(
            T0 + 6_000 + LIVE_SWEEP_OWN_HOLD_MS
        );
        answer(true);
        await expect(done).resolves.toBe(true);
        expect(checker.ownHoldUntil('acc')).toBe(
            T0 + 6_000 + LIVE_SWEEP_OWN_HOLD_MS
        );
        release();
    });
});
