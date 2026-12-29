import { TestBed } from '@angular/core/testing';
import { EpgSourceSettingsService, SettingsStore } from '@iptvnator/services';
import { KEPT_EPG_ANSWERS_LIMIT } from './epg-kept-answers';
import { EpgQueueService } from './epg-queue.service';
import { XtreamApiService } from './xtream-api.service';
import { XtreamXmltvFallbackService } from './xtream-xmltv-fallback.service';
import type { EpgItem } from '@iptvnator/shared/interfaces';

describe('EpgQueueService', () => {
    let service: EpgQueueService;
    let xtreamApi: { getShortEpg: jest.Mock; getFullEpg: jest.Mock };
    let fallback: {
        getProgramsForChannel: jest.Mock;
        getCurrentProgramsBatch: jest.Mock;
    };
    let settings: {
        preferUploadedEpgOverXtream: jest.Mock;
        resolvedEpgOffsetMinutes: jest.Mock;
    };

    const credentials = {
        serverUrl: 'https://xtream.example.com',
        username: 'user',
        password: 'pass',
    };

    type ServicePrivates = {
        fetchEpg: (
            portalCredentials: typeof credentials,
            streamId: number
        ) => Promise<void>;
        shouldFetch: (streamId: number) => boolean;
        xmltvPreviewByStreamId: Map<number, EpgItem>;
    };

    beforeEach(() => {
        jest.useFakeTimers();

        xtreamApi = {
            getShortEpg: jest.fn().mockResolvedValue([]),
            getFullEpg: jest.fn().mockResolvedValue([]),
        };
        fallback = {
            getProgramsForChannel: jest.fn().mockResolvedValue([]),
            getCurrentProgramsBatch: jest.fn().mockResolvedValue({}),
        };
        settings = {
            preferUploadedEpgOverXtream: jest.fn(() => false),
            resolvedEpgOffsetMinutes: jest.fn(() => 0),
        };

        TestBed.configureTestingModule({
            providers: [
                EpgQueueService,
                { provide: XtreamApiService, useValue: xtreamApi },
                { provide: XtreamXmltvFallbackService, useValue: fallback },
                { provide: SettingsStore, useValue: settings },
            ],
        });

        service = TestBed.inject(EpgQueueService);
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    function priv(): ServicePrivates {
        return service as unknown as ServicePrivates;
    }

    function seedXmltvPreview(streamId: number, channelId: string): EpgItem {
        const item = makeEpgItem(channelId, `${channelId} now`);
        priv().xmltvPreviewByStreamId.set(streamId, item);
        return item;
    }

    function listing(
        title: string,
        startOffsetMin: number,
        durationMin: number
    ): EpgItem {
        const nowSeconds = Math.floor(Date.now() / 1000);
        const start = nowSeconds + startOffsetMin * 60;
        const stop = start + durationMin * 60;
        return {
            id: title,
            epg_id: title,
            title,
            lang: 'en',
            start: new Date(start * 1000).toISOString(),
            end: new Date(stop * 1000).toISOString(),
            stop: new Date(stop * 1000).toISOString(),
            description: '',
            channel_id: 'channel-42',
            start_timestamp: String(start),
            stop_timestamp: String(stop),
        };
    }

    it('cuts the preview window out of the full guide at the provider clock when a display offset is set', async () => {
        settings.resolvedEpgOffsetMinutes.mockReturnValue(60);
        xtreamApi.getFullEpg.mockResolvedValue([
            listing('Next', 15, 30),
            listing('Provider now', -15, 30),
            listing('Really on air', -75, 60),
            listing('Long gone', -180, 60),
            listing('Later', 45, 30),
        ]);

        await priv().fetchEpg(credentials, 42);

        // +60: the programme really on air is the one the provider filed an
        // hour ago, which the short EPG (starting at provider-now) never has.
        expect(xtreamApi.getShortEpg).not.toHaveBeenCalled();
        expect(service.getCached(42)?.map((item) => item.title)).toEqual([
            'Really on air',
            'Provider now',
            'Next',
        ]);
    });

    // 3R-GUIDE-SOURCE-AJOUTEE-CHAINE-QUI-JOUE-F4: the empty answer held a
    // channel without its programme for five minutes after the import; a guide
    // that has stopped does the same (DEFAUT-LIGNE-EMISSION-D-UN-AUTRE-JOUR).
    it('forgets its empty answers when a source’s programmes are in, and keeps the others', async () => {
        await priv().fetchEpg(credentials, 42);
        xtreamApi.getShortEpg.mockResolvedValue([listing('On air', -15, 30)]);
        await priv().fetchEpg(credentials, 43);
        xtreamApi.getShortEpg.mockResolvedValue([
            listing('Six days ago', -8640, 35),
        ]);
        await priv().fetchEpg(credentials, 45);
        expect(service.getCached(45)).toHaveLength(1);
        let answer!: (items: EpgItem[]) => void;
        xtreamApi.getShortEpg.mockReturnValueOnce(
            new Promise<EpgItem[]>((resolve) => (answer = resolve))
        );
        const onItsWay = priv().fetchEpg(credentials, 44);
        (service as unknown as { inFlight: Set<number> }).inFlight.add(44);
        expect(service.getCached(42)).toEqual([]);

        TestBed.inject(EpgSourceSettingsService).imported$.next(
            'https://example.com/guide.xml'
        );
        answer([]);
        await onItsWay;

        expect(service.getCached(42)).toBeNull();
        expect(service.getCached(43)).toHaveLength(1);
        expect(service.getCached(44)).toBeNull();
        expect(service.getCached(45)).toBeNull();
    });

    it('keeps using the cheap short EPG without an offset and drops the cache when the offset changes', async () => {
        xtreamApi.getShortEpg.mockResolvedValue([
            listing('Provider now', -15, 30),
        ]);

        await priv().fetchEpg(credentials, 42);

        expect(xtreamApi.getFullEpg).not.toHaveBeenCalled();
        expect(service.getCached(42)).toHaveLength(1);

        settings.resolvedEpgOffsetMinutes.mockReturnValue(30);

        // A different offset is a different window; the cached one is stale.
        expect(service.getCached(42)).toBeNull();
    });

    it('discards a preview window fetched for a previous offset and fetches again', async () => {
        let resolveShort!: (items: EpgItem[]) => void;
        xtreamApi.getShortEpg.mockImplementationOnce(
            () =>
                new Promise<EpgItem[]>((resolve) => {
                    resolveShort = resolve;
                })
        );
        xtreamApi.getFullEpg.mockResolvedValue([
            listing('Provider now', -15, 30),
            listing('Really on air', -75, 60),
        ]);
        const emitted: string[][] = [];
        const sub = service.epgResult$.subscribe(({ items }) =>
            emitted.push(items.map((item) => item.title))
        );
        const settle = async () => {
            for (let i = 0; i < 10; i++) await Promise.resolve();
        };

        await service.enqueue([{ streamId: 42 }], new Set([42]), credentials);
        expect(xtreamApi.getShortEpg).toHaveBeenCalledTimes(1);

        // The setting changes while the short-EPG request is on the wire;
        // the reload it triggers finds the stream in flight and skips it.
        settings.resolvedEpgOffsetMinutes.mockReturnValue(60);
        await service.enqueue([{ streamId: 42 }], new Set([42]), credentials);
        resolveShort([listing('Provider now', -15, 30)]);
        await settle();
        jest.advanceTimersByTime(201);
        await settle();

        // The stale window is neither committed nor emitted; the stream is
        // fetched again from the full guide at the new provider clock.
        expect(emitted).toEqual([['Really on air', 'Provider now']]);
        expect(xtreamApi.getShortEpg).toHaveBeenCalledTimes(1);
        expect(xtreamApi.getFullEpg).toHaveBeenCalledTimes(1);
        expect(service.getCached(42)?.map((item) => item.title)).toEqual([
            'Really on air',
            'Provider now',
        ]);
        sub.unsubscribe();
    });

    it('retires a request that fails after the offset changed and fetches again', async () => {
        let rejectShort!: (error: Error) => void;
        xtreamApi.getShortEpg.mockImplementationOnce(
            () =>
                new Promise<EpgItem[]>((_, reject) => {
                    rejectShort = reject;
                })
        );
        xtreamApi.getFullEpg.mockResolvedValue([
            listing('Provider now', -15, 30),
            listing('Really on air', -75, 60),
        ]);
        const settle = async () => {
            for (let i = 0; i < 10; i++) await Promise.resolve();
        };

        await service.enqueue([{ streamId: 42 }], new Set([42]), credentials);
        settings.resolvedEpgOffsetMinutes.mockReturnValue(60);
        await service.enqueue([{ streamId: 42 }], new Set([42]), credentials);
        rejectShort(new Error('provider down'));
        await settle();
        jest.advanceTimersByTime(201);
        await settle();

        // The failure belonged to the retired request: no cooldown, and the
        // stream was fetched again at the new provider clock.
        expect(xtreamApi.getFullEpg).toHaveBeenCalledTimes(1);
        expect(service.getCached(42)?.map((item) => item.title)).toEqual([
            'Really on air',
            'Provider now',
        ]);
    });

    it('drops a failure cooldown together with the cache when the offset changes', async () => {
        xtreamApi.getShortEpg.mockRejectedValueOnce(new Error('provider down'));
        xtreamApi.getFullEpg.mockResolvedValue([
            listing('Really on air', -75, 60),
        ]);

        await priv().fetchEpg(credentials, 42);
        expect(priv().shouldFetch(42)).toBe(false);

        // The cooldown answered "no short EPG at the provider's now"; a new
        // offset asks a different question and must fetch again at once.
        settings.resolvedEpgOffsetMinutes.mockReturnValue(60);
        expect(priv().shouldFetch(42)).toBe(true);

        await priv().fetchEpg(credentials, 42);
        expect(xtreamApi.getFullEpg).toHaveBeenCalledTimes(1);
        expect(service.getCached(42)?.map((item) => item.title)).toEqual([
            'Really on air',
        ]);
    });

    it('caches empty EPG responses and does not immediately refetch them', async () => {
        xtreamApi.getShortEpg.mockResolvedValue([]);

        await priv().fetchEpg(credentials, 101);

        expect(service.getCached(101)).toEqual([]);
        expect(xtreamApi.getShortEpg).toHaveBeenCalledWith(
            credentials,
            101,
            3,
            { suppressErrorLog: true }
        );
        expect(priv().shouldFetch(101)).toBe(false);
    });

    it('applies a cooldown after EPG request failures', async () => {
        xtreamApi.getShortEpg.mockRejectedValue(new Error('EPG failed'));

        await priv().fetchEpg(credentials, 202);

        expect(priv().shouldFetch(202)).toBe(false);

        jest.advanceTimersByTime(60_001);

        expect(priv().shouldFetch(202)).toBe(true);
    });

    // DEFAUT-LIGNE-EMISSION-D-UN-AUTRE-JOUR: a guide that has stopped says no
    // more than an empty one.
    it.each([
        ['nothing', (): EpgItem[] => []],
        [
            'a guide that has stopped',
            (): EpgItem[] => [listing('Six days ago', -8640, 35)],
        ],
    ])('falls back to fetched XMLTV when Xtream says %s', async (_, said) => {
        xtreamApi.getShortEpg.mockResolvedValue(said());
        const xmltvItem = seedXmltvPreview(303, 'rtl.de');

        await priv().fetchEpg(credentials, 303);

        expect(service.getCached(303)).toEqual([xmltvItem]);
        expect(fallback.getProgramsForChannel).not.toHaveBeenCalled();
    });

    it('does not consult XMLTV when Xtream already returned programs', async () => {
        const apiItems = [makeEpgItem('rtl.de', 'Punkt 12')];
        xtreamApi.getShortEpg.mockResolvedValue(apiItems);
        seedXmltvPreview(404, 'rtl.de');

        await priv().fetchEpg(credentials, 404);

        expect(service.getCached(404)).toEqual(apiItems);
    });

    it('skips XMLTV when Xtream is empty AND no XMLTV preview was prefetched', async () => {
        xtreamApi.getShortEpg.mockResolvedValue([]);

        await priv().fetchEpg(credentials, 505);

        expect(service.getCached(505)).toEqual([]);
        expect(fallback.getCurrentProgramsBatch).not.toHaveBeenCalled();
    });

    it('batch-prefetches XMLTV for entries with epgChannelId on enqueue', async () => {
        fallback.getCurrentProgramsBatch.mockResolvedValue({
            'rtl.de': makeEpgItem('rtl.de', 'Tagesschau'),
            'sat1.de': makeEpgItem('sat1.de', 'Akte'),
        });
        xtreamApi.getShortEpg.mockResolvedValue([]);

        await service.enqueue(
            [
                { streamId: 1, epgChannelId: 'rtl.de' },
                { streamId: 2, epgChannelId: 'sat1.de' },
                { streamId: 3 },
            ],
            new Set([1, 2, 3]),
            credentials
        );

        expect(fallback.getCurrentProgramsBatch).toHaveBeenCalledTimes(1);
        expect(fallback.getCurrentProgramsBatch).toHaveBeenCalledWith([
            'rtl.de',
            'sat1.de',
        ]);
    });

    // Idea 44: the version shown has no guide, its sister's is asked for.
    it('asks the provider for the version lent, and keeps the answer under the channel’s own number', async () => {
        const items = [makeEpgItem('tf1.hd', 'Le 20h')];
        xtreamApi.getShortEpg.mockResolvedValue(items);
        const enqueue = (guideStreamId?: number, ...before: number[]) =>
            service.enqueue(
                [
                    ...before.map((streamId) => ({
                        streamId,
                        epgChannelId: 'tf1',
                    })),
                    { streamId: 102, epgChannelId: 'tf1.hd', guideStreamId },
                ],
                new Set([...before, 102]),
                credentials
            );
        const asked = () => xtreamApi.getShortEpg.mock.lastCall?.[1];

        await enqueue(202);
        await jest.runAllTimersAsync();
        expect(asked()).toBe(202);
        expect(service.getCached(102)).toEqual(items);
        expect(service.getCached(202)).toBeNull();

        // Its guide changed while it waits its turn: its sister's all the same.
        service.invalidate(102);
        await enqueue(202, 7);
        expect(asked()).toBe(7);
        service.invalidate(102);
        await jest.runAllTimersAsync();
        expect(asked()).toBe(202);

        // Its own guide again: itself.
        service.invalidate(102);
        await enqueue();
        await jest.runAllTimersAsync();
        expect(asked()).toBe(102);
    });

    it('uses XMLTV directly when the user prefers uploaded EPG', async () => {
        fallback.getCurrentProgramsBatch.mockResolvedValue({
            'rtl.de': makeEpgItem('rtl.de', 'Tagesschau (XMLTV)'),
        });
        settings.preferUploadedEpgOverXtream.mockReturnValue(true);

        await service.enqueue(
            [{ streamId: 707, epgChannelId: 'rtl.de' }],
            new Set([707]),
            credentials
        );

        expect(xtreamApi.getShortEpg).not.toHaveBeenCalled();
        const cached = service.getCached(707);
        expect(cached?.[0].title).toBe('Tagesschau (XMLTV)');
    });

    // The lock of the cause (5-DIRECT-PROGRAMMES-GUIDE-DU-PC-F3).
    describe('with a guide on this PC, the provider still first', () => {
        let shown: [number, string][];

        beforeEach(() => {
            shown = [];
            service.epgResult$.subscribe(({ streamId, items }) =>
                shown.push([streamId, items[0]?.title])
            );
            fallback.getCurrentProgramsBatch.mockImplementation(
                async (ids: string[]) =>
                    Object.fromEntries(
                        ids.map((id) => [id, makeEpgItem(id, `${id} on PC`)])
                    )
            );
            // The provider answers half a second later.
            xtreamApi.getShortEpg.mockImplementation(
                (_account: unknown, streamId: number) =>
                    new Promise((resolve) => {
                        const item = makeEpgItem('x', `${streamId} provider`);
                        setTimeout(() => resolve([item]), 500);
                    })
            );
        });

        const entries = (...ids: number[]) =>
            ids.map((id) => ({ streamId: id, epgChannelId: `ch${id}` }));
        const asked = () =>
            xtreamApi.getShortEpg.mock.calls.map(([, streamId]) => streamId);

        it('shows every row before the first answer, then what the provider says', async () => {
            await service.enqueue(
                entries(1, 2, 3),
                new Set([1, 2, 3]),
                credentials
            );
            expect(shown).toEqual([
                [1, 'ch1 on PC'],
                [2, 'ch2 on PC'],
                [3, 'ch3 on PC'],
            ]);
            // Shown, not kept as the answer.
            expect(service.getCached(1)).toBeNull();

            shown.length = 0;
            await runQueueFor(3000);
            expect(asked()).toEqual([1, 2, 3]);
            expect(shown).toEqual([
                [1, '1 provider'],
                [2, '2 provider'],
                [3, '3 provider'],
            ]);
        });

        it('still asks the provider for a row on screen its list no longer asks for', async () => {
            await service.enqueue(
                entries(1, 2, 3, 4),
                new Set([1, 2, 3, 4]),
                credentials
            );
            // One row further down: the list asks for the new row alone.
            await service.enqueue(
                entries(5),
                new Set([2, 3, 4, 5]),
                credentials
            );
            await runQueueFor(4000);
            expect([...asked()].sort()).toEqual([1, 2, 3, 4, 5]);

            // Answered: never asked again.
            await service.enqueue(entries(6), new Set([5, 6]), credentials);
            await runQueueFor(2000);
            expect(asked().slice(5)).toEqual([6]);
        });

        // The lock of the cause (5-DIRECT-TUILES-VIDES-NOM-DE-GUIDE-D-ABORD-F8).
        it('asks first for the rows showing nothing, those with a guide to their name ahead', async () => {
            fallback.getCurrentProgramsBatch.mockResolvedValue({
                ch1: makeEpgItem('ch1', 'ch1 on PC'),
                ch2: makeEpgItem('ch2', 'ch2 on PC'),
            });
            await service.enqueue(
                [...entries(1, 2), { streamId: 3 }, ...entries(4)],
                new Set([1, 2, 3, 4]),
                credentials
            );
            await runQueueFor(3000);
            expect(asked()).toEqual([4, 3, 1, 2]);
        });

        it('keeps the programme of this PC when the provider fails', async () => {
            xtreamApi.getShortEpg.mockRejectedValue(new Error('EPG failed'));

            await service.enqueue(entries(1), new Set([1]), credentials);
            await runQueueFor(1000);

            expect(asked()).toEqual([1]);
            expect(shown).toEqual([[1, 'ch1 on PC']]);
        });

        // The lock of the cause (5-DIRECT-LIGNES-PROGRAMME-300-MS-F6).
        it('hands a list its rows from one read, the provider asked once it stands still, for the rows that come back too', async () => {
            const titles = async (...ids: number[]) =>
                [...(await service.showFromThisPc(entries(...ids)))].map(
                    ([streamId, items]) => [streamId, items[0].title]
                );
            expect(await titles(1, 2, 3)).toEqual([
                [1, 'ch1 on PC'],
                [2, 'ch2 on PC'],
                [3, 'ch3 on PC'],
            ]);
            expect(fallback.getCurrentProgramsBatch).toHaveBeenCalledTimes(1);
            await runQueueFor(1000);
            // Handed back, not said to every list one row at a time.
            expect(shown).toEqual([]);
            expect(asked()).toEqual([]);

            // It stands still, the first row gone from the screen.
            await service.enqueue([], new Set([2, 3]), credentials);
            await runQueueFor(3000);
            expect(asked()).toEqual([2, 3]);
            expect([1, 2, 3].map((id) => service.awaitsProvider(id))).toEqual([
                true,
                false,
                false,
            ]);
            expect(await titles(2)).toEqual([[2, '2 provider']]);

            // Back on screen, its provider with nothing to say.
            xtreamApi.getShortEpg.mockResolvedValue([]);
            await service.enqueue([], new Set([1, 2]), credentials);
            await runQueueFor(1000);
            expect(asked()).toEqual([2, 3, 1]);
            expect(service.getCached(1)?.[0].title).toBe('ch1 on PC');
        });

        it('keeps what it hands back as the answer when the user prefers it', async () => {
            settings.preferUploadedEpgOverXtream.mockReturnValue(true);
            await service.showFromThisPc(entries(1));
            expect(service.getCached(1)?.[0].title).toBe('ch1 on PC');
            expect(service.awaitsProvider(1)).toBe(false);
        });

        it.each([
            [
                'the display offset',
                () => settings.resolvedEpgOffsetMinutes.mockReturnValue(60),
            ],
            ['the guide of the channel', () => service.invalidate(1)],
        ])('hands back nothing read before %s changed', async (_, change) => {
            const read = service.showFromThisPc(entries(1));
            change();
            expect((await read).size).toBe(0);
            expect(service.awaitsProvider(1)).toBe(false);
        });

        it('forgets a guide source changed since for the rows off the screen too', async () => {
            await service.showFromThisPc(entries(1));
            TestBed.inject(EpgSourceSettingsService).changed$.next();
            expect(service.awaitsProvider(1)).toBe(false);
            expect(priv().xmltvPreviewByStreamId.has(1)).toBe(false);
        });
    });

    // The lock of the cause (5-DIRECT-REVENU-EMISSIONS-DES-LA-1RE-IMAGE-F4):
    // an answer was thrown away after five minutes, and Direct opened again
    // after a film began empty.
    describe('an answer more than five minutes old', () => {
        const FIVE_MINUTES = 5 * 60 * 1000 + 1;
        let said: [number, string | undefined][];

        beforeEach(async () => {
            said = [];
            service.epgResult$.subscribe(({ streamId, items }) =>
                said.push([streamId, items[0]?.title])
            );
            fallback.getCurrentProgramsBatch.mockImplementation(
                async (ids: string[]) =>
                    Object.fromEntries(
                        ids.map((id) => [id, makeEpgItem(id, 'on PC')])
                    )
            );
            xtreamApi.getShortEpg.mockResolvedValue([
                listing('Film', -15, 30),
                listing('News', 20, 30),
            ]);
            await priv().fetchEpg(credentials, 1);
            said.length = 0;
        });

        const recalled = () =>
            service.recall(1)?.map(({ title }) => title) ?? null;
        const row = { streamId: 1, epgChannelId: 'ch1', playlistId: 'one' };

        it('still shows while a programme of it is on, its provider asked again', async () => {
            jest.advanceTimersByTime(FIVE_MINUTES);
            expect(service.getCached(1)).toBeNull();
            expect(service.awaitsProvider(1)).toBe(false);
            expect(recalled()).toEqual(['Film', 'News']);
            expect(service.awaitsProvider(1)).toBe(true);

            // Nothing between the two, then the second, then nothing.
            jest.advanceTimersByTime(12 * 60 * 1000);
            expect(recalled()).toBeNull();
            jest.advanceTimersByTime(8 * 60 * 1000);
            expect(recalled()).toEqual(['Film', 'News']);
            jest.advanceTimersByTime(30 * 60 * 1000);
            expect(recalled()).toBeNull();

            // On at the provider clock, not at this PC's.
            settings.resolvedEpgOffsetMinutes.mockReturnValue(60);
            xtreamApi.getFullEpg.mockResolvedValue([
                listing('Really on air', -75, 60),
            ]);
            await priv().fetchEpg(credentials, 1);
            jest.advanceTimersByTime(FIVE_MINUTES);
            expect(recalled()).toEqual(['Really on air']);
        });

        // Idea 44: the list hands no entry for a row that shows something.
        it('is asked for again where it was heard: the version lent', async () => {
            const asked = () =>
                xtreamApi.getShortEpg.mock.calls.map(([, id]) => id);
            await service.enqueue(
                [{ ...row, guideStreamId: 201 }],
                new Set([1]),
                credentials
            );
            jest.advanceTimersByTime(FIVE_MINUTES);
            await service.enqueue([2], new Set([2]), credentials);
            await runQueueFor(500);
            expect(recalled()).toEqual(['Film', 'News']);
            await service.enqueue([], new Set([1]), credentials);
            await runQueueFor(500);
            expect(asked().slice(-2)).toEqual([2, 201]);
        });

        it('is said before this PC’s guide, until the provider answers', async () => {
            jest.advanceTimersByTime(FIVE_MINUTES);
            let answer!: (items: EpgItem[]) => void;
            xtreamApi.getShortEpg.mockReturnValue(
                new Promise<EpgItem[]>((resolve) => (answer = resolve))
            );
            await service.enqueue(
                [row, { ...row, streamId: 2 }],
                new Set([1, 2]),
                credentials
            );
            expect(said).toEqual([
                [1, 'Film'],
                [2, 'on PC'],
            ]);
            answer([listing('Film, second part', -5, 30)]);
            await runQueueFor(500);
            expect(said.slice(2)).toContainEqual([1, 'Film, second part']);
            expect(recalled()).toEqual(['Film, second part']);
        });

        it.each([
            [
                'the display offset',
                () => settings.resolvedEpgOffsetMinutes.mockReturnValue(1),
            ],
            [
                'a guide source',
                () => TestBed.inject(EpgSourceSettingsService).changed$.next(),
            ],
            [
                'a channel’s link, from any page',
                () => TestBed.inject(EpgSourceSettingsService).edited$.next(),
            ],
            ['the guide of the channel', () => service.invalidate(1)],
        ])('is forgotten when %s changes', (_, change) => {
            jest.advanceTimersByTime(FIVE_MINUTES);
            change();
            expect(recalled()).toBeNull();
        });

        it('makes room, the oldest first, never for one still good', async () => {
            await priv().fetchEpg(credentials, 2);
            jest.advanceTimersByTime(FIVE_MINUTES);
            // Said again: no longer the oldest.
            await priv().fetchEpg(credentials, 1);
            for (let id = 3; id <= KEPT_EPG_ANSWERS_LIMIT; id += 1) {
                await priv().fetchEpg(credentials, id);
            }
            expect(service.recall(2)).not.toBeNull();
            await priv().fetchEpg(credentials, 1001);
            expect(service.recall(2)).toBeNull();
            await priv().fetchEpg(credentials, 1002);
            expect(service.getCached(1)).not.toBeNull();
        });

        // A stream id only means something inside its own account.
        it('never crosses to another account, nor does what is on its way', async () => {
            service.enterAccount('one');
            await priv().fetchEpg(credentials, 1);
            service.enterAccount('one');
            expect(service.getCached(1)).not.toBeNull();
            settings.preferUploadedEpgOverXtream.mockReturnValue(true);
            const read = service.showFromThisPc([{ ...row, streamId: 5 }]);
            settings.preferUploadedEpgOverXtream.mockReturnValue(false);
            let answer!: (items: EpgItem[]) => void;
            xtreamApi.getShortEpg.mockReturnValueOnce(
                new Promise<EpgItem[]>((resolve) => (answer = resolve))
            );
            await service.enqueue([2, 3], new Set([2, 3]), credentials);
            // On its way, and off the screen already.
            service.forgetVisible([2]);

            service.enterAccount('two');
            settings.preferUploadedEpgOverXtream.mockReturnValue(true);
            answer([listing('Of the first account', -15, 30)]);
            expect((await read).size).toBe(0);
            settings.preferUploadedEpgOverXtream.mockReturnValue(false);
            const second = { ...credentials, username: 'second' };
            await service.enqueue([4], new Set([4]), second);
            await runQueueFor(1000);

            expect([1, 2, 3, 5].map((id) => service.recall(id))).toEqual([
                null,
                null,
                null,
                null,
            ]);
            // The queue was still running for the first one.
            expect(
                xtreamApi.getShortEpg.mock.calls
                    .slice(-2)
                    .map(([account, streamId]) => [account.username, streamId])
            ).toEqual([
                ['user', 2],
                ['second', 4],
            ]);
        });
    });

    it('only the latest enqueue commits queue state when prefetches overlap', async () => {
        // Defer batch resolutions so we can interleave them.
        let resolveA!: (v: Record<string, EpgItem>) => void;
        let resolveB!: (v: Record<string, EpgItem>) => void;
        fallback.getCurrentProgramsBatch
            .mockImplementationOnce(
                () =>
                    new Promise<Record<string, EpgItem>>((res) => {
                        resolveA = res;
                    })
            )
            .mockImplementationOnce(
                () =>
                    new Promise<Record<string, EpgItem>>((res) => {
                        resolveB = res;
                    })
            );

        // preferUploaded=true makes the commit path call recordSuccess
        // directly when XMLTV has a hit, so a stale older commit would
        // be observable as an unwanted emit.
        settings.preferUploadedEpgOverXtream.mockReturnValue(true);

        const events: number[] = [];
        const sub = service.epgResult$.subscribe(({ streamId }) =>
            events.push(streamId)
        );

        // A: streams 11, 12 — both with epgChannelId so both would emit
        //    via XMLTV-first path if A's commit ran.
        const enqueueA = service.enqueue(
            [
                { streamId: 11, epgChannelId: 'a-only-1' },
                { streamId: 12, epgChannelId: 'a-only-2' },
            ],
            new Set([11, 12]),
            credentials
        );
        // B: streams 21 only.
        const enqueueB = service.enqueue(
            [{ streamId: 21, epgChannelId: 'b-only' }],
            new Set([21]),
            credentials
        );

        // Resolve B first — it's the latest, should commit.
        resolveB({ 'b-only': makeEpgItem('b-only', 'B-current') });
        await enqueueB;

        // Then resolve A — older, should bail without touching state.
        resolveA({
            'a-only-1': makeEpgItem('a-only-1', 'A1-current'),
            'a-only-2': makeEpgItem('a-only-2', 'A2-current'),
        });
        await enqueueA;

        expect(events).toEqual([21]);
        expect(service.getCached(21)?.[0].title).toBe('B-current');
        expect(service.getCached(11)).toBeNull();
        expect(service.getCached(12)).toBeNull();
        expect(priv().xmltvPreviewByStreamId.has(11)).toBe(false);
        expect(priv().xmltvPreviewByStreamId.has(12)).toBe(false);

        sub.unsubscribe();
    });

    it('drops stale queued provider fetches while a newer XMLTV prefetch is pending', async () => {
        let resolveLatestBatch!: (v: Record<string, EpgItem>) => void;
        fallback.getCurrentProgramsBatch.mockImplementationOnce(
            () =>
                new Promise<Record<string, EpgItem>>((resolve) => {
                    resolveLatestBatch = resolve;
                })
        );
        xtreamApi.getShortEpg.mockResolvedValue([]);

        await service.enqueue([1, 2], new Set([1, 2]), credentials);
        expect(xtreamApi.getShortEpg).toHaveBeenCalledWith(credentials, 1, 3, {
            suppressErrorLog: true,
        });

        const latestEnqueue = service.enqueue(
            [{ streamId: 3, epgChannelId: 'three.epg' }],
            new Set([3]),
            credentials
        );

        jest.advanceTimersByTime(201);
        await Promise.resolve();

        expect(xtreamApi.getShortEpg).not.toHaveBeenCalledWith(
            credentials,
            2,
            3,
            { suppressErrorLog: true }
        );

        resolveLatestBatch({});
        await latestEnqueue;
    });

    /** Lets the queue's 200 ms steps run, its awaits included. */
    async function runQueueFor(ms: number): Promise<void> {
        for (let spent = 0; spent < ms; spent += 201) {
            jest.advanceTimersByTime(201);
            await Promise.resolve();
            await Promise.resolve();
        }
    }

    it('asks nothing more for a list that left the screen (Direct closed)', async () => {
        xtreamApi.getShortEpg.mockResolvedValue([]);
        const ids = [1, 2, 3, 4, 5, 6];

        await service.enqueue(ids, new Set(ids), credentials);
        // The first one leaves at once; the page closes behind it.
        expect(xtreamApi.getShortEpg).toHaveBeenCalledTimes(1);
        service.forgetVisible(ids);
        await runQueueFor(3000);

        expect(xtreamApi.getShortEpg).toHaveBeenCalledTimes(1);

        // Closed while its request still waits for the guides tied by hand.
        const bridge = window as { electron?: unknown };
        const electron = bridge.electron;
        let answer!: (mappings: Record<string, string>) => void;
        bridge.electron = {
            getEpgMappingsBatch: () =>
                new Promise((resolve) => (answer = resolve)),
        };
        const tiles = (...streamIds: number[]) =>
            service.enqueue(
                streamIds.map((streamId) => ({ streamId, playlistId: 'one' })),
                new Set(streamIds),
                credentials
            );
        const asked = () =>
            xtreamApi.getShortEpg.mock.calls.map(([, streamId]) => streamId);
        try {
            const closed = tiles(7, 8, 9);
            service.forgetVisible([7, 8, 9]);
            answer({});
            await closed;
            await runQueueFor(3000);
            const askedOnceClosed = asked();

            // Back after a newer request, an older one leaves its queue alone.
            const older = tiles(10, 11, 12);
            await service.enqueue([13, 14], new Set([13, 14]), credentials);
            answer({});
            await older;
            await runQueueFor(3000);

            expect([askedOnceClosed, asked()]).toEqual([[1], [1, 13, 14]]);
        } finally {
            bridge.electron = electron;
        }
    });

    it('keeps asking for the channels still on screen when another list leaves', async () => {
        xtreamApi.getShortEpg.mockResolvedValue([]);

        await service.enqueue([1, 2, 3], new Set([1, 2, 3]), credentials);
        service.forgetVisible([9, 10]);
        await runQueueFor(3000);

        expect(
            xtreamApi.getShortEpg.mock.calls.map(([, streamId]) => streamId)
        ).toEqual([1, 2, 3]);
    });

    it('clones the caller visibleIds Set so external mutation is harmless', async () => {
        const visible = new Set([1, 2, 3]);
        await service.enqueue(
            [{ streamId: 1, epgChannelId: 'a' }],
            visible,
            credentials
        );

        visible.delete(1);
        visible.delete(2);

        // Internal visible set must still contain 1.
        const internal = (service as unknown as { visibleSet: Set<number> })
            .visibleSet;
        expect(internal.has(1)).toBe(true);
        expect(internal.has(2)).toBe(true);
        expect(internal.has(3)).toBe(true);
    });

    it('clears stale XMLTV preview when a re-enqueue removes the channel id', async () => {
        // First enqueue: stream 100 has a hit.
        fallback.getCurrentProgramsBatch.mockResolvedValueOnce({
            'rtl.de': makeEpgItem('rtl.de', 'Tagesschau'),
        });
        xtreamApi.getShortEpg.mockResolvedValue([]);

        await service.enqueue(
            [{ streamId: 100, epgChannelId: 'rtl.de' }],
            new Set([100]),
            credentials
        );
        expect(priv().xmltvPreviewByStreamId.get(100)?.title).toBe(
            'Tagesschau'
        );

        // Second enqueue: same stream 100 but no longer has an epgChannelId.
        // Batch isn't called (no ids to fetch); preview must be cleared.
        fallback.getCurrentProgramsBatch.mockResolvedValueOnce({});
        await service.enqueue(
            [{ streamId: 100, epgChannelId: undefined }],
            new Set([100]),
            credentials
        );

        expect(priv().xmltvPreviewByStreamId.has(100)).toBe(false);
    });

    it('prunes XMLTV preview when its cache entry has expired (TTL-aware)', async () => {
        fallback.getCurrentProgramsBatch.mockResolvedValueOnce({
            'rtl.de': makeEpgItem('rtl.de', 'Tagesschau'),
        });
        xtreamApi.getShortEpg.mockResolvedValue([]);

        // Initial enqueue: stream 100 visible, gets cached.
        await service.enqueue(
            [{ streamId: 100, epgChannelId: 'rtl.de' }],
            new Set([100]),
            credentials
        );
        expect(priv().xmltvPreviewByStreamId.has(100)).toBe(true);

        // Stream 100 leaves the viewport but still has a (live) cache entry,
        // so prune keeps the preview alive — by design.
        await service.enqueue([], new Set([]), credentials);
        expect(priv().xmltvPreviewByStreamId.has(100)).toBe(true);

        // Advance past the 5-minute cache TTL. Now the cache entry is stale;
        // prune must drop the preview rather than cling to an expired hit.
        jest.advanceTimersByTime(5 * 60 * 1000 + 1);
        await service.enqueue([], new Set([]), credentials);

        expect(priv().xmltvPreviewByStreamId.has(100)).toBe(false);
    });

    it('does not re-emit on empty→empty transitions', async () => {
        xtreamApi.getShortEpg.mockResolvedValue([]);
        const events: number[] = [];
        const sub = service.epgResult$.subscribe(({ streamId }) =>
            events.push(streamId)
        );

        await priv().fetchEpg(credentials, 808);
        await priv().fetchEpg(credentials, 808);

        expect(events).toEqual([808]);
        sub.unsubscribe();
    });
});

/** An hour, half of it gone. */
function makeEpgItem(channelId: string, title: string): EpgItem {
    const start = new Date(Date.now() - 30 * 60_000).toISOString();
    const stop = new Date(Date.now() + 30 * 60_000).toISOString();
    return {
        id: `${channelId}|x`,
        epg_id: '',
        title,
        lang: '',
        start,
        end: stop,
        stop,
        description: '',
        channel_id: channelId,
        start_timestamp: '0',
        stop_timestamp: '0',
    };
}
