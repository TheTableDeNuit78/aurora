import {
    LIVE_ASKED_STORAGE_PREFIX,
    LIVE_SWEEP_FIRST_DELAY_MS,
    LIVE_SWEEP_FRESH_MS,
    LIVE_SWEEP_OWN_HOLD_MS,
    LIVE_SWEEP_ROOM_RECHECK_MS,
    LiveMutedSweep,
    LIVE_ASKED_WRITE_MS,
    MAX_LIVE_ASKED,
    dateLiveAsked,
    liveSweepFirst,
    liveSweepNextDue,
    liveSweepOrder,
    readLiveAskedAt,
    stampLiveAsked,
    type LiveMutedSweepPage,
    type LiveSweepCandidates,
} from './live-muted-sweep';

const none: LiveSweepCandidates = { visible: [], extras: [] };
const MIN = 60_000;

describe('liveSweepOrder (R4, C212 a)', () => {
    it('asks the tiles on screen first, then the recent and favourite channels, each once', () => {
        expect(
            liveSweepOrder(
                { visible: [5, 6], extras: [9, 5, 1, 6, 2, 9] },
                new Set(),
                new Map(),
                0
            )
        ).toEqual([5, 6, 9, 1, 2]);
    });

    it('leaves the muted channels to the minute recheck', () => {
        expect(
            liveSweepOrder(
                { visible: [1, 2], extras: [3] },
                new Set([2, 3]),
                new Map(),
                0
            )
        ).toEqual([1]);
    });

    it('asks again only an answer 30 minutes old', () => {
        const now = 100 * MIN;
        const asked = new Map([
            [1, now - LIVE_SWEEP_FRESH_MS],
            [2, now - LIVE_SWEEP_FRESH_MS + 1],
        ]);
        expect(
            liveSweepOrder(
                { ...none, visible: [1, 2, 3] },
                new Set(),
                asked,
                now
            )
        ).toEqual([1, 3]);
    });

    it('3R-T1 and C239 b: the screen, the screen that follows it, then his recent and favourite ones — nothing else', () => {
        const candidates: LiveSweepCandidates = {
            visible: [1],
            ahead: [2, 1, 4],
            extras: [3, 2, 5],
        };
        expect(liveSweepOrder(candidates, new Set([5]), new Map(), 0)).toEqual([
            1, 2, 4, 3,
        ]);
        expect(
            liveSweepFirst(candidates, new Set(), new Map([[1, 0]]), 1)
        ).toBe(2);
        expect(
            liveSweepFirst({ ...none, extras: [9] }, new Set([9]), new Map(), 0)
        ).toBeUndefined();
    });

    it('drops what is not a channel id', () => {
        expect(
            liveSweepOrder(
                { ...none, visible: [0, -1, 1.5, Number.NaN, 4] },
                new Set(),
                new Map(),
                0
            )
        ).toEqual([4]);
    });
});

describe('liveSweepNextDue', () => {
    it('is when the oldest answer of the page turns 30 minutes old', () => {
        expect(
            liveSweepNextDue(
                { ...none, visible: [1, 2], extras: [3] },
                new Set([3]),
                new Map([
                    [1, 10 * MIN],
                    [2, 4 * MIN],
                    [3, 0],
                ])
            )
        ).toBe(4 * MIN + LIVE_SWEEP_FRESH_MS);
        expect(liveSweepNextDue(none, new Set(), new Map())).toBeNull();
    });
});

describe('the dates kept per account', () => {
    beforeEach(() => localStorage.clear());

    it('reads back what was stamped, for that account only', () => {
        const asked = readLiveAskedAt('a');
        stampLiveAsked(asked, 'a', 7, 1234);
        expect([...readLiveAskedAt('a')]).toEqual([[7, 1234]]);
        expect(readLiveAskedAt('b').size).toBe(0);
    });

    it('keeps the newest past its limit', () => {
        const asked = new Map<number, number>();
        for (let id = 1; id <= 7; id++) dateLiveAsked(asked, id, id, 5);
        expect([...asked.keys()]).toEqual([3, 4, 5, 6, 7]);
        stampLiveAsked(asked, 'a', 8, 8);
        expect(readLiveAskedAt('a').get(8)).toBe(8);
    });

    it('3R-T1 (2): every channel of « Tout » keeps its date (21 801 on his account)', () => {
        expect(MAX_LIVE_ASKED).toBeGreaterThanOrEqual(21_801);
        const asked = new Map<number, number>();
        for (let id = 1; id <= 21_801; id++) dateLiveAsked(asked, id, id);
        expect(asked.size).toBe(21_801);
    });

    it('takes an unreadable entry for none', () => {
        localStorage.setItem(`${LIVE_ASKED_STORAGE_PREFIX}a`, '{oops');
        expect(readLiveAskedAt('a').size).toBe(0);
        localStorage.setItem(
            `${LIVE_ASKED_STORAGE_PREFIX}a`,
            JSON.stringify([[1, 5], ['x', 2], [2], [3, 'y']])
        );
        expect([...readLiveAskedAt('a')]).toEqual([[1, 5]]);
    });
});

describe('LiveMutedSweep', () => {
    let candidates: LiveSweepCandidates;
    let muted: Set<number>;
    let idle: boolean;
    let room: boolean;
    let account: string | null;
    let asked: number[];
    let roomReads: number;
    let roomReadAt: number[];
    let signals: AbortSignal[];

    const page = (): LiveMutedSweepPage => ({
        playlistId: () => account,
        candidates: () => candidates,
        muted: () => muted,
        idle: () => idle,
        hasRoom: async () => {
            roomReads++;
            roomReadAt.push(Date.now());
            return room;
        },
        probe: async (_playlist, channelId, signal) => {
            asked.push(channelId);
            signals.push(signal);
            // The 4 KB probe takes a moment.
            await new Promise((resolve) => setTimeout(resolve, 100));
        },
    });
    const create = (firstDelayMs = 0, retryMs?: number | (() => number)) =>
        new LiveMutedSweep(page(), {
            now: () => Date.now(),
            pauseMs: 250,
            firstDelayMs,
            retryMs,
        });
    /**
     * Lets the timers and the promises between them run, in one go: the fake
     * clock moves the date with it, and settles the promises after each
     * timer (a step loop took jest's 5 s for half an hour).
     */
    async function pass(ms: number) {
        await jest.advanceTimersByTimeAsync(ms);
    }

    beforeEach(() => {
        jest.useFakeTimers({ now: 1_000 * MIN });
        localStorage.clear();
        candidates = { visible: [1, 2], extras: [3, 4, 5] };
        muted = new Set();
        idle = true;
        room = true;
        account = 'a';
        asked = [];
        roomReads = 0;
        roomReadAt = [];
        signals = [];
    });
    afterEach(() => jest.useRealTimers());

    it('3R-T1 (4): a playback that starts cuts the ask under way; its channel stays due', async () => {
        const sweep = create();
        sweep.poke();
        await pass(50);
        sweep.interrupt();
        expect(signals[0].aborted).toBe(true);
        await pass(5_000);
        // Stopped there, the channel undated, asked first at the next round.
        expect(asked).toEqual([1]);
        expect(sweep.askedAt('a').has(1)).toBe(false);
        await pass(MIN);
        expect(asked).toEqual([1, 1, 2, 3, 4, 5]);
        sweep.dispose();
    });

    it('3R-T1 (1): a stopped round comes back when the page says, read each time', async () => {
        let retry = 3_000;
        const sweep = create(0, () => retry);
        sweep.poke();
        await pass(120);
        idle = false;
        await pass(400);
        idle = true;
        await pass(3_000);
        expect(asked.length).toBeGreaterThan(1);
        retry = MIN;
        idle = false;
        const before = asked.length;
        sweep.poke();
        await pass(500);
        idle = true;
        await pass(30_000);
        expect(asked.length).toBe(before);
        sweep.dispose();
    });

    it('3R-T1 (2): the dates are written once for many channels, and when the sweep goes', async () => {
        const sweep = create();
        sweep.poke();
        await pass(400);
        expect(readLiveAskedAt('a').size).toBe(0);
        await pass(LIVE_ASKED_WRITE_MS);
        expect(readLiveAskedAt('a').size).toBeGreaterThan(0);
        sweep.dispose();
        expect([...readLiveAskedAt('a').keys()].sort()).toEqual(
            [...sweep.askedAt('a').keys()].sort()
        );
    });

    it('3R-T1: dates written by someone else are taken as they are — a channel dated back is due again', async () => {
        const sweep = create();
        const key = `${LIVE_ASKED_STORAGE_PREFIX}a`;
        sweep.poke();
        await pass(5_000 + LIVE_ASKED_WRITE_MS);
        expect(asked).toEqual([1, 2, 3, 4, 5]);
        // A test dates channel 1 as if asked 31 minutes ago (the e2e do).
        const now = Date.now();
        localStorage.setItem(
            key,
            JSON.stringify([
                [2, now],
                [3, now],
                [4, now],
                [5, now],
                [1, now - 31 * MIN],
            ])
        );
        sweep.poke();
        await pass(1_000);
        expect(asked).toEqual([1, 2, 3, 4, 5, 1]);
        sweep.dispose();
    });

    it('3R-T1: the dates changed here and not written yet go back on what someone else wrote', async () => {
        const sweep = create();
        const key = `${LIVE_ASKED_STORAGE_PREFIX}a`;
        candidates = { visible: [1], extras: [] };
        sweep.poke();
        await pass(1_000);
        expect(asked).toEqual([1]);
        // Before the batch is written, a fixture writes its own list.
        localStorage.setItem(key, JSON.stringify([[7, Date.now()]]));
        candidates = { visible: [7, 8, 1], extras: [] };
        sweep.poke();
        await pass(1_000 + LIVE_ASKED_WRITE_MS);
        expect(asked).toEqual([1, 8]);
        expect([...readLiveAskedAt('a').keys()].sort()).toEqual([1, 7, 8]);
        sweep.dispose();
    });

    it('asks the page one channel at a time, in its order, then nothing more for 30 minutes', async () => {
        const sweep = create();
        sweep.poke();
        await pass(5_000);
        expect(asked).toEqual([1, 2, 3, 4, 5]);
        await pass(10 * MIN);
        expect(asked).toHaveLength(5);
        sweep.dispose();
    });

    it('waits for the page to settle before its first round, never after', async () => {
        const sweep = create(LIVE_SWEEP_FIRST_DELAY_MS);
        sweep.poke();
        await pass(LIVE_SWEEP_FIRST_DELAY_MS - 100);
        sweep.poke();
        await pass(50);
        expect(asked).toEqual([]);
        await pass(5_000);
        expect(asked).toEqual([1, 2, 3, 4, 5]);
        // A tile newly on screen afterwards is asked at once.
        candidates = { ...candidates, visible: [7, 1, 2] };
        sweep.poke();
        await pass(150);
        expect(asked).toEqual([1, 2, 3, 4, 5, 7]);
        sweep.dispose();
    });

    it('asks each channel again once its answer is 30 minutes old, while the page stays', async () => {
        const sweep = create();
        sweep.poke();
        await pass(5_000);
        await pass(LIVE_SWEEP_FRESH_MS);
        expect(asked).toEqual([1, 2, 3, 4, 5, 1, 2, 3, 4, 5]);
        sweep.dispose();
    });

    it('asks nothing on a new visit within 30 minutes, the dates kept for the account', async () => {
        const first = create();
        first.poke();
        await pass(5_000);
        first.dispose();
        await pass(5 * MIN);
        const again = create();
        again.poke();
        await pass(5_000);
        expect(asked).toHaveLength(5);
        again.dispose();
    });

    it('stops as soon as something plays, and tries again a minute later', async () => {
        const sweep = create();
        sweep.poke();
        await pass(120);
        idle = false;
        await pass(5_000);
        expect(asked).toEqual([1]);
        idle = true;
        await pass(MIN);
        expect(asked).toEqual([1, 2, 3, 4, 5]);
        sweep.dispose();
    });

    it('keeps due a channel whose ask a playback interrupted: asked first a minute later', async () => {
        const sweep = create();
        sweep.poke();
        // The playback starts during channel 1's ask (it takes 100 ms).
        await pass(50);
        idle = false;
        await pass(5_000);
        expect(asked).toEqual([1]);
        expect(sweep.askedAt('a').has(1)).toBe(false);
        idle = true;
        await pass(MIN);
        expect(asked).toEqual([1, 1, 2, 3, 4, 5]);
        sweep.dispose();
    });

    it('asks nothing without a free place, and reads the place again every 10 channels', async () => {
        room = false;
        const sweep = create();
        sweep.poke();
        await pass(5_000);
        expect(asked).toEqual([]);
        expect(roomReads).toBe(1);

        room = true;
        candidates = {
            visible: Array.from({ length: 25 }, (_, i) => i + 1),
            extras: [],
        };
        await pass(MIN + 20_000);
        expect(asked).toHaveLength(25);
        // Once at 0, then before the 11th and the 21st channel.
        expect(roomReads).toBe(1 + 3);
        sweep.dispose();
    });

    it('3R-T1-place: a place its own last probe still holds is read again every 2 s, not a minute lost', async () => {
        candidates = {
            visible: Array.from({ length: 25 }, (_, i) => i + 1),
            extras: [],
        };
        const sweep = create();
        sweep.poke();
        // 10 channels (100 ms each, 250 ms between): the 11th waits for a read.
        await pass(3_400);
        expect(asked).toHaveLength(10);
        // The provider still counts our 10th probe (C242 a: 7 reads in 49).
        room = false;
        await pass(3_000);
        // Read at once, then 2 s later: nothing asked while it is taken.
        expect(asked).toHaveLength(10);
        expect(roomReads).toBe(3);
        expect(roomReadAt[2] - roomReadAt[1]).toBe(LIVE_SWEEP_ROOM_RECHECK_MS);
        room = true;
        await pass(10_000);
        // Free 4 s later: the round goes on, not 60 s later.
        expect(asked).toHaveLength(25);
        expect(roomReads).toBe(5);
        sweep.dispose();
    });

    it('3R-T1-place: somebody else on the place past our hold stops the round, nothing asked meanwhile', async () => {
        candidates = {
            visible: Array.from({ length: 25 }, (_, i) => i + 1),
            extras: [],
        };
        const sweep = create();
        sweep.poke();
        await pass(3_400);
        expect(asked).toHaveLength(10);
        room = false;
        const from = Date.now();
        await pass(LIVE_SWEEP_OWN_HOLD_MS + 5_000);
        expect(asked).toHaveLength(10);
        // Read every 2 s until our last probe is the hold old, then no more.
        const reads = roomReadAt.slice(1);
        expect(reads.length).toBeLessThanOrEqual(
            Math.ceil(LIVE_SWEEP_OWN_HOLD_MS / LIVE_SWEEP_ROOM_RECHECK_MS) + 1
        );
        expect(reads[reads.length - 1] - from).toBeLessThanOrEqual(
            LIVE_SWEEP_OWN_HOLD_MS
        );
        // Stopped: tried again a minute later, as before.
        room = true;
        await pass(MIN + 10_000);
        expect(asked).toHaveLength(25);
        sweep.dispose();
    });

    it("3R-T1-place: a place taken with no probe of ours within the provider's hold stops the round at the first read", async () => {
        room = false;
        const sweep = create();
        sweep.poke();
        await pass(20_000);
        expect(asked).toEqual([]);
        expect(roomReads).toBe(1);
        sweep.dispose();
    });

    it('3R-T1-place: a playback during the wait stops it, nothing asked', async () => {
        candidates = {
            visible: Array.from({ length: 25 }, (_, i) => i + 1),
            extras: [],
        };
        const sweep = create();
        sweep.poke();
        await pass(3_400);
        room = false;
        await pass(1_000);
        idle = false;
        room = true;
        await pass(5_000);
        expect(asked).toHaveLength(10);
        expect(roomReads).toBe(2);
        sweep.dispose();
    });

    it('skips the channels muted meanwhile and the tiles newly on screen come first', async () => {
        const sweep = create();
        sweep.poke();
        await pass(120);
        muted.add(3);
        candidates = { visible: [9, 2], extras: [3, 4, 5] };
        sweep.poke();
        await pass(5_000);
        expect(asked).toEqual([1, 9, 2, 4, 5]);
        sweep.dispose();
    });

    it('stops with its page, and with another account', async () => {
        const sweep = create();
        sweep.poke();
        await pass(120);
        account = 'b';
        await pass(5_000);
        expect(asked).toEqual([1]);
        sweep.dispose();
        sweep.poke();
        await pass(5_000);
        expect(asked).toEqual([1]);
    });

    it('dates a channel whose picture came: not asked for 30 minutes', async () => {
        const sweep = create();
        sweep.answered('a', 2);
        sweep.poke();
        await pass(5_000);
        expect(asked).toEqual([1, 3, 4, 5]);
        sweep.dispose();
    });
});
