import {
    createEnvironmentInjector,
    EnvironmentInjector,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { of, Subject } from 'rxjs';
import {
    PortalCategorySortStateService,
    WORKSPACE_CATEGORY_SORT_STORAGE_KEY,
} from '@iptvnator/portal/shared/util';
import {
    FavoritesService,
    XtreamApiService,
    type TypedXtreamCollectionRef,
    FavoriteItem,
    XtreamFullEpgService,
    XtreamHiddenTitlesService,
    XtreamStore,
    XtreamUrlService,
} from '@iptvnator/portal/xtream/data-access';
import {
    EpgSourceSettingsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { EpgItem, EpgProgram } from '@iptvnator/shared/interfaces';
import { eachRowItsLine } from './live-lines.test-fixture';
import { XtreamEpgGuideSourceService } from './xtream-epg-guide-source.service';
import { XtreamGuideScheduleMemory } from './xtream-guide-schedule-memory';
import {
    XtreamLiveChannelItem,
    XtreamLiveChannelNavigationService,
} from './xtream-live-channel-navigation.service';
import {
    categories,
    category,
    favoriteOf,
    hidden,
    one,
    playlist,
    program,
    two,
} from './xtream-epg-guide-source.spec-data';

describe('XtreamEpgGuideSourceService', () => {
    const currentPlaylist = signal(playlist);
    const selectedType = signal('live');
    const visibleCategories = signal(categories);
    const sourceRevision = signal(0);
    const imported$ = new Subject<string>();
    const edited$ = new Subject<void>();
    const stripCountryPrefix = signal(false);
    const showLiveSectionTitles = signal(false);
    const epgOffsetMinutes = signal(0);
    const liveStreams = signal<XtreamLiveChannelItem[]>([]);
    const liveLines = signal(eachRowItsLine());
    const runtime = {
        supportsXtreamSqliteDataSource: true,
        supportsProviderCatchUp: true,
    };
    let favorites: Pick<
        FavoriteItem,
        'content_id' | 'xtream_id' | 'type' | 'catalog_status' | 'category_id'
    >[];
    const load = jest.fn<Promise<EpgItem[]>, unknown[]>();
    const answeredHere = jest.fn<
        Promise<ReadonlySet<string>> | null,
        [unknown]
    >();
    const getFavorites = jest.fn(() => of(favorites));
    const isFavorite = jest.fn<
        Promise<boolean>,
        [TypedXtreamCollectionRef, string]
    >();
    const constructLiveUrl = jest.fn(
        (_: unknown, id: number, format?: string) =>
            `http://provider.example/live/${id}.${format}`
    );
    let service: XtreamEpgGuideSourceService;

    /** Every channel the guide shows, over the span of `program(…)`. */
    const everyRow = () => ({
        channels: service.channels(),
        fromMs: 100000,
        toMs: 200000,
    });

    async function settleFavorites(): Promise<void> {
        TestBed.flushEffects();
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }

    beforeEach(() => {
        getFavorites.mockClear();
        epgOffsetMinutes.set(0);
        currentPlaylist.set(playlist);
        selectedType.set('live');
        visibleCategories.set(categories);
        sourceRevision.set(0);
        stripCountryPrefix.set(false);
        showLiveSectionTitles.set(false);
        runtime.supportsXtreamSqliteDataSource = true;
        liveStreams.set([one, two, hidden]);
        liveLines.set(eachRowItsLine());
        favorites = [
            {
                content_id: one.id,
                xtream_id: one.xtream_id,
                category_id: one.category_id,
                type: 'movie',
            },
            favoriteOf(two),
        ];
        load.mockReset().mockResolvedValue([program(101)]);
        answeredHere.mockReset().mockReturnValue(null);
        isFavorite.mockReset().mockResolvedValue(false);
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                XtreamEpgGuideSourceService,
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist,
                        selectedContentType: selectedType,
                        selectedCategoryId: signal<number | null>(null),
                        getCategoriesBySelectedType: visibleCategories,
                        liveStreams,
                        liveLines,
                    },
                },
                {
                    provide: XtreamLiveChannelNavigationService,
                    useValue: {
                        sortMode: signal('server'),
                        activeItem: signal<XtreamLiveChannelItem | null>(one),
                    },
                },
                {
                    provide: EpgSourceSettingsService,
                    useValue: { revision: sourceRevision, imported$, edited$ },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: runtime,
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        preferUploadedEpgOverXtream: signal(false),
                        resolvedEpgOffsetMinutes: epgOffsetMinutes,
                        stripCountryPrefix,
                        showLiveSectionTitles,
                    },
                },
                {
                    provide: XtreamFullEpgService,
                    useValue: { load, answeredHere },
                },
                {
                    provide: XtreamApiService,
                    useValue: { cancelSession: jest.fn() },
                },
                {
                    provide: FavoritesService,
                    useValue: {
                        getFavorites,
                        isFavorite,
                    },
                },
                { provide: XtreamUrlService, useValue: { constructLiveUrl } },
            ],
        });
        service = TestBed.inject(XtreamEpgGuideSourceService);
        service.open();
    });
    afterEach(() => service.close());

    it('replays only valid past programmes for the exact visible archive channel', () => {
        const archived = { ...one, tv_archive: 1, tv_archive_duration: 1 };
        liveStreams.set([archived, { ...two, category_id: one.category_id }]);
        const [channel, noArchive] = service.channels();
        const start = Math.floor(Date.now() / 1000) - 3600;
        const programme: EpgProgram = {
            channel: 'sample.a',
            title: 'Synthetic Archive Programme',
            start: new Date(start * 1000).toISOString(),
            stop: new Date((start + 1800) * 1000).toISOString(),
            startTimestamp: start,
            stopTimestamp: start + 1800,
            desc: null,
            category: null,
        };
        const play = jest.fn();
        const ahead = jest.fn();
        service.bind(jest.fn(), undefined, play, ahead);
        const catchUp = service.catchUp!;
        expect(catchUp.canWatch(channel, programme)).toBe(true);
        expect(catchUp.canWatch(noArchive, programme)).toBe(false);
        // As the button goes down on it (5-EMISSION-PASSEE-DEMARRE-F5).
        const press = new MouseEvent('pointerdown') as PointerEvent;
        catchUp.ahead?.(press, noArchive, programme);
        catchUp.ahead?.(press, channel, programme);
        expect(ahead.mock.calls).toEqual([[press, programme, archived]]);
        for (const other of [
            { startTimestamp: start - 86400 },
            { stopTimestamp: start + 7200 },
        ])
            expect(catchUp.canWatch(channel, { ...programme, ...other })).toBe(
                false
            );
        catchUp.watch({ ...channel, epgKey: 'stale-copy' }, programme, [
            channel,
        ]);
        catchUp.watch(channel, programme, [noArchive, channel]);
        service.close();
        catchUp.watch(channel, programme, [channel]);
        // A guide kept built would draw its rows again.
        expect(catchUp.canWatch(channel, programme)).toBe(true);
        expect(play).toHaveBeenCalledTimes(1);
        expect(play).toHaveBeenCalledWith(programme, archived, [
            expect.objectContaining({ xtream_id: two.xtream_id }),
            archived,
        ]);
    });

    it.each([
        { offset: -60, startMinutes: -30, stopMinutes: 30, canWatch: true },
        { offset: 60, startMinutes: -75, stopMinutes: -30, canWatch: false },
        {
            offset: -60,
            startMinutes: -1410,
            stopMinutes: -1380,
            canWatch: false,
        },
        { offset: 60, startMinutes: -1470, stopMinutes: -1410, canWatch: true },
    ])(
        'applies the EPG offset to archive eligibility ($offset min, start $startMinutes min)',
        async ({ offset, startMinutes, stopMinutes, canWatch }) => {
            liveStreams.set([
                { ...one, tv_archive: 1, tv_archive_duration: 1 },
            ]);
            const [channel] = service.channels();
            const now = Math.floor(Date.now() / 1000);
            const start = now + startMinutes * 60;
            const stop = now + stopMinutes * 60;
            load.mockResolvedValue([program(101, start, stop)]);
            const result = await service.loadPrograms({
                channels: [channel],
                fromMs: start * 1000,
                toMs: stop * 1000,
            });
            const [programme] = result.get(channel.id)!;
            const play = jest.fn();
            service.bind(jest.fn(), undefined, play);
            epgOffsetMinutes.set(offset);
            expect(service.catchUp?.canWatch(channel, programme)).toBe(
                canWatch
            );
            service.catchUp?.watch(channel, programme, [channel]);
            if (canWatch) {
                expect(play).toHaveBeenCalledWith(
                    expect.objectContaining({
                        startTimestamp: start,
                        stopTimestamp: stop,
                    }),
                    expect.objectContaining({ xtream_id: one.xtream_id }),
                    expect.any(Array)
                );
            } else {
                expect(play).not.toHaveBeenCalled();
            }
        }
    );

    it('strips channel prefixes from guide and search labels without changing their keys', async () => {
        liveStreams.set([{ ...one, title: 'DE: Synthetic Channel' }]);
        const original = service.channels()[0];
        expect(original.name).toBe('DE: Synthetic Channel');
        stripCountryPrefix.set(true);
        expect(service.channels()[0]).toMatchObject({
            id: original.id,
            epgKey: original.epgKey,
            name: 'Synthetic Channel',
        });
        expect(await service.searchPrograms('programme')).toEqual([
            expect.objectContaining({
                channelName: 'Synthetic Channel',
                channelId: original.id,
                channelEpgKey: original.epgKey,
            }),
        ]);
    });

    // The first window, 23 Nov 2026 at 19:09, on Hugo's profile (the prefix
    // stripped): « FR - TF1 HD » and « BE - TF1 HD » both read « TF1 HD » in
    // « Toutes les chaînes » — 16 names twice, two channels each. The prefix
    // stays where it tells two channels apart; a channel's twins are one.
    it('keeps the prefix where stripping it would give two channels one name', async () => {
        const channel = (
            xtream_id: number,
            category_id: number,
            title: string
        ) => ({
            ...two,
            id: xtream_id,
            xtream_id,
            category_id,
            title,
        });
        liveStreams.set([
            { ...one, title: 'FR - TF1 HD' },
            channel(102, 8, 'BE - TF1 HD'),
            channel(201, 7, 'FR - ARTE HD'),
            channel(202, 7, 'FR - FRANCE 2 HD'),
            channel(203, 8, 'FR - FRANCE 2 HD'),
            channel(204, 7, 'M6 HD'),
            channel(205, 8, 'FR - M6 HD ◉'),
        ]);
        const names = () => service.channels().map((row) => row.name);
        expect(names()).toEqual([
            'FR - TF1 HD',
            'BE - TF1 HD',
            'FR - ARTE HD',
            'FR - FRANCE 2 HD',
            'M6 HD',
            'FR - M6 HD',
        ]);

        stripCountryPrefix.set(true);
        expect(names()).toEqual([
            'FR - TF1 HD',
            'BE - TF1 HD',
            'ARTE HD',
            'FRANCE 2 HD',
            'M6 HD',
            'FR - M6 HD',
        ]);
        // A group reads each row as « Toutes les chaînes » does.
        service.setScope('7');
        expect(names()).toEqual([
            'FR - TF1 HD',
            'ARTE HD',
            'FRANCE 2 HD',
            'M6 HD',
        ]);
        service.setScope('8');
        expect(names()).toEqual(['BE - TF1 HD', 'FRANCE 2 HD', 'FR - M6 HD']);
        service.setScope('all');

        // The programme search names its channels the same way.
        load.mockImplementation(async (_playlist, id) =>
            id === 102 || id === 201 ? [program(Number(id))] : []
        );
        expect(
            (await service.searchPrograms('programme'))
                .map((hit) => hit.channelName)
                .sort()
        ).toEqual(['ARTE HD', 'BE - TF1 HD']);

        // Off, every name is the provider's, as before.
        stripCountryPrefix.set(false);
        expect(names()).toEqual([
            'FR - TF1 HD',
            'BE - TF1 HD',
            'FR - ARTE HD',
            'FR - FRANCE 2 HD',
            'M6 HD',
            'FR - M6 HD',
        ]);
    });

    // Idea 7 (C104 A+B): the guide lists Direct's channels as its grid does.
    it('leaves out the section titles with nothing to play and writes names without their frames', () => {
        const section = {
            ...two,
            id: 21,
            xtream_id: 201,
            category_id: one.category_id,
            title: '##### SPORT #####',
        };
        const event = {
            ...one,
            id: 22,
            xtream_id: 202,
            title: '##### LIVE EVENT #####',
        };
        liveStreams.set([
            section,
            { ...one, title: 'FR - TF1 FHD ◉' },
            event,
            { ...two, category_id: one.category_id },
        ]);
        const names = () => service.channels().map((channel) => channel.name);
        expect(names()).toEqual([
            'FR - TF1 FHD',
            'LIVE EVENT',
            'Synthetic Channel B',
        ]);
        // The key keeps the provider's guide id: only the words change.
        expect(service.channels()[0].epgKey).toContain('sample.a');

        // Z-A reads the names as written: « LIVE EVENT » between S and F.
        const sortMode = TestBed.inject(XtreamLiveChannelNavigationService)
            .sortMode as ReturnType<typeof signal<string>>;
        sortMode.set('name-desc');
        expect(names()).toEqual([
            'Synthetic Channel B',
            'LIVE EVENT',
            'FR - TF1 FHD',
        ]);
        sortMode.set('server');

        showLiveSectionTitles.set(true);
        expect(names()).toEqual([
            'SPORT',
            'FR - TF1 FHD',
            'LIVE EVENT',
            'Synthetic Channel B',
        ]);
    });

    it('does not read or sort the live catalogue while the guide is closed, for the dock or the rows it keeps', () => {
        service.setScope('8');
        service.close();
        // 5-GUIDE-ROUVRIR-PLEIN-F5: a guide kept built has the rows it opens
        // on next, and keeps them whatever channel is opened meanwhile.
        const rows = service.channels();
        expect(rows.map(({ id }) => id)).toEqual(['101', '102']);
        const sortMode = jest.spyOn(
            TestBed.inject(XtreamLiveChannelNavigationService),
            'sortMode'
        );
        service.setPlayback(one, true);
        expect(service.playingScheduleItems()).toBeNull();
        liveStreams.set([one, hidden]);
        expect(service.channels()).toEqual(rows);
        expect(sortMode).not.toHaveBeenCalled();
        // 5-GUIDE-OUVERT-CHAINE-JOUE-88MS-F5: at rest, it waits with those of now;
        // open, it has them already.
        const times = service.held();
        service.holdRows();
        expect(service.channels().map(({ id }) => id)).toEqual(['101']);
        service.open();
        expect(service.channels().map(({ id }) => id)).toEqual(['101']);
        service.holdRows();
        expect(service.held()).toBe(times + 1);
    });

    it('refreshes the dock schedule for a playing stream outside the guide scope', async () => {
        jest.useFakeTimers();
        try {
            service.setScope('8');
            service.setPlayback(one, true);
            const first = {
                ...program(101),
                title: 'Synthetic Initial Programme',
            };
            const next = {
                ...program(101),
                title: 'Synthetic Updated Programme',
            };
            load.mockResolvedValueOnce([first]).mockResolvedValueOnce([next]);
            TestBed.flushEffects();
            await jest.advanceTimersByTimeAsync(0);
            expect(service.channels().map(({ id }) => id)).toEqual(['102']);
            expect(service.playingSchedule()?.[0].title).toBe(first.title);
            await jest.advanceTimersByTimeAsync(300_000);
            expect(service.playingSchedule()?.[0].title).toBe(next.title);
            const hours = { fromMs: 100_000, toMs: 200_000 };
            expect(service.recoveredPrograms(hours)?.[0]?.title).toBe(
                next.title
            );
            expect(
                service.recoveredPrograms({ fromMs: 200_000, toMs: 300_000 })
            ).toEqual([]);
            expect(load.mock.calls.map(([, streamId]) => streamId)).toEqual([
                101, 101,
            ]);
            jest.setSystemTime(Date.now() + 300_000);
            expect(service.recoveredPrograms(hours)).toBeNull();
            expect(service.playingSchedule()?.[0].title).toBe(next.title);

            service.close();
            TestBed.flushEffects();
            await jest.advanceTimersByTimeAsync(300_000);
            expect(load).toHaveBeenCalledTimes(2);
        } finally {
            jest.useRealTimers();
        }
    });

    it('shares an in-flight and cached grid schedule with the player', async () => {
        // One visible channel: category 8 was locked by default before the
        // parental lock left Aurora (17 Nov 2026).
        liveStreams.set([one, hidden]);
        let finish!: (items: EpgItem[]) => void;
        load.mockImplementationOnce(
            () => new Promise((resolve) => (finish = resolve))
        );
        const rows = service.loadPrograms(everyRow());
        const playing = service.playbackSchedule(one);
        const raw = [program(101)];
        expect(load).toHaveBeenCalledTimes(1);
        finish(raw);
        await rows;
        await expect(playing).resolves.toBe(raw);
        const cached = service.playbackSchedule(one);
        service.close();
        await expect(cached).resolves.toBe(raw);
        expect(load).toHaveBeenCalledTimes(1);
    });

    it('opens again on what it read, except the channels left empty, a new import or a change by hand', async () => {
        load.mockImplementation(async (_playlist, id) =>
            id === 101 ? [program(101)] : []
        );
        const hours = { fromMs: 100_000, toMs: 200_000 };
        const titles = (id: string, window = hours) =>
            service.knownPrograms(id, window)?.map(({ title }) => title);
        // What the rows are drawn with, then what is asked.
        const openings: unknown[] = [];
        const open = async () => {
            service.close();
            service.open();
            load.mockClear();
            const rows = service.channels();
            const drawn = rows.map(({ id }) => titles(id));
            for (const channel of rows)
                await service.loadPrograms({ channels: [channel], ...hours });
            openings.push([drawn, load.mock.calls.map(([, id]) => id)]);
        };
        const leave = jest.spyOn(XtreamGuideScheduleMemory.prototype, 'leave');
        // Direct, left below: the guide's source is another one afterwards.
        const next = service;
        const direct = createEnvironmentInjector(
            [XtreamEpgGuideSourceService],
            TestBed.inject(EnvironmentInjector)
        );
        service = direct.get(XtreamEpgGuideSourceService);

        await open();
        await open();
        imported$.next('https://example.com/guide.xml');
        await open();
        await open();
        edited$.next();
        await open();
        direct.destroy();
        service = next;
        await open();
        // Another catalogue: what came from the last one is not drawn.
        liveStreams.set([one, two, hidden]);
        await open();

        const nothing = [Array(2).fill(undefined), [101, 102]];
        const turn = [nothing, [[['Synthetic Programme'], []], [102]]];
        expect(openings).toEqual([...turn, ...turn, ...turn, nothing]);
        expect(leave).toHaveBeenCalledTimes(1);

        // Another day: « nothing » is believed while the answer is recent.
        const later = { fromMs: 300_000, toMs: 400_000 };
        expect(titles('101', later)).toEqual([]);
        const clock = jest
            .spyOn(Date, 'now')
            .mockReturnValue(Date.now() + 300_001);
        try {
            expect(titles('101')).toEqual(['Synthetic Programme']);
            expect(titles('101', later)).toBeUndefined();
            expect(titles('102', later)).toEqual([]);
        } finally {
            clock.mockRestore();
        }
    });

    it('refreshes the playing copy when a catalogue recheck changes its EPG ID', async () => {
        service.setPlayback(one, true);
        const initial = [program(1)];
        const refreshed = [program(2)];
        load.mockResolvedValueOnce(initial).mockResolvedValueOnce(refreshed);
        TestBed.flushEffects();
        await service.playbackSchedule(one);
        expect(service.playingScheduleItems()).toBe(initial);

        const updated = { ...one, epg_channel_id: 'synthetic.updated' };
        liveStreams.set([updated, two]);
        TestBed.flushEffects();
        await service.playbackSchedule(updated);
        expect(service.playingScheduleItems()).toBe(refreshed);
        service.close();
        expect(service.playingScheduleItems()).toBe(refreshed);
        service.setPlayback(two, true);
        expect(service.playingScheduleItems()).toBeNull();
        expect(load).toHaveBeenCalledTimes(2);
    });

    it('does not replace the playing copy schedule when another category uses a different EPG key', async () => {
        const copy = {
            ...one,
            id: 21,
            category_id: 8,
            epg_channel_id: 'synthetic.copy',
        };
        liveStreams.set([one, copy]);
        load.mockImplementation(async (_playlist, _id, key) => [
            {
                ...program(101),
                title:
                    key === copy.epg_channel_id
                        ? 'Synthetic Copy Programme'
                        : 'Synthetic Original Programme',
            },
        ]);
        service.setPlayback(copy, true);
        TestBed.flushEffects();
        for (const scope of ['8', '7']) {
            service.setScope(scope);
            const rows = await service.loadPrograms(everyRow());
            if (scope === '7')
                expect(rows.get('101')?.[0].title).toBe(
                    'Synthetic Original Programme'
                );
            expect(service.playingSchedule()?.[0].title).toBe(
                'Synthetic Copy Programme'
            );
        }
    });

    // No parental lock any more (Hugo, 17 Nov 2026 at 03:19): only the
    // hidden category stays out.
    it('uses provider stream identity, excludes hidden categories and does no eager schedule work', () => {
        expect(service.channels().map((channel) => channel.id)).toEqual([
            '101',
            '102',
        ]);
        expect(service.channels()[0].epgKey).toBe('7:101:sample.a');
        expect(service.scopes().map((scope) => scope.id)).toEqual([
            'all',
            'favorites',
            '7',
            '8',
        ]);
        expect(service.deferredCoverage).toBe(true);
        expect(load).not.toHaveBeenCalled();
    });

    // C87 A (Hugo, 19 Nov 2026 at 18:39): « Toutes les chaînes » follows
    // Direct's « Tout » — its sort, then the platforms' channels last (C84 A).
    it('puts the streaming platforms last in All Channels, in either sort, and numbers the rows that way', () => {
        const platform = {
            id: 14,
            xtream_id: 104,
            category_id: 10,
            num: 1,
            title: 'Aaa Synthetic Platform Channel',
        };
        visibleCategories.set([...categories, category(10, 'NETFLIX FR')]);
        liveStreams.set([platform, one, two]);
        const sortMode = TestBed.inject(XtreamLiveChannelNavigationService)
            .sortMode as ReturnType<typeof signal<string>>;
        const rows = () =>
            service.channels().map(({ id, number }) => `${number}:${id}`);

        expect(rows()).toEqual(['1:101', '2:102', '3:104']);
        sortMode.set('name-asc');
        expect(rows()).toEqual(['1:101', '2:102', '3:104']);
        sortMode.set('name-desc');
        expect(rows()).toEqual(['1:102', '2:101', '3:104']);

        // The platform's own group and the favorites keep their order; the
        // provider's own number is left as it is.
        service.setScope('10');
        expect(rows()).toEqual(['1:104']);
        expect(liveStreams()[0]).toBe(platform);
        expect(platform.num).toBe(1);
        sortMode.set('server');
    });

    // Idea 3, defect (n), seen by the fifth window in the exe on 23 Nov 2026
    // at 05:07: « Toutes les chaînes » showed « FRANCE 2 » twice — two
    // streams the provider sends under one name, which Direct's tiles show
    // once. The guide keeps the row Direct keeps, and numbers so.
    it('shows a channel sent twice under one name once, as Direct does', () => {
        const twin = {
            id: 15,
            xtream_id: 105,
            category_id: 8,
            title: 'SYNTHETIC  CHANNEL A',
        };
        const twinOfB = {
            id: 16,
            xtream_id: 106,
            category_id: 8,
            title: 'Synthetic Channel B',
        };
        liveStreams.set([one, two, twin, twinOfB]);
        const play = jest.fn();
        service.bind(play);
        const rows = () =>
            service.channels().map(({ id, number }) => `${number}:${id}`);

        expect(rows()).toEqual(['1:101', '2:102']);

        // Within a group too: its first row, as Direct's category shows it.
        service.setScope('8');
        expect(rows()).toEqual(['1:102', '2:105']);

        service.setScope('all');
        service.activate('101');
        expect(play).toHaveBeenCalledWith(one, [one, two]);
    });

    // Seen in the exe on 20 Nov 2026 at 00:28 (`notes/ecrans-1322/
    // verif-cases.md`, « Défauts croisés »): in « Chaînes affichées », DISNEY+
    // PPV came 6th and NETFLIX 24/7 24th, where Direct's column (C84 A) puts
    // the platforms' categories last, each side in its order.
    it('lists the streaming platforms last among the scopes, as Direct does', () => {
        visibleCategories.set([
            category(10, 'DISNEY+ PPV'),
            categories[0],
            category(11, 'NETFLIX 24/7'),
            categories[1],
        ]);

        const ids = () => service.scopes().map((scope) => scope.id);
        expect(ids()).toEqual(['all', 'favorites', '7', '8', '10', '11']);

        // The column's own category sort comes first, the platforms still last.
        const sort = TestBed.inject(PortalCategorySortStateService);
        sort.setMode('name-desc');
        expect(ids()).toEqual(['all', 'favorites', '8', '7', '11', '10']);
        sort.setMode('server');
        localStorage.removeItem(WORKSPACE_CATEGORY_SORT_STORAGE_KEY);
    });

    it('keeps movie favorites with a colliding stream ID out of the live favorites scope', async () => {
        // One visible channel: category 8 was locked by default before the
        // parental lock left Aurora (17 Nov 2026).
        liveStreams.set([one, hidden]);
        await settleFavorites();
        service.setScope('favorites');
        expect(service.channels()).toEqual([]);
    });

    it('lists and searches no channel he hid, but in his favorites (C704 A)', async () => {
        const hiding = TestBed.inject(XtreamHiddenTitlesService);
        const names = () => service.channels().map(({ name }) => name);
        await settleFavorites();
        hiding.hide('live', two.title);
        try {
            expect(names()).toEqual([one.title]);
            service.setScope('8');
            expect(names()).toEqual([]);
            // Searched from there, it is not found elsewhere either.
            load.mockResolvedValue([program(102)]);
            expect(await service.searchPrograms('programme')).toMatchObject([
                { channelId: '101' },
            ]);
            expect(load.mock.calls.map((call) => call[1])).toEqual([101]);

            service.setScope('favorites');
            expect(names()).toEqual([two.title]);
        } finally {
            hiding.unhideAll('live');
        }
        service.setScope('all');
        expect(names()).toEqual([one.title, two.title]);
    });

    it('keeps duplicate stream copies in their respective categories and plays the scoped copy', () => {
        const copy = {
            ...one,
            id: 21,
            category_id: '008',
            title: 'Synthetic Channel A Copy',
        };
        liveStreams.set([one, two, copy]);
        const play = jest.fn();
        service.bind(play);
        expect(
            service.channels().filter((channel) => channel.id === '101')
        ).toHaveLength(1);
        service.setScope('7');
        expect(service.channels()).toEqual([
            expect.objectContaining({ name: one.title }),
        ]);
        const originalKey = service.channels()[0].epgKey;
        service.setScope('8');
        expect(service.channels().map((channel) => channel.name)).toContain(
            copy.title
        );
        service.activate('101');
        expect(play).toHaveBeenCalledWith(
            copy,
            expect.arrayContaining([copy, two])
        );
        play.mockClear();
        service.activate('101', originalKey);
        expect(play).toHaveBeenCalledWith(one, [one]);
    });

    it('keeps uncategorized and unknown-category PWA streams in All Channels', async () => {
        runtime.supportsXtreamSqliteDataSource = false;
        const uncategorized = {
            id: 104,
            xtream_id: 104,
            title: 'Synthetic Unassigned',
        };
        const unknown = {
            id: 105,
            xtream_id: 105,
            category_id: '99',
            title: 'Synthetic Unknown Group',
        };
        liveStreams.set([
            { ...one, category_id: '007' },
            { ...two, category_id: '008' },
            uncategorized,
            unknown,
        ]);
        expect(service.channels().map((channel) => channel.id)).toEqual([
            '101',
            '102',
            '104',
            '105',
        ]);
        service.setScope('7');
        expect(service.channels().map((channel) => channel.id)).toEqual([
            '101',
        ]);
        load.mockImplementation(async (_playlist, id) =>
            id === 104 ? [program(104)] : []
        );
        expect(await service.searchPrograms('programme')).toEqual([
            expect.objectContaining({
                channelName: uncategorized.title,
                channelId: '104',
            }),
        ]);
    });

    it('excludes unresolved favorites and chooses the resolved catalog row among duplicate streams', async () => {
        const copy = {
            ...two,
            id: 22,
            category_id: 7,
            title: 'Synthetic Channel B Copy',
        };
        liveStreams.set([one, copy, { ...two, id: String(two.id) }]);
        favorites = [
            {
                content_id: one.id,
                xtream_id: one.xtream_id,
                category_id: one.category_id,
                type: 'live',
                catalog_status: 'missing',
            },
            {
                content_id: two.id,
                xtream_id: two.xtream_id,
                category_id: two.category_id,
                type: 'live',
                catalog_status: 'present',
            },
        ];
        service.open();
        await settleFavorites();
        service.setScope('favorites');
        expect(service.channels()).toEqual([
            expect.objectContaining({ name: two.title }),
        ]);
    });

    it('uses the resolved PWA favorite category when provider stream IDs repeat', async () => {
        runtime.supportsXtreamSqliteDataSource = false;
        const favorite = {
            ...one,
            id: one.xtream_id,
            category_id: '008',
            title: 'Synthetic Channel A Copy',
            epg_channel_id: 'sample.copy',
        };
        liveStreams.set([{ ...one, id: one.xtream_id }, favorite]);
        favorites = [
            {
                content_id: one.xtream_id,
                xtream_id: one.xtream_id,
                category_id: 8,
                type: 'live',
            },
        ];
        service.open();
        await settleFavorites();
        service.setScope('favorites');
        expect(service.channels()).toEqual([
            expect.objectContaining({ name: favorite.title }),
        ]);
        await service.loadPrograms(everyRow());
        expect(load).toHaveBeenCalledWith(
            playlist,
            one.xtream_id,
            'sample.copy',
            expect.objectContaining({ signal: expect.any(AbortSignal) })
        );
    });

    it('uses a compatible visible copy when the native favorite resolves to a hidden row', async () => {
        const compatible = {
            ...one,
            id: 15,
            title: 'Synthetic Compatible Copy',
            tmdb_id: 10,
            release_year: 2020,
        };
        liveStreams.set([
            one,
            compatible,
            { ...hidden, xtream_id: one.xtream_id },
        ]);
        favorites = [
            {
                content_id: hidden.id,
                xtream_id: one.xtream_id,
                category_id: hidden.category_id,
                type: 'live',
            },
        ];
        isFavorite.mockImplementation(
            async (ref) =>
                ref.identity?.tmdbId === compatible.tmdb_id &&
                ref.identity.releaseYear === compatible.release_year
        );
        service.open();
        service.setScope('favorites');
        await settleFavorites();
        expect(isFavorite.mock.calls).toEqual([
            [
                expect.objectContaining({
                    id: one.id,
                    type: 'live',
                    providerId: one.xtream_id,
                }),
                playlist.id,
            ],
            [
                expect.objectContaining({
                    id: compatible.id,
                    type: 'live',
                    providerId: compatible.xtream_id,
                    identity: {
                        tmdbId: compatible.tmdb_id,
                        releaseYear: compatible.release_year,
                    },
                }),
                playlist.id,
            ],
        ]);
        expect(service.channels()).toEqual([
            expect.objectContaining({ name: compatible.title }),
        ]);
    });

    it('re-resolves a favorite when the visible copy changes while the guide stays open', async () => {
        const copy = {
            ...one,
            id: 24,
            category_id: 8,
            title: 'Synthetic Favorite Copy',
        };
        liveStreams.set([one, copy]);
        favorites = [favoriteOf(one)];
        isFavorite.mockResolvedValue(true);
        service.setScope('favorites');
        await settleFavorites();
        expect(service.channels().map(({ name }) => name)).toEqual([one.title]);

        // Hiding its category changes the visible copy (the parental lock
        // that did this before left Aurora on 17 Nov 2026).
        visibleCategories.set(categories.filter(({ id }) => id !== 7));
        await settleFavorites();
        expect(service.scopeId()).toBe('favorites');
        expect(service.channels().map(({ name }) => name)).toEqual([
            copy.title,
        ]);
        expect(isFavorite).toHaveBeenCalledWith(
            expect.objectContaining({
                id: copy.id,
                type: 'live',
                providerId: copy.xtream_id,
            }),
            playlist.id
        );
    });

    it('refreshes favorite membership after the sync runtime announces a change', async () => {
        runtime.supportsXtreamSqliteDataSource = false;
        favorites = [];
        service.setScope('favorites');
        await settleFavorites();
        expect(service.channels()).toEqual([]);
        expect(getFavorites).toHaveBeenCalledWith(playlist.id, false);

        favorites = [favoriteOf(one)];
        window.dispatchEvent(new Event('iptvnator-favorites-changed'));
        await settleFavorites();
        expect(service.channels().map(({ id }) => id)).toEqual(['101']);
    });

    // The parental lock left Aurora (Hugo, 17 Nov 2026 at 03:19): the store
    // no longer withholds its catalog, so hiding is what removes a category.
    it('falls back to All Channels when the browsed category becomes hidden', () => {
        service.setScope('8');
        expect(service.scopeId()).toBe('8');
        visibleCategories.set(categories.filter(({ id }) => id !== 8));
        expect(service.scopeId()).toBe('all');
        expect(service.channels().map(({ id }) => id)).toEqual(['101']);
    });

    it('keeps successful search matches on both sides of a failed channel', async () => {
        const third = {
            id: 14,
            xtream_id: 104,
            category_id: 7,
            title: 'Synthetic Channel C',
        };
        liveStreams.set([one, two, third]);
        load.mockImplementation(async (_playlist, id) => {
            if (id === 102) throw new Error('synthetic provider failure');
            return [program(Number(id))];
        });
        const report = jest.fn();
        expect(
            (await service.searchPrograms('programme', undefined, report)).map(
                (hit) => hit.channelId
            )
        ).toEqual(['101', '104']);
        expect(report).toHaveBeenNthCalledWith(1, {
            checked: 1,
            total: 3,
            matches: [expect.objectContaining({ channelId: '101' })],
        });
    });

    it('loads full schedules with the shared source-priority resolver and clips by overlap', async () => {
        // One visible channel: category 8 was locked by default before the
        // parental lock left Aurora (17 Nov 2026).
        liveStreams.set([one, hidden]);
        load.mockResolvedValue([
            program(101, 0, 100),
            program(101, 100, 200),
            program(101, 200, 300),
        ]);
        const result = await service.loadPrograms(everyRow());
        expect(result.get('101')).toHaveLength(1);
        expect(load).toHaveBeenCalledWith(
            playlist,
            101,
            'sample.a',
            expect.objectContaining({ signal: expect.any(AbortSignal) })
        );
        const report = jest.fn();
        const coverage = await service.loadCoverage(everyRow(), report);
        expect([...coverage]).toEqual(['101']);
        expect(report).toHaveBeenCalledWith('101', result.get('101'));
        expect(load).toHaveBeenCalledTimes(1);

        // Another day comes from what was read: the provider is not asked.
        const nextDay = await service.loadPrograms({
            channels: service.channels(),
            fromMs: 200000,
            toMs: 300000,
        });
        expect(nextDay.get('101')).toHaveLength(1);
        expect(nextDay.get('101')).not.toEqual(result.get('101'));
        expect(load).toHaveBeenCalledTimes(1);
    });

    it('reads the guide of its sister for a row without one, under its own number', async () => {
        liveStreams.set([two, hidden]);
        liveLines.set(
            eachRowItsLine({
                oneLine: signal(true),
                guideLenderOf: (row) =>
                    row.xtream_id === two.xtream_id ? one : null,
            })
        );
        await service.loadCoverage(everyRow());
        expect(answeredHere).toHaveBeenCalledWith(['sample.a']);
        expect(load).toHaveBeenCalledTimes(1);
        expect(load).toHaveBeenCalledWith(
            playlist,
            102,
            'sample.a',
            expect.objectContaining({ guideStreamId: 101 })
        );

        // « Une seule ligne par chaîne » turned off: nothing is lent any more.
        liveLines.set(eachRowItsLine());
        await service.loadCoverage(everyRow());
        expect(load).toHaveBeenCalledTimes(2);
        expect(load.mock.lastCall?.[3]).not.toHaveProperty('guideStreamId');
    });

    it('searches eligible channels outside the current scope and never queries hidden channels', async () => {
        service.setScope('7');
        load.mockImplementation(async (_playlist, id) =>
            id === 102 ? [program(102)] : []
        );
        // Idea 57: the guide on this PC, asked at the provider's clock. While
        // the letters are typed, one search at a time, and the provider asked
        // nothing (first here: a search over, its pause would hide a request).
        const asked = jest.fn().mockResolvedValue([]);
        Object.assign(window, { electron: { dbSearchProgrammes: asked } });
        epgOffsetMinutes.set(60);
        const typed = new Promise<void>(() => undefined);
        void service.searchPrograms('else', undefined, undefined, typed);
        void service.searchPrograms('elsewhere', undefined, undefined, typed);
        expect(asked).toHaveBeenCalledTimes(1);
        await new Promise((resolve) => setTimeout(resolve));
        expect(load).not.toHaveBeenCalled();
        Reflect.deleteProperty(window, 'electron');
        const [{ ahead, nowMs }] = asked.mock.calls[0];
        expect(ahead).toEqual([101]);
        expect(Math.round((Date.now() - nowMs) / 60_000)).toBe(60);

        expect(await service.searchPrograms('programme')).toMatchObject([
            { channelId: '102', channelName: two.title },
        ]);
        expect(load.mock.calls.map((call) => call[1])).toEqual([101, 102]);
    });

    it('reads what this PC knows before asking the provider, in a search and in the coverage check', async () => {
        liveStreams.set([one, { ...two, epg_channel_id: ' sample.b ' }]);
        answeredHere.mockResolvedValue(new Set(['sample.b']));
        load.mockImplementation(async (_playlist, id) =>
            id === 102 ? [program(102)] : []
        );
        const report = jest.fn();
        await service.searchPrograms('programme', undefined, report);
        expect(load.mock.calls.map(([, id]) => id)).toEqual([102, 101]);
        expect(report.mock.calls[0][0]).toMatchObject({
            matches: [{ channelId: '102' }],
            checked: 1,
            total: 2,
        });

        sourceRevision.update((value) => value + 1);
        load.mockClear();
        const coverage = await service.loadCoverage(everyRow());
        expect(load.mock.calls.map(([, id]) => id)).toEqual([102, 101]);
        expect([...coverage]).toEqual(['102']);

        // The category looked at stays ahead of what this PC knows elsewhere.
        service.setScope('7');
        sourceRevision.update((value) => value + 1);
        load.mockClear();
        await service.searchPrograms('programme');
        expect(load.mock.calls.map(([, id]) => id)).toEqual([101, 102]);

        // A search given up asks this PC for nothing more.
        answeredHere.mockClear();
        const controller = new AbortController();
        const given = service.searchPrograms('programme', controller.signal);
        controller.abort();
        await expect(given).rejects.toMatchObject({ name: 'AbortError' });
        expect(answeredHere).toHaveBeenCalledTimes(1);
    });

    it('searches distinct schedules and identifies the copy that produced the hit', async () => {
        const copy = {
            ...one,
            id: 21,
            category_id: 8,
            epg_channel_id: 'synthetic.copy',
        };
        liveStreams.set([one, copy]);
        service.setScope('all');
        expect(service.channels()).toHaveLength(1);
        load.mockImplementation(async (_playlist, _id, epgKey) =>
            epgKey === copy.epg_channel_id ? [program(copy.xtream_id)] : []
        );
        const [hit] = await service.searchPrograms('programme');
        expect(hit.channelId).toBe(service.channels()[0].id);
        expect(hit.channelEpgKey).not.toBe(service.channels()[0].epgKey);
        service.setScope('8');
        expect(hit.channelEpgKey).toBe(service.channels()[0].epgKey);
    });

    it('counts an equivalent airing once before limiting programme matches', async () => {
        const copy = {
            ...one,
            id: 21,
            category_id: 8,
            epg_channel_id: 'synthetic.copy',
        };
        const common = Array.from({ length: 12 }, (_, index) =>
            program(101, 100 + index * 100, 200 + index * 100)
        );
        liveStreams.set([one, copy, two]);
        service.setScope('7');
        const firstCopy = service.channels()[0].epgKey;
        load.mockImplementation(async (_playlist, id, epgKey) =>
            id === 102
                ? [program(102)]
                : epgKey === copy.epg_channel_id
                  ? [...common, program(101, 1500, 1600)]
                  : common
        );
        const matches = await service.searchPrograms('programme');
        expect(matches).toHaveLength(14);
        expect(
            matches.slice(0, 12).map((match) => match.channelEpgKey)
        ).toEqual(Array(12).fill(firstCopy));
        expect(matches[12]).toMatchObject({
            channelId: '101',
            program: { startTimestamp: 1500 },
        });
        expect(matches[12].channelEpgKey).not.toBe(firstCopy);
        expect(matches[13].channelId).toBe('102');
    });

    // The lock of the cause (5-GUIDE-CHERCHER-REPLIE-TOUT-F6): each pause in
    // the typing folded every title and description read so far again.
    it('reads each programme once, however many words are searched', async () => {
        const [{ program: hit }] = await service.searchPrograms('programme');
        const readAgain = jest.fn();
        Object.defineProperty(hit, 'desc', { get: readAgain });

        for (const typed of ['program', 'DESCRIPTION'])
            expect((await service.searchPrograms(typed))[0].program).toBe(hit);
        expect(await service.searchPrograms('elsewhere')).toHaveLength(0);
        expect(readAgain).not.toHaveBeenCalled();
    });

    it('filters confirmed empty schedules and continues after a failed lookup', async () => {
        // Its own name: under one's, it would be one's twin (idea 3).
        const third = {
            ...one,
            id: 14,
            xtream_id: 104,
            title: 'Synthetic Channel C',
        };
        liveStreams.set([one, two, third]);
        load.mockImplementation(async (_playlist, id) => {
            if (id === 101) throw new Error('synthetic provider failure');
            return id === 104 ? [program(104)] : [];
        });
        const report = jest.fn();
        const coverage = await service.loadCoverage(everyRow(), report);
        expect([...coverage]).toEqual(['101', '104']);
        expect(report).toHaveBeenCalledWith('101', null);
        expect(report).toHaveBeenCalledWith('102', []);
    });

    it('discards replies and stops scans after changing the playlist or guide source', async () => {
        // One visible channel: category 8 was locked by default before the
        // parental lock left Aurora (17 Nov 2026).
        liveStreams.set([one, hidden]);
        let finish!: (items: EpgItem[]) => void;
        load.mockImplementation(
            () => new Promise((resolve) => (finish = resolve))
        );
        const request = service.searchPrograms('programme');
        const rejected = expect(request).rejects.toMatchObject({
            name: 'AbortError',
        });
        currentPlaylist.set({ ...playlist, id: 'another-synthetic-portal' });
        finish([program(101)]);
        await rejected;
        expect(load).toHaveBeenCalledTimes(1);
        load.mockResolvedValue([program(101)]);
        service.open();
        await service.loadPrograms(everyRow());
        sourceRevision.update((value) => value + 1);
        // The player neither: not what the last guide said.
        await service.playbackSchedule(one);
        expect(load).toHaveBeenCalledTimes(3);
    });

    it('cancels a catalogue search when the user clears the query or closes the guide', async () => {
        let finish!: (items: EpgItem[]) => void;
        load.mockImplementation(
            () => new Promise((resolve) => (finish = resolve))
        );
        const controller = new AbortController();
        const request = service.searchPrograms('programme', controller.signal);
        const rejected = expect(request).rejects.toMatchObject({
            name: 'AbortError',
        });
        controller.abort();
        finish([program(101)]);
        await rejected;
        const play = jest.fn();
        service.bind(play);
        service.close();
        service.activate('101');
        expect(play).not.toHaveBeenCalled();
    });

    // C125 (Hugo, 24 Nov 2026 at 18:32: « si on peut totalement la
    // supprimer »): the recordings left Aurora, so the Xtream guide no longer
    // hands a row's stream over to « Programmer l'enregistrement ».
    it('gives the guide no stream to record (C125)', () => {
        const row = service.channels().find((channel) => channel.id === '101');
        expect(row).toBeDefined();
        expect('recordingTarget' in service).toBe(false);
        expect(constructLiveUrl).not.toHaveBeenCalledWith(
            expect.anything(),
            101,
            'ts'
        );
    });
});
