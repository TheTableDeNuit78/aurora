import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import {
    XtreamApiService,
    XtreamUrlService,
} from '@iptvnator/portal/xtream/data-access';
import { StalkerSessionService } from '@iptvnator/portal/stalker/data-access';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import {
    DataService,
    EpgPreferencesService,
    EpgSourceSettingsService,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { EpgItem, EpgProgram, Playlist } from '@iptvnator/shared/interfaces';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import {
    KEPT_LIVE_PROGRAMS_LIMIT,
    KeptLiveProgramsService,
} from './kept-live-programs.service';
import { StreamResolverService } from './stream-resolver.service';

/**
 * Portal guides without the desktop XMLTV bridge (browser PWA, #1683):
 * Xtream and Stalker lookups depend on `supportsProviderEpg`, XMLTV lookups
 * on `supportsProgramLookup`. Kept apart from `stream-resolver.service.spec.ts`,
 * which sits at the test line cap.
 */
describe('StreamResolverService provider EPG', () => {
    const nowSeconds = Math.floor(Date.now() / 1000);
    const xtreamItem = {
        uid: 'xtream::xtream-1::1',
        name: 'Xtream Live',
        contentType: 'live',
        sourceType: 'xtream',
        playlistId: 'xtream-1',
        playlistName: 'Xtream',
        xtreamId: 1,
        tvgId: 'xtream.tv',
        logo: 'xtream.png',
    } satisfies UnifiedCollectionItem;
    const xtreamXmltvItem = {
        ...xtreamItem,
        epgChannelId: 'xtream.xmltv',
    } satisfies UnifiedCollectionItem;
    const stalkerItem = {
        uid: 'stalker::stalker-1::77',
        name: 'Stalker Channel',
        contentType: 'live',
        sourceType: 'stalker',
        playlistId: 'stalker-1',
        playlistName: 'Stalker',
        stalkerId: '77',
        tvgId: '77',
        stalkerCmd: 'ffmpeg http://stalker/77',
    } satisfies UnifiedCollectionItem;
    const m3uItem = {
        uid: 'm3u::m3u-1::news',
        name: 'M3U News',
        contentType: 'live',
        sourceType: 'm3u',
        playlistId: 'm3u-1',
        playlistName: 'M3U',
        tvgId: 'news.tv',
        streamUrl: 'https://m3u.example.com/news.m3u8',
    } satisfies UnifiedCollectionItem;
    const playlists: Record<string, Partial<Playlist>> = {
        'xtream-1': {
            _id: 'xtream-1',
            serverUrl: 'https://xtream.example.com',
            username: 'user',
            password: 'pass',
        },
        'stalker-1': {
            _id: 'stalker-1',
            portalUrl: 'https://stalker.example.com/portal.php',
            macAddress: '00:11:22:33:44:55',
            isFullStalkerPortal: false,
        },
    };
    const xtreamListing = (title: string) => ({
        id: '1',
        epg_id: '',
        title,
        description: `${title} description`,
        lang: '',
        start: new Date((nowSeconds - 60) * 1000).toISOString(),
        end: new Date((nowSeconds + 60) * 1000).toISOString(),
        stop: new Date((nowSeconds + 60) * 1000).toISOString(),
        channel_id: '1',
        start_timestamp: String(nowSeconds - 60),
        stop_timestamp: String(nowSeconds + 60),
    });
    const programOnThisPc = (channel: string, title: string) => ({
        start: new Date((nowSeconds - 60) * 1000).toISOString(),
        stop: new Date((nowSeconds + 60) * 1000).toISOString(),
        channel,
        title,
        desc: null,
        category: null,
    });
    const stalkerShortEpg = {
        js: [
            {
                id: '10',
                name: 'Stalker Now',
                descr: 'Current Stalker program',
                time: '2026-03-26T11:00:00.000Z',
                time_to: '2026-03-26T12:00:00.000Z',
                ch_id: '77',
                start_timestamp: String(nowSeconds - 60),
                stop_timestamp: String(nowSeconds + 60),
            },
        ],
    };

    let service: StreamResolverService;
    let runtime: { supportsProviderEpg: boolean };
    let epgBridge: {
        supportsProgramLookup: boolean;
        getChannelPrograms: jest.Mock;
        getCurrentProgramsBatch: jest.Mock;
        getEpgMapping: jest.Mock;
        getEpgMappingsBatch: jest.Mock;
    };
    let preferUploaded: boolean;
    let xtreamApi: { getShortEpg: jest.Mock; getFullEpg: jest.Mock };
    let dataService: { sendIpcEvent: jest.Mock };

    beforeEach(() => {
        runtime = { supportsProviderEpg: true };
        preferUploaded = false;
        epgBridge = {
            supportsProgramLookup: false,
            getChannelPrograms: jest.fn().mockResolvedValue([]),
            getCurrentProgramsBatch: jest.fn().mockResolvedValue({}),
            getEpgMapping: jest.fn().mockResolvedValue(null),
            getEpgMappingsBatch: jest.fn().mockResolvedValue(null),
        };
        xtreamApi = {
            getShortEpg: jest
                .fn()
                .mockResolvedValue([xtreamListing('Xtream Now')]),
            getFullEpg: jest.fn().mockResolvedValue([]),
        };
        dataService = {
            sendIpcEvent: jest.fn(
                async (
                    _type: string,
                    request: { params: { action: string } }
                ) =>
                    request.params.action === 'create_link'
                        ? {
                              js: {
                                  cmd: 'ffmpeg http://cdn.example.com/tmp/77.m3u8',
                              },
                          }
                        : stalkerShortEpg
            ),
        };

        TestBed.configureTestingModule({
            providers: [
                StreamResolverService,
                {
                    provide: PlaylistsService,
                    useValue: {
                        getPlaylistById: jest.fn((id: string) =>
                            of(playlists[id])
                        ),
                    },
                },
                { provide: XtreamApiService, useValue: xtreamApi },
                {
                    provide: XtreamUrlService,
                    useValue: {
                        constructLiveUrl: jest.fn(
                            () => 'https://xtream.example.com/live/1'
                        ),
                        constructAutoLiveTsUrl: jest.fn(),
                    },
                },
                { provide: DataService, useValue: dataService },
                {
                    provide: SettingsStore,
                    useValue: {
                        resolvedEpgOffsetMinutes: () => 0,
                        preferUploadedEpgOverXtream: () => preferUploaded,
                    },
                },
                { provide: EpgRuntimeBridgeService, useValue: epgBridge },
                { provide: RuntimeCapabilitiesService, useValue: runtime },
                {
                    provide: StalkerSessionService,
                    useValue: {
                        getCachedToken: jest.fn(() => null),
                        ensureToken: jest
                            .fn()
                            .mockResolvedValue({ token: null }),
                        makeAuthenticatedRequest: jest.fn(),
                    },
                },
            ],
        });

        service = TestBed.inject(StreamResolverService);
    });

    it('reloads collection programmes after a global off/on cycle', async () => {
        await service.loadEpgForItems([xtreamItem]);
        const preferences = TestBed.inject(EpgPreferencesService);
        await preferences.apply(false);
        await preferences.apply(true);
        xtreamApi.getShortEpg.mockResolvedValue([
            xtreamListing('Fresh programme'),
        ]);
        const programs = await service.loadEpgForItems([xtreamItem]);
        expect(xtreamApi.getShortEpg).toHaveBeenCalledTimes(2);
        expect(
            [...programs.values()].some(
                (program) => program?.title === 'Fresh programme'
            )
        ).toBe(true);
    });

    it('does not cache an empty answer from a retired collection request', async () => {
        const preferences = TestBed.inject(EpgPreferencesService);
        let finish!: (items: ReturnType<typeof xtreamListing>[]) => void;
        let markStarted!: () => void;
        const started = new Promise<void>((resolve) => {
            markStarted = resolve;
        });
        const response = new Promise<ReturnType<typeof xtreamListing>[]>(
            (resolve) => {
                finish = resolve;
            }
        );
        xtreamApi.getShortEpg.mockImplementationOnce(() =>
            preferences.run(() => {
                markStarted();
                return response;
            }, [])
        );
        const retired = service.loadEpgForItems([xtreamItem]);
        await started;
        await preferences.apply(false);
        await preferences.apply(true);
        finish([xtreamListing('Retired programme')]);
        await retired;
        xtreamApi.getShortEpg.mockResolvedValue([
            xtreamListing('Fresh programme'),
        ]);
        const programs = await service.loadEpgForItems([xtreamItem]);
        expect(xtreamApi.getShortEpg).toHaveBeenCalledTimes(2);
        expect(
            [...programs.values()].some(
                (program) => program?.title === 'Fresh programme'
            )
        ).toBe(true);
    });

    it.each(['xtream', 'stalker'] as const)(
        'resolves %s playback while the guide is still pending',
        async (source) => {
            jest.useFakeTimers();
            try {
                xtreamApi.getFullEpg.mockReturnValue(
                    new Promise(() => {
                        /* A provider that never answers. */
                    })
                );
                dataService.sendIpcEvent.mockImplementation(
                    async (
                        _type: string,
                        request: { params: { action: string } }
                    ) =>
                        request.params.action === 'create_link'
                            ? {
                                  js: {
                                      cmd: 'ffmpeg http://cdn.example.com/live.m3u8',
                                  },
                              }
                            : new Promise(() => {
                                  /* A provider that never answers. */
                              })
                );
                const resolved = jest.fn();
                void service
                    .resolveLiveDetail(
                        source === 'xtream' ? xtreamItem : stalkerItem,
                        { includeEpg: false }
                    )
                    .then(resolved);
                for (let i = 0; i < 50; i++) await Promise.resolve();
                expect(resolved).toHaveBeenCalledWith(
                    expect.objectContaining({
                        playback: expect.objectContaining({ isLive: true }),
                    })
                );
                expect(xtreamApi.getFullEpg).not.toHaveBeenCalled();
                expect(
                    dataService.sendIpcEvent.mock.calls.every(
                        ([, payload]) => payload.params.action === 'create_link'
                    )
                ).toBe(true);
            } finally {
                jest.clearAllTimers();
                jest.useRealTimers();
            }
        }
    );

    it('keeps colliding provider IDs separate across playlists and source types', async () => {
        const secondXtream = {
            ...xtreamItem,
            playlistId: 'xtream-2',
            uid: 'other-xtream',
        };
        const secondStalker = {
            ...stalkerItem,
            playlistId: 'stalker-2',
            uid: 'other-stalker',
        };
        playlists['xtream-2'] = {
            ...playlists['xtream-1'],
            _id: 'xtream-2',
            serverUrl: 'https://second.example.com',
        };
        playlists['stalker-2'] = {
            ...playlists['stalker-1'],
            _id: 'stalker-2',
            portalUrl: 'https://second.example.com/portal.php',
        };
        xtreamApi.getShortEpg.mockImplementation(
            async (credentials: { serverUrl: string }) => [
                xtreamListing(credentials.serverUrl),
            ]
        );
        dataService.sendIpcEvent.mockImplementation(
            async (_type: string, request: { url: string }) => ({
                js: [{ ...stalkerShortEpg.js[0], name: request.url }],
            })
        );
        const items = [
            xtreamItem,
            secondXtream,
            stalkerItem,
            secondStalker,
        ].map((item) => ({ ...item, tvgId: 'shared.tv' }));

        const result = await service.loadEpgForItems(items);

        expect(result.size).toBe(4);
        expect(
            result.get(JSON.stringify(['xtream', 'xtream-1', '1']))?.title
        ).toBe('https://xtream.example.com');
        expect(
            result.get(JSON.stringify(['xtream', 'xtream-2', '1']))?.title
        ).toBe('https://second.example.com');
        expect(
            result.get(JSON.stringify(['stalker', 'stalker-1', '77']))?.title
        ).toBe('https://stalker.example.com/portal.php');
        expect(
            result.get(JSON.stringify(['stalker', 'stalker-2', '77']))?.title
        ).toBe('https://second.example.com/portal.php');
        expect(result.has('shared.tv')).toBe(false);
    });

    it('hydrates a Stalker guide without resolving playback a second time', async () => {
        const guide = await service.loadEpgItems(stalkerItem);
        expect(guide[0]?.title).toBe('Stalker Now');
        expect(dataService.sendIpcEvent).toHaveBeenCalledTimes(1);
        expect(dataService.sendIpcEvent).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                silent: true,
                params: expect.objectContaining({ action: 'get_short_epg' }),
            })
        );
    });

    it('keeps collection Stalker EPG transport failures silent', async () => {
        dataService.sendIpcEvent.mockRejectedValue(
            new Error('EPG unsupported')
        );
        await service.loadEpgForItems([stalkerItem]);
        expect(dataService.sendIpcEvent).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ silent: true })
        );
    });

    it('loads Xtream and Stalker rows from the portal without the XMLTV bridge', async () => {
        const epgMap = await service.loadEpgForItems([
            xtreamXmltvItem,
            stalkerItem,
            m3uItem,
        ]);

        expect(
            epgMap.get(JSON.stringify(['xtream', 'xtream-1', '1']))?.title
        ).toBe('Xtream Now');
        expect(
            epgMap.get(JSON.stringify(['stalker', 'stalker-1', '77']))?.title
        ).toBe('Stalker Now');
        // M3U rows need XMLTV, which this runtime does not have.
        expect(epgMap.has('news.tv')).toBe(false);
        expect(epgBridge.getChannelPrograms).not.toHaveBeenCalled();
        expect(epgBridge.getEpgMappingsBatch).not.toHaveBeenCalled();
    });

    it('resolves the Xtream detail guide from the portal without the XMLTV bridge', async () => {
        xtreamApi.getFullEpg.mockResolvedValue([
            xtreamListing('Full Guide Now'),
        ]);

        const detail = await service.resolveLiveDetail(xtreamXmltvItem);

        expect(detail.epgMode).toBe('portal');
        expect(detail.epgItems?.map((item) => item.title)).toEqual([
            'Full Guide Now',
        ]);
        expect(epgBridge.getChannelPrograms).not.toHaveBeenCalled();
        expect(epgBridge.getEpgMapping).not.toHaveBeenCalled();
    });

    it('resolves the Stalker detail guide from the portal without the XMLTV bridge', async () => {
        const detail = await service.resolveLiveDetail(stalkerItem);

        expect(detail.epgMode).toBe('portal');
        expect(detail.epgItems?.map((item) => item.title)).toEqual([
            'Stalker Now',
        ]);
        expect(epgBridge.getEpgMapping).not.toHaveBeenCalled();
    });

    it('loads M3U rows from XMLTV and asks no portal without a portal transport', async () => {
        runtime.supportsProviderEpg = false;
        epgBridge.supportsProgramLookup = true;
        epgBridge.getCurrentProgramsBatch.mockResolvedValue({
            'news.tv': programOnThisPc('news.tv', 'M3U Now'),
        });
        const heard = jest.fn();

        const epgMap = await service.loadEpgForItems(
            [
                m3uItem,
                { ...m3uItem, uid: 'm3u::m3u-1::sport', tvgId: 'sport.tv' },
                xtreamXmltvItem,
                stalkerItem,
            ],
            heard
        );

        expect(epgMap.get('news.tv')?.title).toBe('M3U Now');
        expect(epgMap.get('sport.tv')).toBeNull();
        expect(epgMap.size).toBe(2);
        // One question for every row, never a channel's whole schedule.
        expect(epgBridge.getCurrentProgramsBatch).toHaveBeenCalledTimes(1);
        expect(epgBridge.getCurrentProgramsBatch).toHaveBeenCalledWith(
            ['news.tv', 'sport.tv'],
            { nowMs: expect.any(Number) }
        );
        expect(epgBridge.getChannelPrograms).not.toHaveBeenCalled();
        expect([...heard.mock.calls[0][0].keys()]).toEqual(['news.tv']);
        expect(epgBridge.getEpgMappingsBatch).not.toHaveBeenCalled();
        expect(xtreamApi.getShortEpg).not.toHaveBeenCalled();
        expect(xtreamApi.getFullEpg).not.toHaveBeenCalled();
        expect(dataService.sendIpcEvent).not.toHaveBeenCalled();
    });

    describe('with a guide on this PC', () => {
        const row = (xtreamId: number, epgChannelId?: string) =>
            ({
                ...xtreamItem,
                uid: `xtream::xtream-1::${xtreamId}`,
                xtreamId,
                epgChannelId,
            }) satisfies UnifiedCollectionItem;
        const rows = [row(1, 'one.xmltv'), row(2, 'two.xmltv'), row(3)];
        const idOf = (key: string) => Number(JSON.parse(key)[2]);
        const titles = (programs: ReadonlyMap<string, EpgProgram | null>) =>
            [...programs]
                .map(([key, program]) => [idOf(key), program?.title ?? null])
                .sort(([a], [b]) => Number(a) - Number(b));
        const settle = async () => {
            for (let i = 0; i < 50; i++) await Promise.resolve();
        };

        beforeEach(() => {
            epgBridge.supportsProgramLookup = true;
            epgBridge.getCurrentProgramsBatch.mockResolvedValue({
                'one.xmltv': programOnThisPc('one.xmltv', 'PC one'),
                'two.xmltv': programOnThisPc('two.xmltv', 'PC two'),
            });
        });

        it('shows it in one question, before any provider answer, then lets the provider correct it', async () => {
            const answer = new Map<number, (items: EpgItem[]) => void>();
            xtreamApi.getShortEpg.mockImplementation(
                (_credentials: unknown, streamId: number) =>
                    new Promise((resolve) => answer.set(streamId, resolve))
            );
            const heard: unknown[] = [];
            const load = service.loadEpgForItems(rows, (known) =>
                heard.push(titles(known))
            );
            await settle();

            // Nothing has answered yet, and two rows are already readable.
            expect(heard).toEqual([
                [
                    [1, 'PC one'],
                    [2, 'PC two'],
                ],
            ]);
            expect(epgBridge.getCurrentProgramsBatch).toHaveBeenCalledTimes(1);
            expect(epgBridge.getCurrentProgramsBatch).toHaveBeenCalledWith(
                ['one.xmltv', 'two.xmltv'],
                { nowMs: expect.any(Number) }
            );
            // The row with nothing to show is asked for first.
            expect([...answer.keys()]).toEqual([3, 1, 2]);

            answer.get(3)?.([xtreamListing('Provider three')]);
            await settle();
            expect(heard[1]).toEqual([[3, 'Provider three']]);
            answer.get(1)?.([xtreamListing('Provider one')]);
            // A provider with nothing to say leaves this PC's guide.
            answer.get(2)?.([]);

            expect(titles(await load)).toEqual([
                [1, 'Provider one'],
                [2, 'PC two'],
                [3, 'Provider three'],
            ]);
            expect(heard).toHaveLength(3);
        });

        it('tells it alone to a page that asks the provider itself', async () => {
            const known = await service.loadEpgOnThisPc([
                ...rows,
                stalkerItem,
                { ...row(1, 'one.xmltv'), contentType: 'movie' },
            ]);

            expect(titles(known)).toEqual([
                [1, 'PC one'],
                [2, 'PC two'],
            ]);
            expect(epgBridge.getCurrentProgramsBatch).toHaveBeenCalledTimes(1);
            expect(xtreamApi.getShortEpg).not.toHaveBeenCalled();
            expect(dataService.sendIpcEvent).not.toHaveBeenCalled();

            await TestBed.inject(EpgPreferencesService).apply(false);
            expect((await service.loadEpgOnThisPc(rows)).size).toBe(0);
            expect(epgBridge.getCurrentProgramsBatch).toHaveBeenCalledTimes(1);
        });

        it('redraws nothing for an answer that says the same', async () => {
            xtreamApi.getShortEpg.mockResolvedValue([xtreamListing('PC one')]);
            const heard = jest.fn();

            await service.loadEpgForItems([rows[0]], heard);

            expect(xtreamApi.getShortEpg).toHaveBeenCalledTimes(1);
            expect(heard).toHaveBeenCalledTimes(1);
        });

        // 5-FAVORIS-DIRECT-EN-COURS-DES-LA-1RE-IMAGE-F4: each page asked
        // again from nothing, its rows empty meanwhile.
        describe('kept for the next page', () => {
            const kept = () => TestBed.inject(KeptLiveProgramsService);
            const keptTitles = () => titles(kept().onAir(rows, Date.now()));

            it('says first what the provider said last, never this PC’s guide in between', async () => {
                let now = nowSeconds * 1000;
                const clock = jest
                    .spyOn(Date, 'now')
                    .mockImplementation(() => now);
                try {
                    const listing = (title: string, from = -60, to = 600) => ({
                        ...xtreamListing(title),
                        start_timestamp: String(nowSeconds + from),
                        stop_timestamp: String(nowSeconds + to),
                    });
                    const answers: Record<number, EpgItem[] | null> = {
                        1: [listing('Provider one')],
                        2: [],
                        3: [listing('Provider three')],
                    };
                    xtreamApi.getShortEpg.mockImplementation(
                        async (_credentials: unknown, streamId: number) => {
                            const items = answers[streamId];
                            if (!items) throw new Error('No answer');
                            return items;
                        }
                    );
                    let heard: unknown[] = [];
                    const visit = async () => {
                        heard = [];
                        // Past what the last answers are trusted for.
                        now += 61_000;
                        return titles(
                            await service.loadEpgForItems(rows, (known) =>
                                heard.push(titles(known))
                            )
                        );
                    };
                    const all = [
                        [1, 'Provider one'],
                        [2, 'PC two'],
                        [3, 'Provider three'],
                    ];
                    const stop = new Date(now + 600_000).toISOString();
                    epgBridge.getCurrentProgramsBatch.mockResolvedValue({
                        'one.xmltv': {
                            ...programOnThisPc('one.xmltv', 'PC one'),
                            stop,
                        },
                        'two.xmltv': {
                            ...programOnThisPc('two.xmltv', 'PC two'),
                            stop,
                        },
                    });
                    expect(await visit()).toEqual(all);
                    expect(keptTitles()).toEqual(all);

                    // Told at once, whole: no title changes, and a failed
                    // request takes nothing away.
                    answers[3] = null;
                    expect(await visit()).toEqual(all);
                    expect(heard).toEqual([all]);
                    expect(xtreamApi.getShortEpg).toHaveBeenCalledTimes(6);

                    // Silent, the provider leaves this PC's guide, as before;
                    // a real answer with nothing on now empties the row.
                    answers[1] = null;
                    answers[3] = [listing('Later', 300, 600)];
                    const last = [
                        [1, 'PC one'],
                        [2, 'PC two'],
                        [3, null],
                    ];
                    expect(await visit()).toEqual(last);
                    expect(keptTitles()).toEqual(last.slice(0, 2));
                } finally {
                    clock.mockRestore();
                }
            });

            it.each(['changed$', 'edited$'] as const)(
                'is forgotten when a guide changes (%s), what an older question still learns included',
                async (change) => {
                    let answer!: (items: EpgItem[]) => void;
                    xtreamApi.getShortEpg.mockReturnValueOnce(
                        new Promise((resolve) => (answer = resolve))
                    );
                    const older = service.loadEpgForItems(rows);
                    await settle();
                    expect(keptTitles()).toHaveLength(2);

                    TestBed.inject(EpgSourceSettingsService)[change].next();
                    expect(keptTitles()).toEqual([]);
                    answer([xtreamListing('From the old guide')]);
                    expect(titles(await older)).toHaveLength(3);
                    expect(keptTitles()).toEqual([]);

                    await service.loadEpgForItems(rows);
                    expect(keptTitles()).toHaveLength(3);
                }
            );

            it('holds the channels heard of last, and shows only what is on in the catalogue', () => {
                const onAir = programOnThisPc('any', 'On air');
                const keep = kept().keeper();
                const hear = (id: number, program: EpgProgram | null) =>
                    keep(
                        new Map([
                            [
                                JSON.stringify(['xtream', 'xtream-1', `${id}`]),
                                program,
                            ],
                        ])
                    );
                const shown = (
                    at = Date.now(),
                    extra: Partial<UnifiedCollectionItem> = {}
                ) =>
                    titles(
                        kept().onAir(
                            rows.map((item) => ({ ...item, ...extra })),
                            at
                        )
                    ).map(([id]) => id);

                for (let id = 1; id <= KEPT_LIVE_PROGRAMS_LIMIT; id++) {
                    hear(id, onAir);
                }
                hear(1, onAir);
                expect(shown()).toEqual([1, 2, 3]);
                hear(KEPT_LIVE_PROGRAMS_LIMIT + 1, onAir);
                expect(shown()).toEqual([1, 3]);
                hear(3, null);
                expect(shown()).toEqual([1]);

                expect(shown(Date.parse(onAir.start))).toEqual([1]);
                expect(shown(Date.parse(onAir.start) - 1)).toEqual([]);
                expect(shown(Date.parse(onAir.stop))).toEqual([]);
                expect(shown(Date.now(), { catalogStatus: 'missing' })).toEqual(
                    []
                );
                hear(1, { ...onAir, stop: 'no date' });
                expect(shown()).toEqual([]);
            });
        });

        it('asks the provider only for the rest when the uploaded guide is preferred', async () => {
            preferUploaded = true;

            const programs = await service.loadEpgForItems(rows);

            expect(
                xtreamApi.getShortEpg.mock.calls.map(([, streamId]) => streamId)
            ).toEqual([3]);
            expect(titles(programs)).toEqual([
                [1, 'PC one'],
                [2, 'PC two'],
                [3, 'Xtream Now'],
            ]);
        });

        it('opens a channel on the provider guide, unless this PC is preferred or alone', async () => {
            epgBridge.getChannelPrograms.mockResolvedValue([
                programOnThisPc('xtream.xmltv', 'On this PC'),
            ]);
            xtreamApi.getFullEpg.mockResolvedValue([xtreamListing('Provider')]);
            const open = async () =>
                (await service.loadEpgItems(xtreamXmltvItem)).map(
                    (item) => item.title
                );

            expect(await open()).toEqual(['Provider']);
            expect(epgBridge.getChannelPrograms).not.toHaveBeenCalled();

            preferUploaded = true;
            expect(await open()).toEqual(['On this PC']);
            expect(xtreamApi.getFullEpg).toHaveBeenCalledTimes(1);

            preferUploaded = false;
            xtreamApi.getFullEpg.mockResolvedValue([]);
            xtreamApi.getShortEpg.mockResolvedValue([]);
            expect(await open()).toEqual(['On this PC']);
            expect(epgBridge.getChannelPrograms).toHaveBeenLastCalledWith(
                'xtream.xmltv'
            );
        });
    });

    it('asks no portal for EPG without a portal transport', async () => {
        runtime.supportsProviderEpg = false;
        epgBridge.supportsProgramLookup = true;

        const detail = await service.resolveLiveDetail(xtreamItem);
        const epgMap = await service.loadEpgForItems([xtreamItem, stalkerItem]);

        expect(detail.epgItems).toEqual([]);
        expect(epgMap.size).toBe(0);
        expect(xtreamApi.getShortEpg).not.toHaveBeenCalled();
        expect(xtreamApi.getFullEpg).not.toHaveBeenCalled();
        expect(dataService.sendIpcEvent).not.toHaveBeenCalled();
    });
});
