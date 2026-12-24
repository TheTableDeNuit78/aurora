import {
    computed,
    createEnvironmentInjector,
    EnvironmentInjector,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, EMPTY, of, Subject, throwError } from 'rxjs';
import { EpgService } from '@iptvnator/epg/data-access';
import {
    DEFAULT_DASHBOARD_RAILS_SETTINGS,
    type EpgProgram,
    type PlaylistMeta,
    type PortalActivityItem,
} from '@iptvnator/shared/interfaces';
import { EpgSourceSettingsService, SettingsStore } from '@iptvnator/services';
import { DashboardDataService } from '@iptvnator/workspace/dashboard/data-access';
import { DashboardLiveEpgPresenter } from './dashboard-live-epg.presenter';
import { DashboardPortalLiveEpgPresenter } from './dashboard-portal-live-epg.presenter';
import { DashboardLiveEpgClock } from './dashboard-live-epg-clock';
import type { DashboardRailCard } from './dashboard-rail.component';

const guideA = 'https://a.example/guide.xml';
const guideB = 'https://b.example/guide.xml';

const m3uPlaylist = (id: string, epgUrls: string[]): PlaylistMeta =>
    ({ _id: id, epgUrls }) as PlaylistMeta;

const card = (overrides: Partial<DashboardRailCard>): DashboardRailCard =>
    ({
        id: 'card',
        title: 'Das Erste HD',
        icon: 'live_tv',
        contentType: 'live',
        link: ['/workspace'],
        ...overrides,
    }) as DashboardRailCard;

const program = (title: string): EpgProgram =>
    ({
        channel: 'ard.de',
        title,
        start: '2026-05-23T10:00:00.000Z',
        stop: '2026-05-23T11:00:00.000Z',
    }) as EpgProgram;

describe('DashboardLiveEpgPresenter', () => {
    let presenter: DashboardLiveEpgPresenter;
    let getCurrentProgramsForChannels: jest.Mock;
    let epgAvailable: BehaviorSubject<boolean>;
    let offsetMinutes: number;
    let playlists: ReturnType<typeof signal<PlaylistMeta[]>>;
    let recentItems: ReturnType<typeof signal<PortalActivityItem[]>>;
    let favoriteLiveItems: ReturnType<typeof signal<PortalActivityItem[]>>;
    let recentLiveItems: ReturnType<typeof signal<PortalActivityItem[]>>;
    let dashboardRails: ReturnType<
        typeof signal<typeof DEFAULT_DASHBOARD_RAILS_SETTINGS>
    >;
    /** Portal answers are the sibling presenter's job; stub it out here. */
    let portal: {
        connect: jest.Mock;
        setVisibleCards: jest.Mock;
        programFor: jest.Mock;
        isPending: jest.Mock;
    };

    const setup = (cards: DashboardRailCard[]) => {
        presenter.connect(signal(cards));
        // `toObservable` pushes through an effect, so the connected cards
        // only reach the lookup once effects run.
        TestBed.tick();
    };

    beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(new Date('2026-05-23T10:30:00.000Z'));
        getCurrentProgramsForChannels = jest.fn(() => of(new Map()));
        epgAvailable = new BehaviorSubject(false);
        offsetMinutes = 0;
        playlists = signal<PlaylistMeta[]>([
            m3uPlaylist('a', [guideA]),
            m3uPlaylist('a2', [guideA]),
            m3uPlaylist('b', [guideB]),
            { _id: 'portal', serverUrl: 'http://portal' } as PlaylistMeta,
        ]);

        recentItems = signal<PortalActivityItem[]>([]);
        favoriteLiveItems = signal<PortalActivityItem[]>([]);
        recentLiveItems = signal<PortalActivityItem[]>([]);
        dashboardRails = signal({ ...DEFAULT_DASHBOARD_RAILS_SETTINGS });
        portal = {
            connect: jest.fn(),
            setVisibleCards: jest.fn(),
            programFor: jest.fn(() => undefined),
            isPending: jest.fn(() => false),
        };

        TestBed.configureTestingModule({
            providers: [
                DashboardLiveEpgClock,
                DashboardLiveEpgPresenter,
                {
                    provide: DashboardPortalLiveEpgPresenter,
                    useValue: portal,
                },
                {
                    provide: DashboardDataService,
                    useValue: {
                        playlists,
                        // The presenter also derives the portal source list.
                        globalRecentItems: recentItems,
                        globalFavoriteLiveItems: favoriteLiveItems,
                        globalRecentLiveItems: recentLiveItems,
                    },
                },
                {
                    provide: EpgService,
                    useValue: {
                        getCurrentProgramsForChannels,
                        epgAvailable$: epgAvailable,
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        resolvedEpgOffsetMinutes: () => offsetMinutes,
                        dashboardRails,
                    },
                },
            ],
        });
        presenter = TestBed.inject(DashboardLiveEpgPresenter);
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it('asks each guide once and lets playlists on the same guide share the lookup', () => {
        setup([
            card({ id: 'a', epgLookupKey: 'ard.de', epgPlaylistId: 'a' }),
            card({ id: 'a2', epgLookupKey: 'zdf.de', epgPlaylistId: 'a2' }),
            card({ id: 'b', epgLookupKey: 'ard.de', epgPlaylistId: 'b' }),
        ]);

        expect(
            getCurrentProgramsForChannels.mock.calls.map(([keys, options]) => [
                keys,
                options.sourceUrls,
            ])
        ).toEqual([
            [['ard.de', 'zdf.de'], [guideA]],
            [['ard.de'], [guideB]],
        ]);
    });

    it('keeps a portal card out of the any-source retry and in its own answer space', () => {
        const portalCard = card({ id: 'p', epgPlaylistId: 'portal' });
        const m3uCard = card({
            id: 'm',
            epgLookupKey: 'Das Erste HD',
            epgPlaylistId: 'guideless',
        });
        getCurrentProgramsForChannels.mockImplementation((keys, options) =>
            of(
                new Map<string, EpgProgram | null>([
                    [
                        'Das Erste HD',
                        program(
                            options.anySourceFallback
                                ? 'From any guide'
                                : 'From Settings only'
                        ),
                    ],
                ])
            )
        );

        setup([m3uCard, portalCard]);

        expect(
            getCurrentProgramsForChannels.mock.calls.map(
                ([, options]) => options.anySourceFallback
            )
        ).toEqual([true, false]);
        // Both resolve against Settings, both key on the same title, and they
        // still do not share an answer.
        expect(presenter.detailsFor(m3uCard)?.nowPlayingTitle).toBe(
            'From any guide'
        );
        expect(presenter.detailsFor(portalCard)?.nowPlayingTitle).toBe(
            'From Settings only'
        );
    });

    // Hugo, 17 Nov 2026 at 20:22: « dans la vitrine que des films et serie
    // pas de direct »: the showcase holds no channel, so none is looked up
    // or pinned for it — only the live rails' cards are.
    it('looks up and pins no channel for the showcase', () => {
        const channel = {
            id: 'ard-hd',
            title: 'Das Erste HD',
            type: 'live',
            source: 'm3u',
            playlist_id: 'a',
            category_id: '',
            xtream_id: 'ard-hd',
            epg_lookup_key: 'ard.de',
        } as PortalActivityItem;
        favoriteLiveItems.set([channel]);
        recentLiveItems.set([{ ...channel, id: 'x-8', xtream_id: 8 }]);

        setup([]);

        expect(getCurrentProgramsForChannels).not.toHaveBeenCalled();
    });

    it('does not borrow a matching XMLTV programme for an unavailable card', () => {
        getCurrentProgramsForChannels.mockReturnValue(
            of(new Map([['Das Erste HD', program('Wrong match')]]))
        );
        setup([
            card({
                id: 'other',
                title: 'Das Erste HD',
                epgPlaylistId: 'a',
                liveEpgSourceKey: 'xtream::a::7',
            }),
        ]);
        expect(getCurrentProgramsForChannels).toHaveBeenCalled();
        expect(
            presenter.detailsFor(
                card({
                    id: 'gone',
                    title: 'Das Erste HD',
                    epgPlaylistId: 'a',
                    catalogStatus: 'missing',
                    liveEpgSourceKey: 'xtream::a::42',
                })
            )
        ).toBeNull();
    });

    it('does not consult cached portal programmes for unavailable cards', () => {
        portal.programFor.mockReturnValue(program('Cached unavailable'));
        expect(
            presenter.detailsFor(
                card({
                    catalogStatus: 'missing',
                    liveEpgSourceKey: 'xtream::a::42',
                })
            )
        ).toBeNull();
        expect(portal.programFor).not.toHaveBeenCalled();
    });

    it('prefers the portal answer and forwards what the portal presenter owns', () => {
        const xmltvCard = card({
            id: 'x',
            epgLookupKey: 'ard.de',
            epgPlaylistId: 'a',
            liveEpgSourceKey: 'xtream::p::7',
        });
        getCurrentProgramsForChannels.mockImplementation(() =>
            of(
                new Map<string, EpgProgram | null>([
                    ['ard.de', program('From XMLTV')],
                ])
            )
        );
        portal.programFor.mockImplementation(
            (key: string | null | undefined) =>
                key === 'xtream::p::7' ? program('From the portal') : undefined
        );

        setup([xmltvCard]);

        expect(presenter.detailsFor(xmltvCard)?.nowPlayingTitle).toBe(
            'From the portal'
        );

        // A portal that answered "nothing on air" falls back to XMLTV.
        portal.programFor.mockReturnValue(null);
        expect(presenter.detailsFor(xmltvCard)?.nowPlayingTitle).toBe(
            'From XMLTV'
        );

        // The placeholder is only for a card still awaiting its FIRST answer.
        getCurrentProgramsForChannels.mockImplementation(() =>
            of(new Map<string, EpgProgram | null>())
        );
        setup([xmltvCard]);
        portal.programFor.mockReturnValue(undefined);
        portal.isPending.mockReturnValue(true);
        expect(presenter.enrich([xmltvCard])[0].nowPlayingState).toBe(
            'pending'
        );
        // An answered card keeps what it has instead of flashing.
        portal.programFor.mockReturnValue(program('Answered'));
        expect(presenter.enrich([xmltvCard])[0].nowPlayingState).toBeNull();
        expect(presenter.enrich([xmltvCard])[0].nowPlayingTitle).toBe(
            'Answered'
        );

        // The portal source list and the hero pin are the presenter's own
        // job; the rails only report what they can see.
        expect(portal.connect).toHaveBeenCalled();
        presenter.setVisibleCards('favorites', [xmltvCard]);
        expect(portal.setVisibleCards).toHaveBeenCalledWith('favorites', [
            xmltvCard,
        ]);
    });

    it('never hands a card the programme another guide resolved for the same id', () => {
        const fromA = card({
            id: 'a',
            epgLookupKey: 'ard.de',
            epgPlaylistId: 'a',
        });
        const fromB = card({
            id: 'b',
            epgLookupKey: 'ard.de',
            epgPlaylistId: 'b',
        });
        getCurrentProgramsForChannels.mockImplementation((keys, options) =>
            of(
                new Map<string, EpgProgram | null>([
                    [
                        'ard.de',
                        program(
                            options.sourceUrls[0] === guideA
                                ? 'Guide A bulletin'
                                : 'Guide B bulletin'
                        ),
                    ],
                ])
            )
        );

        setup([fromA, fromB]);

        expect(presenter.detailsFor(fromA)?.nowPlayingTitle).toBe(
            'Guide A bulletin'
        );
        expect(presenter.detailsFor(fromB)?.nowPlayingTitle).toBe(
            'Guide B bulletin'
        );
    });

    /** One clock tick: the interval fires, then effects flush. */
    const tick = (count = 1) => {
        for (let index = 0; index < count; index++) {
            jest.advanceTimersByTime(30_000);
            TestBed.tick();
        }
    };

    it('asks a guide again once a programme on air has ended', () => {
        const fromA = card({
            id: 'a',
            epgLookupKey: 'ard.de',
            epgPlaylistId: 'a',
        });
        getCurrentProgramsForChannels.mockImplementation(() =>
            of(
                new Map([
                    [
                        'ard.de',
                        {
                            ...program('Short'),
                            stop: '2026-05-23T10:32:00.000Z',
                        },
                    ],
                ])
            )
        );
        setup([fromA]);
        expect(getCurrentProgramsForChannels).toHaveBeenCalledTimes(1);

        // 10:30 → 10:31:30: still on air.
        tick(3);
        expect(getCurrentProgramsForChannels).toHaveBeenCalledTimes(1);

        // The 10:32 tick sees it ended and asks again.
        tick();
        expect(getCurrentProgramsForChannels).toHaveBeenCalledTimes(2);
    });

    it('asks again at least every five minutes while a programme is on air', () => {
        const fromA = card({
            id: 'a',
            epgLookupKey: 'ard.de',
            epgPlaylistId: 'a',
        });
        getCurrentProgramsForChannels.mockImplementation(() =>
            of(new Map([['ard.de', program('Tagesschau')]]))
        );
        setup([fromA]);

        // 10:30 → 10:34:30: the 10:00–11:00 programme is on air and fresh.
        tick(9);
        expect(getCurrentProgramsForChannels).toHaveBeenCalledTimes(1);

        // 10:35: the answer is five minutes old; a guide may have changed.
        tick();
        expect(getCurrentProgramsForChannels).toHaveBeenCalledTimes(2);
    });

    it('asks again at once when a guide import or source change lands', () => {
        const fromA = card({
            id: 'a',
            epgLookupKey: 'ard.de',
            epgPlaylistId: 'a',
        });
        getCurrentProgramsForChannels.mockImplementation(() =>
            of(new Map([['ard.de', program('Tagesschau')]]))
        );
        setup([fromA]);
        expect(getCurrentProgramsForChannels).toHaveBeenCalledTimes(1);

        getCurrentProgramsForChannels.mockImplementation(() =>
            of(new Map([['ard.de', program('Corrected')]]))
        );
        epgAvailable.next(true);
        TestBed.tick();

        expect(getCurrentProgramsForChannels).toHaveBeenCalledTimes(2);
        expect(presenter.detailsFor(fromA)?.nowPlayingTitle).toBe('Corrected');
    });

    // The lock of the cause (5-ACCUEIL-M3U-EN-COURS-DES-LA-1RE-IMAGE-F4): the
    // page opened again showed no programme, then the guide's.
    describe('opened again', () => {
        const channel = card({
            id: 'a',
            epgLookupKey: 'ard.de',
            epgPlaylistId: 'a',
        });
        const answer = (title: string) => new Map([['ard.de', program(title)]]);
        /** The page's next visit: what it provides itself is new. */
        const openAgain = (cards = signal([channel])) => {
            presenter = createEnvironmentInjector(
                [DashboardLiveEpgClock, DashboardLiveEpgPresenter],
                TestBed.inject(EnvironmentInjector)
            ).get(DashboardLiveEpgPresenter);
            presenter.connect(cards);
        };
        const title = () => presenter.detailsFor(channel)?.nowPlayingTitle;

        beforeEach(() => {
            getCurrentProgramsForChannels.mockImplementation(() =>
                of(answer('Tagesschau'))
            );
            setup([channel]);
        });

        it('has the programme in its first picture, and asks for it all the same', () => {
            const asked = new Subject<Map<string, EpgProgram | null>>();
            getCurrentProgramsForChannels.mockReturnValue(asked);
            openAgain();
            expect(title()).toBe('Tagesschau');
            TestBed.tick();
            expect(title()).toBe('Tagesschau');
            expect(getCurrentProgramsForChannels).toHaveBeenCalledTimes(2);

            // The same answer: nothing is drawn again.
            const details = TestBed.runInInjectionContext(() =>
                computed(() => presenter.detailsFor(channel))
            );
            const before = details();
            asked.next(answer('Tagesschau'));
            asked.complete();
            TestBed.tick();
            expect(details()).toBe(before);

            // Another one keeps the last word.
            getCurrentProgramsForChannels.mockReturnValue(
                of(answer('Corrected'))
            );
            epgAvailable.next(true);
            TestBed.tick();
            expect(title()).toBe('Corrected');
        });

        it('has it too when its channels are read after it opened', () => {
            getCurrentProgramsForChannels.mockReturnValue(new Subject());
            const cards = signal<DashboardRailCard[]>([]);
            openAgain(cards);
            TestBed.tick();
            cards.set([channel]);
            TestBed.tick();
            expect(title()).toBe('Tagesschau');
        });

        it.each([
            { offset: 0, shown: undefined },
            // The guide runs an hour ahead: it is still on.
            { offset: 60, shown: 'Tagesschau' },
        ])(
            'shows no programme that ended meanwhile, at the provider clock ($offset min)',
            ({ offset, shown }) => {
                getCurrentProgramsForChannels.mockReturnValue(new Subject());
                jest.setSystemTime(new Date('2026-05-23T11:00:00.000Z'));
                offsetMinutes = offset;
                openAgain();
                TestBed.tick();
                expect(title()).toBe(shown);
            }
        );

        it.each(['changed$', 'edited$'] as const)(
            'forgets it once a guide has changed (%s), what was asked before included',
            (change) => {
                const asked = new Subject<Map<string, EpgProgram | null>>();
                getCurrentProgramsForChannels.mockReturnValue(asked);
                tick(10);
                expect(getCurrentProgramsForChannels).toHaveBeenCalledTimes(2);

                TestBed.inject(EpgSourceSettingsService)[change].next();
                asked.next(answer('Of the guide before'));
                asked.complete();
                getCurrentProgramsForChannels.mockReturnValue(new Subject());
                openAgain();
                TestBed.tick();
                expect(presenter.detailsFor(channel)).toBeNull();
            }
        );
    });

    it('moves progress on every clock tick while the programme is unchanged', () => {
        const fromA = card({
            id: 'a',
            epgLookupKey: 'ard.de',
            epgPlaylistId: 'a',
        });
        getCurrentProgramsForChannels.mockImplementation(() =>
            of(new Map([['ard.de', program('Tagesschau')]]))
        );
        setup([fromA]);
        const progress = TestBed.runInInjectionContext(() =>
            computed(() => presenter.detailsFor(fromA)?.nowPlayingProgress)
        );
        expect(progress()).toBe(50);

        jest.advanceTimersByTime(6 * 60_000);
        TestBed.tick();

        expect(progress()).toBe(60);
    });

    it('keeps the other guides when one lookup is retired or fails mid-tick', () => {
        const fromA = card({
            id: 'a',
            epgLookupKey: 'ard.de',
            epgPlaylistId: 'a',
        });
        const fromB = card({
            id: 'b',
            epgLookupKey: 'ard.de',
            epgPlaylistId: 'b',
        });
        getCurrentProgramsForChannels.mockImplementation((keys, options) =>
            options.sourceUrls[0] === guideA
                ? of(
                      new Map<string, EpgProgram | null>([
                          ['ard.de', program('Guide A bulletin')],
                      ])
                  )
                : // What the EPG source-change guard does to work in flight:
                  // complete without ever emitting.
                  EMPTY
        );

        setup([fromA, fromB]);

        expect(presenter.detailsFor(fromA)?.nowPlayingTitle).toBe(
            'Guide A bulletin'
        );
        expect(presenter.detailsFor(fromB)).toBeNull();

        getCurrentProgramsForChannels.mockImplementation((keys, options) =>
            options.sourceUrls[0] === guideA
                ? of(
                      new Map<string, EpgProgram | null>([
                          ['ard.de', program('Guide A bulletin')],
                      ])
                  )
                : throwError(() => new Error('lookup failed'))
        );
        const callsBeforeTick = getCurrentProgramsForChannels.mock.calls.length;
        jest.advanceTimersByTime(30_000);
        TestBed.tick();
        // Guide B never answered, so the tick asks both guides again.
        expect(getCurrentProgramsForChannels.mock.calls.length).toBe(
            callsBeforeTick + 2
        );

        expect(presenter.detailsFor(fromA)?.nowPlayingTitle).toBe(
            'Guide A bulletin'
        );
        expect(presenter.detailsFor(fromB)).toBeNull();
    });
});
