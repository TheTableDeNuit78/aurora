import { TestBed } from '@angular/core/testing';
import { EpgSourceSettingsService } from '@iptvnator/services';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { EMPTY } from 'rxjs';
import { XtreamGuideScheduleCache } from './xtream-guide-schedule-cache';
import { XtreamGuideScheduleMemory } from './xtream-guide-schedule-memory';

function deferredSchedules() {
    const finish: Array<(programs: EpgProgram[]) => void> = [];
    const pending = jest.fn<
        Promise<EpgProgram[]>,
        [{ signal: AbortSignal; sessionId?: string }]
    >(() => new Promise((resolve) => finish.push(resolve)));
    return { pending, finish };
}

describe('XtreamGuideScheduleCache', () => {
    afterEach(() => jest.useRealTimers());

    it('reuses an empty schedule briefly and requests it again after expiry', async () => {
        const cache = new XtreamGuideScheduleCache(jest.fn());
        const clock = jest.spyOn(Date, 'now').mockReturnValue(0);
        const fetch = jest.fn(async () => []);
        try {
            await cache.load('1', () => undefined, fetch);
            clock.mockReturnValue(60_000);
            await cache.load('1', () => undefined, fetch);
            expect(fetch).toHaveBeenCalledTimes(1);
            clock.mockReturnValue(300_000);
            expect(cache.peek('1')).toBeUndefined();
            expect(cache.last('1')).toEqual([]);
            await cache.load('1', () => undefined, fetch);
            expect(fetch).toHaveBeenCalledTimes(2);
        } finally {
            clock.mockRestore();
        }
    });
    it('coalesces duplicate requests and limits provider work to two slots', async () => {
        const cache = new XtreamGuideScheduleCache(jest.fn());
        const finish: Array<(programs: EpgProgram[]) => void> = [];
        let onThirdStart!: () => void;
        const thirdStarted = new Promise<void>(
            (resolve) => (onThirdStart = resolve)
        );
        const fetch = jest.fn(
            () =>
                new Promise<EpgProgram[]>((resolve) => {
                    finish.push(resolve);
                    if (finish.length === 3) onThirdStart();
                })
        );
        const current = () => undefined;
        const first = cache.load('1', current, fetch);
        const duplicate = cache.load('1', current, fetch);
        const second = cache.load('2', current, fetch);
        const third = cache.load('3', current, fetch);
        expect(fetch).toHaveBeenCalledTimes(2);
        finish[0]([]);
        expect(await first).toEqual([]);
        expect(await duplicate).toEqual([]);
        expect(fetch).toHaveBeenCalledTimes(2);
        await thirdStarted;
        expect(fetch).toHaveBeenCalledTimes(3);
        finish[1]([]);
        finish[2]([]);
        await Promise.all([second, third]);
    });

    it('waits between two provider reads, never after one the imported guide answered', async () => {
        jest.useFakeTimers();
        const settle = () => jest.advanceTimersByTimeAsync(0);
        const ids = Array.from({ length: 12 }, (_, index) => String(index));
        const read = (local: boolean) => {
            const cache = new XtreamGuideScheduleCache(jest.fn());
            const fetch = jest.fn(async (options: { unpaced: () => void }) => {
                if (local) options.unpaced();
                return [];
            });
            void Promise.all(
                ids.map((id) => cache.load(id, () => undefined, fetch))
            );
            return fetch;
        };

        const imported = read(true);
        await settle();
        expect(imported).toHaveBeenCalledTimes(12);

        const provider = read(false);
        await settle();
        expect(provider).toHaveBeenCalledTimes(2);
        await jest.advanceTimersByTimeAsync(200);
        expect(provider).toHaveBeenCalledTimes(4);
        await jest.advanceTimersByTimeAsync(1000);
        expect(provider).toHaveBeenCalledTimes(12);
    });

    it('cancels all consumers on clear but keeps slots for their unsettled transports', async () => {
        jest.useFakeTimers();
        const cancelTransport = jest.fn();
        const cache = new XtreamGuideScheduleCache(cancelTransport);
        const { pending, finish } = deferredSchedules();
        const current = () => undefined;
        const first = cache.load('1', current, pending);
        const second = cache.load('2', current, pending);
        const queued = cache.load('3', current, pending);
        const oldResults = Promise.allSettled([first, second, queued]);
        expect(pending).toHaveBeenCalledTimes(2);
        const oldRequest = pending.mock.calls[0][0];

        cache.clear();
        expect(oldRequest.signal.aborted).toBe(true);
        expect(cancelTransport).toHaveBeenCalledWith(oldRequest.sessionId);
        expect(await oldResults).toEqual(
            Array.from({ length: 3 }, () =>
                expect.objectContaining({
                    status: 'rejected',
                    reason: expect.objectContaining({ name: 'AbortError' }),
                })
            )
        );
        expect(pending).toHaveBeenCalledTimes(2);
        const fresh = jest.fn(async () => []);
        const newSession = cache.load('1', current, fresh);
        await jest.advanceTimersByTimeAsync(250);
        expect(fresh).not.toHaveBeenCalled();
        finish[0]([]);
        await jest.advanceTimersByTimeAsync(250);
        await expect(newSession).resolves.toEqual([]);
        expect(fresh).toHaveBeenCalledTimes(1);
        finish[1]([]);
    });

    it('keeps what it read when stopped, and forgets it when cleared', async () => {
        const cache = new XtreamGuideScheduleCache<string>(
            jest.fn(),
            (value) => value !== 'empty'
        );
        const load = async () => {
            const asked: string[] = [];
            for (const id of ['full', 'empty'])
                await cache.load(
                    id,
                    () => undefined,
                    async ({ unpaced }) => {
                        unpaced();
                        asked.push(id);
                        return id;
                    }
                );
            return asked;
        };
        const last = () => ['full', 'empty'].map((id) => cache.last(id));
        const first = await load();
        const again = await load();
        cache.stop();
        const knownAfterStop = last();
        const afterStop = await load();
        cache.clear();
        const knownAfterClear = last();
        const afterClear = await load();

        expect(first).toEqual(['full', 'empty']);
        expect(again).toEqual([]);
        expect(knownAfterStop).toEqual(['full', 'empty']);
        expect(afterStop).toEqual(['empty']);
        expect(knownAfterClear).toEqual([undefined, undefined]);
        expect(afterClear).toEqual(['full', 'empty']);
    });

    it('holds 256 schedules, and every channel left empty beside them: a second scan skips those', async () => {
        const cache = new XtreamGuideScheduleCache<number>(
            jest.fn(),
            (id) => id % 2 === 1
        );
        const asked: number[] = [];
        const scan = async () => {
            asked.length = 0;
            for (let id = 0; id < 600; id++)
                await cache.load(
                    String(id),
                    () => undefined,
                    async ({ unpaced }) => {
                        unpaced();
                        asked.push(id);
                        return id;
                    }
                );
        };
        await scan();
        expect(asked).toHaveLength(600);
        // 300 are worth keeping: the 44 oldest left, 87 the last of them.
        expect(cache.peek('87')).toBeUndefined();
        expect(cache.peek('89')).toBe(89);

        await scan();
        expect(asked.filter((id) => id % 2 === 0)).toEqual([]);
    });

    it('serves again only what comes from the same account, guides and catalogue, and the last 64 once Direct is closed', async () => {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: EpgSourceSettingsService,
                    useValue: { imported$: EMPTY, edited$: EMPTY },
                },
            ],
        });
        const memory = TestBed.inject(XtreamGuideScheduleMemory);
        const account = { id: 'synthetic-portal' };
        const catalogue = [{ xtream_id: 101 }];
        const origin = [account, 0, false, catalogue];
        const read = async (count: number) => {
            memory.readFrom([...origin]);
            for (let id = 1; id <= count; id++)
                await memory.cache.load(
                    String(id),
                    () => undefined,
                    async ({ unpaced }) => {
                        unpaced();
                        return { items: [], programs: [] };
                    }
                );
        };
        const known = (...ids: number[]) =>
            ids.map((id) => !!memory.cache.last(String(id)));

        for (const other of [
            [{ ...account }, 0, false, catalogue],
            [account, 1, false, catalogue],
            [account, 0, true, catalogue],
            [account, 0, false, [...catalogue]],
        ]) {
            await read(1);
            memory.readFrom([...origin]);
            expect([memory.isFrom([...origin]), ...known(1)]).toEqual([
                true,
                true,
            ]);
            expect(memory.isFrom(other)).toBe(false);
            memory.readFrom(other);
            expect(known(1)).toEqual([false]);
        }

        await read(70);
        memory.leave();
        memory.leave();
        expect(known(6, 7, 70)).toEqual([false, true, true]);
    });

    it('aborts transport after the last consumer leaves and frees the slot on settlement', async () => {
        jest.useFakeTimers();
        const cancelTransport = jest.fn();
        const cache = new XtreamGuideScheduleCache(cancelTransport);
        const { pending, finish } = deferredSchedules();
        const viewport = new AbortController();
        const search = new AbortController();
        const current = () => undefined;
        const viewportResult = expect(
            cache.load('1', current, pending, viewport.signal)
        ).rejects.toMatchObject({ name: 'AbortError' });
        const searchResult = expect(
            cache.load('1', current, pending, search.signal)
        ).rejects.toMatchObject({ name: 'AbortError' });
        const otherResult = expect(
            cache.load('2', current, pending)
        ).rejects.toMatchObject({ name: 'AbortError' });
        const fresh = jest.fn(async () => []);
        const queued = cache.load('3', current, fresh);
        const shared = pending.mock.calls[0][0];
        expect(pending).toHaveBeenCalledTimes(2);

        viewport.abort();
        await viewportResult;
        expect(shared.signal.aborted).toBe(false);
        expect(fresh).not.toHaveBeenCalled();

        search.abort();
        await searchResult;
        expect(shared.signal.aborted).toBe(true);
        expect(cancelTransport).toHaveBeenCalledWith(shared.sessionId);
        await jest.advanceTimersByTimeAsync(250);
        expect(fresh).not.toHaveBeenCalled();
        finish[0]([]);
        await jest.advanceTimersByTimeAsync(250);
        await expect(queued).resolves.toEqual([]);
        cache.clear();
        await otherResult;
        finish[1]([]);
    });
});
