import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import {
    FavoritesService,
    XtreamApiService,
    XtreamFullEpgService,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    EpgSourceSettingsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { EpgItem, EpgProgram } from '@iptvnator/shared/interfaces';
import { EMPTY, of } from 'rxjs';
import { eachRowItsLine } from './live-lines.test-fixture';
import { XtreamEpgGuideSourceService } from './xtream-epg-guide-source.service';
import { XtreamGuideScheduleCache } from './xtream-guide-schedule-cache';
import { XtreamGuideScheduleMemory } from './xtream-guide-schedule-memory';
import { XtreamLiveChannelNavigationService } from './xtream-live-channel-navigation.service';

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

            // Foreseen, it is shown and asked all the same: never in place of
            // a recent answer, nor of its own once it came, however old.
            const guess = [{ title: 'Foreseen' } as EpgProgram];
            const ids = ['1', '2', '3', '4'];
            const last = () => ids.map((id) => cache.last(id));
            cache.foresee(ids, new Map(ids.map((id) => [id, guess])));
            expect(last()).toEqual([[], guess, guess, guess]);
            expect([cache.peek('2'), cache.expiresAt('2')]).toEqual([
                undefined,
                0,
            ]);
            await cache.load('2', () => undefined, fetch);
            expect(fetch).toHaveBeenCalledTimes(3);
            clock.mockReturnValue(900_000);
            expect(last()).toEqual([[], [], guess, guess]);
            // Those still wanted stay, the others go.
            cache.foresee(['3', '5'], new Map());
            expect(last()).toEqual([[], [], guess, undefined]);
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

        // 5-GUIDE-ARRET-LIGNES-CACHEES-D-ABORD-F5: the guide's rows take their
        // turns in the order wanted since, at the same pace; what else waits
        // keeps its own, and joins a row read before it. One given up is not
        // read, nor is one ordered that does not wait.
        const cache = new XtreamGuideScheduleCache<string>(jest.fn());
        const asked: string[] = [];
        const load = (id: string, isRow: boolean, consumer?: AbortSignal) =>
            cache.load(
                id,
                () => undefined,
                async () => {
                    asked.push(id);
                    return id;
                },
                consumer,
                isRow
            );
        const gone = new AbortController();
        const answers = Promise.allSettled([
            ...ids.map((id) =>
                load(id, id !== '5', id === '9' ? gone.signal : undefined)
            ),
            load('3', false),
        ]);
        cache.orderRows(['8', '9', '10', '0', 'unknown']);
        gone.abort();
        await settle();
        expect(asked).toEqual(['0', '1']);
        await jest.advanceTimersByTimeAsync(200);
        expect(asked).toEqual(['0', '1', '8', '10']);
        await jest.advanceTimersByTimeAsync(800);
        expect(asked.slice(4)).toEqual(['5', '2', '3', '4', '6', '7', '11']);
        expect(
            (await answers).map((answer) =>
                answer.status === 'fulfilled' ? answer.value : null
            )
        ).toEqual([...ids.map((id) => (id === '9' ? null : id)), '3']);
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

        // 5-GUIDE-DEFILE-LIGNES-DU-PC-ATTENDENT-F5: as many foreseen, the
        // guide scrolled through every channel; one read again is recent.
        const foresee = (id: number) =>
            cache.foresee([String(id)], new Map([[String(id), id]]), true);
        const last = (...ids: number[]) =>
            ids.map((id) => cache.last(String(id)));
        for (let id = 1000; id < 1300; id++) foresee(id);
        expect(last(1043, 1044)).toEqual([undefined, 1044]);
        foresee(1044);
        foresee(1300);
        expect(last(1044, 1045)).toEqual([1044, undefined]);
        cache.keepLast(64);
        expect(last(1237, 1238, 1044)).toEqual([undefined, 1238, 1044]);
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

    it('opens the guide on what this PC has of the rows around the channel, read before, the provider never asked for it', async () => {
        const rows = Array.from({ length: 60 }, (_, index) => ({
            id: index,
            xtream_id: 1000 + index,
            category_id: 8,
            title: `Synthetic Row ${1000 + index}`,
            epg_channel_id: `guide.${1000 + index}`,
        }));
        const ids = rows.map(({ xtream_id }) => xtream_id);
        const liveStreams = signal(rows);
        const category = signal(8);
        // Idea 44: 1031 shows the guide of its sister.
        // As in the store, a line follows the channel open.
        const opened = signal(1030);
        const lines = eachRowItsLine({
            linesOf: (list) => {
                opened();
                return list;
            },
            guideLenderOf: (row) => (row.xtream_id === 1031 ? rows[30] : null),
        });
        const linesOf = jest.spyOn(lines, 'linesOf');
        const schedulesHere = jest.fn<
            Promise<ReadonlyMap<number, EpgItem[]>>,
            Parameters<XtreamFullEpgService['schedulesHere']>
        >(async () => new Map());
        const load = jest.fn<
            Promise<EpgItem[]>,
            Parameters<XtreamFullEpgService['load']>
        >(async (_playlist, _id, _guideId, options) => {
            options?.unpaced?.();
            return [];
        });
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                XtreamEpgGuideSourceService,
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: signal({ id: 'synthetic-portal' }),
                        selectedContentType: signal('live'),
                        selectedCategoryId: category,
                        getCategoriesBySelectedType: signal([
                            {
                                id: 8,
                                category_id: '8',
                                xtream_id: 80,
                                category_name: 'Synthetic Group',
                            },
                        ]),
                        liveStreams,
                        liveLines: signal(lines),
                    },
                },
                {
                    provide: XtreamLiveChannelNavigationService,
                    useValue: { sortMode: signal('server') },
                },
                {
                    provide: EpgSourceSettingsService,
                    useValue: {
                        revision: signal(0),
                        imported$: EMPTY,
                        edited$: EMPTY,
                    },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        supportsXtreamSqliteDataSource: true,
                        supportsEpgGuide: true,
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: { resolvedEpgOffsetMinutes: signal(120) },
                },
                {
                    provide: XtreamFullEpgService,
                    useValue: { schedulesHere, load, answeredHere: () => null },
                },
                {
                    provide: XtreamApiService,
                    useValue: { cancelSession: jest.fn() },
                },
                {
                    provide: FavoritesService,
                    useValue: { getFavorites: () => of([]) },
                },
            ],
        });
        const service = TestBed.inject(XtreamEpgGuideSourceService);
        // The provider's clock, two hours behind the one shown.
        const behind = 7_200;
        const now = Math.floor(Date.now() / 1000) - behind;
        // Today as it is shown, from midnight to midnight.
        const [fromMs, toMs, end] = [0, 24, 48].map(
            (hour) => new Date().setHours(hour, 0, 0, 0) - behind * 1000
        );
        const tomorrow = { fromMs: toMs, toMs: end };
        const hours = {
            fromMs: Math.max(fromMs, (now - 60) * 1000),
            toMs: Math.min(toMs, (now + 60) * 1000),
        };
        const onNow = {
            title: 'Known here',
            description: '',
            start: new Date(hours.fromMs).toISOString(),
            stop: new Date(tomorrow.fromMs + 60_000).toISOString(),
            start_timestamp: String(now - 60),
            stop_timestamp: String(tomorrow.fromMs / 1000 + 60),
        } as EpgItem;
        const here = new Map([[1030, [onNow]]]);
        const asked = () =>
            schedulesHere.mock.calls.map(([channels]) =>
                channels.map(({ streamId }) => streamId)
            );
        const drawn = () =>
            ['1030', '1031'].map((id) =>
                service.knownPrograms(id, hours)?.map(({ title }) => title)
            );

        // Never opened yet: a closed guide keeps the rows it had, none here.
        service.setPlayback(rows[30], false);
        schedulesHere.mockResolvedValueOnce(here);
        await service.readAhead();
        expect(asked()).toEqual([ids.slice(20)]);
        const [[channels, day]] = schedulesHere.mock.calls;
        expect(channels[11]).toEqual({
            streamId: 1031,
            epgChannelId: 'guide.1030',
            playlistId: 'synthetic-portal',
        });
        expect(day).toEqual({ fromMs, toMs });
        // The locks on both causes: its rows are worked out already, and drawn
        // with what is known. Each is asked all the same: none is recent.
        const workedOut = linesOf.mock.calls.length;
        service.open();
        expect(service.channels()).toHaveLength(60);
        expect(linesOf).toHaveBeenCalledTimes(workedOut);
        expect(drawn()).toEqual([['Known here'], undefined]);
        expect(service.programsExpireAt('1030')).toBe(0);
        // Tomorrow is not known by the one programme on at midnight.
        expect(service.knownPrograms('1030', tomorrow)).toBeUndefined();
        // Open, the guide reads for itself.
        await service.readAhead();
        expect(asked()).toHaveLength(1);

        // The next channel: what is known of its rows is not read again, and
        // its lines come from the very same list (« Tout »: 21 850 channels,
        // whose versions were joined anew at each channel).
        service.close();
        const on = service.opensOn();
        service.setPlayback(rows[31], false);
        expect(service.opensOn()).not.toBe(on);
        opened.set(1031);
        await service.readAhead();
        expect(asked()[1]).toEqual(ids.slice(21).filter((id) => id !== 1030));
        const [first, next] = linesOf.mock.calls.slice(workedOut - 1);
        expect(next?.[0]).toBe(first[0]);
        service.open();
        expect(drawn()).toEqual([['Known here'], undefined]);
        expect(load).not.toHaveBeenCalled();

        // The guide opens on another catalogue while they are read.
        service.close();
        let finish!: (items: typeof here) => void;
        schedulesHere.mockReturnValueOnce(
            new Promise((resolve) => (finish = resolve))
        );
        liveStreams.set([...rows]);
        const reading = service.readAhead();
        liveStreams.set([...rows]);
        service.open();
        await service.loadPrograms({
            channels: service.channels().slice(0, 1),
            ...hours,
        });
        finish(here);
        await reading;
        expect(drawn()).toEqual([undefined, undefined]);

        // 5-GUIDE-LIGNES-DU-PC-DERRIERE-LE-FOURNISSEUR-F5: another list chosen
        // there. What this PC has of its rows comes in one reading too, but
        // for the first, just answered.
        schedulesHere.mockResolvedValueOnce(here);
        await service.readKnownPrograms(service.channels().slice(0, 40), hours);
        expect(schedulesHere.mock.lastCall?.[1]).toEqual(hours);
        expect(asked().slice(-1)).toEqual([ids.slice(1, 40)]);
        expect(drawn()).toEqual([['Known here'], undefined]);
        // Nothing here of the next ones: what was read of the others stays.
        await service.readKnownPrograms(service.channels().slice(40), hours);
        expect(asked().slice(-1)).toEqual([ids.slice(40)]);
        expect(drawn()).toEqual([['Known here'], undefined]);
        // Another day: it is read for the row shown today as well.
        await service.readKnownPrograms(
            service.channels().slice(0, 40),
            tomorrow
        );
        expect(asked().slice(-1)).toEqual([ids.slice(1, 40)]);
        expect(drawn()).toEqual([['Known here'], undefined]);
        expect(load).toHaveBeenCalledTimes(1);

        // 5-GUIDE-ARRET-LIGNES-CACHEES-D-ABORD-F5: the list still again, its
        // rows are read in the order wanted then, the coverage in its turn.
        const at = (row: number) => ({
            channels: service.channels().slice(row, row + 1),
            ...hours,
        });
        const reads: Promise<unknown>[] = [
            ...[1, 2].map((row) => service.loadPrograms(at(row))),
            service.loadCoverage(at(3)),
            ...[4, 5, 6].map((row) => service.loadPrograms(at(row))),
        ];
        service.orderPrograms(['1006', '1005']);
        await Promise.all(reads);
        expect(load.mock.calls.slice(1).map(([, id]) => id)).toEqual([
            1001, 1002, 1003, 1006, 1005, 1004,
        ]);
        service.close();

        // Another category: it would open on that one.
        const left = service.opensOn();
        category.set(9);
        expect(service.opensOn()).not.toBe(left);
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
