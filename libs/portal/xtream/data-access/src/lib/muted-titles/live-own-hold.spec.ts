import { LIVE_SWEEP_OWN_HOLD_MS } from './live-muted-sweep';
import {
    LIVE_OWN_ASK_END_STORAGE_PREFIX,
    LiveOwnHolds,
    type LiveOwnAskEndStorage,
} from './live-own-hold';
import { LIVE_MUTED_PROBE_WAIT_MS } from './muted-probe';

/** A storage of its own per test, as `localStorage` is to the app. */
function memoryStorage(): LiveOwnAskEndStorage & {
    readonly values: Map<string, string>;
} {
    const values = new Map<string, string>();
    return {
        values,
        getItem: (key: string): string | null => values.get(key) ?? null,
        setItem: (key: string, value: string): void => {
            values.set(key, value);
        },
        removeItem: (key: string): void => {
            values.delete(key);
        },
    };
}

const T0 = 1_000_000;

describe('LiveOwnHolds — our last ask outlives a reload (3R-FAUX-COMPTE-PLEIN-GUIDE)', () => {
    beforeEach(() => {
        jest.useFakeTimers({ now: T0 });
        localStorage.clear();
    });

    afterEach(() => {
        jest.useRealTimers();
        localStorage.clear();
    });

    it('a page reloaded 60 s after a probe still waits it out: its end + 90 s', async () => {
        const storage = memoryStorage();
        const before = new LiveOwnHolds(storage);
        await before.during('a', async () => {
            jest.setSystemTime(T0 + 20_000);
        });
        jest.setSystemTime(T0 + 80_000);
        // The reload: a new page, nothing in its memory.
        const after = new LiveOwnHolds(storage);
        expect(after.until('a')).toBe(T0 + 20_000 + LIVE_SWEEP_OWN_HOLD_MS);
        // Another account was never asked.
        expect(after.until('b')).toBe(Number.NEGATIVE_INFINITY);
    });

    it('a page reloaded DURING a probe keeps its latest possible end (+25 s), then 90 s', () => {
        const storage = memoryStorage();
        const before = new LiveOwnHolds(storage);
        // The ask never ends in this page: the reload came first.
        void before.during('a', () => new Promise<void>(() => undefined));
        jest.setSystemTime(T0 + 5_000);
        const after = new LiveOwnHolds(storage);
        expect(after.until('a')).toBe(
            T0 + LIVE_MUTED_PROBE_WAIT_MS + LIVE_SWEEP_OWN_HOLD_MS
        );
    });

    it('the app, restarted: the default keeps it in localStorage', async () => {
        const before = new LiveOwnHolds();
        await before.during('a', async () => undefined);
        expect(
            localStorage.getItem(`${LIVE_OWN_ASK_END_STORAGE_PREFIX}a`)
        ).toBe(String(T0));
        jest.setSystemTime(T0 + 30_000);
        expect(new LiveOwnHolds().until('a')).toBe(T0 + LIVE_SWEEP_OWN_HOLD_MS);
    });

    it('an end the provider no longer counts is dropped: never asked, as before', async () => {
        const storage = memoryStorage();
        await new LiveOwnHolds(storage).during('a', async () => undefined);
        jest.setSystemTime(T0 + LIVE_SWEEP_OWN_HOLD_MS);
        expect(new LiveOwnHolds(storage).until('a')).toBe(
            Number.NEGATIVE_INFINITY
        );
        expect(storage.values.size).toBe(0);
    });

    it('in the same page nothing changes: under way now + 90 s, then its end + 90 s', async () => {
        const storage = memoryStorage();
        const holds = new LiveOwnHolds(storage);
        let finish = (): void => undefined;
        const asked = holds.during(
            'a',
            () => new Promise<void>((resolve) => (finish = resolve))
        );
        jest.setSystemTime(T0 + 3_000);
        expect(holds.until('a')).toBe(T0 + 3_000 + LIVE_SWEEP_OWN_HOLD_MS);
        jest.setSystemTime(T0 + 7_000);
        finish();
        await asked;
        jest.setSystemTime(T0 + 9_000);
        expect(holds.until('a')).toBe(T0 + 7_000 + LIVE_SWEEP_OWN_HOLD_MS);
        // Its real end replaced the latest possible one.
        expect(storage.values.get(`${LIVE_OWN_ASK_END_STORAGE_PREFIX}a`)).toBe(
            String(T0 + 7_000)
        );
    });

    it('two asks at once: the end kept is the last one to finish', async () => {
        const storage = memoryStorage();
        const holds = new LiveOwnHolds(storage);
        let finishFirst = (): void => undefined;
        let finishSecond = (): void => undefined;
        const first = holds.during(
            'a',
            () => new Promise<void>((resolve) => (finishFirst = resolve))
        );
        jest.setSystemTime(T0 + 2_000);
        const second = holds.during(
            'a',
            () => new Promise<void>((resolve) => (finishSecond = resolve))
        );
        jest.setSystemTime(T0 + 4_000);
        finishFirst();
        await first;
        // The second still runs: its latest possible end stays kept.
        expect(storage.values.get(`${LIVE_OWN_ASK_END_STORAGE_PREFIX}a`)).toBe(
            String(T0 + 2_000 + LIVE_MUTED_PROBE_WAIT_MS)
        );
        jest.setSystemTime(T0 + 6_000);
        finishSecond();
        await second;
        jest.setSystemTime(T0 + 10_000);
        expect(new LiveOwnHolds(storage).until('a')).toBe(
            T0 + 6_000 + LIVE_SWEEP_OWN_HOLD_MS
        );
    });

    it('no storage, or one that refuses: the page alone, as before, and nothing thrown', async () => {
        await new LiveOwnHolds(null).during('a', async () => undefined);
        expect(new LiveOwnHolds(null).until('a')).toBe(
            Number.NEGATIVE_INFINITY
        );
        const refusing: LiveOwnAskEndStorage = {
            getItem: () => {
                throw new Error('refused');
            },
            setItem: () => {
                throw new Error('full');
            },
            removeItem: () => undefined,
        };
        const holds = new LiveOwnHolds(refusing);
        await expect(holds.during('a', async () => 'asked')).resolves.toBe(
            'asked'
        );
        expect(holds.until('a')).toBe(T0 + LIVE_SWEEP_OWN_HOLD_MS);
        expect(new LiveOwnHolds(refusing).until('a')).toBe(
            Number.NEGATIVE_INFINITY
        );
    });
});
