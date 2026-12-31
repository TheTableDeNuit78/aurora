import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import { of } from 'rxjs';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import {
    OpenedSheetsService,
    PORTAL_SHEET_PREFETCH,
} from '@iptvnator/portal/shared/util';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    CatalogTitleMatchService,
    DatabaseService,
    type DownloadItem,
    DownloadsService,
    TmdbCacheService,
    TmdbEnrichmentService,
    announceContentLanguageChange,
} from '@iptvnator/services';
import type { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import { ActorPagePlaces } from '@iptvnator/ui/shared-portals';
import {
    DETAIL_RETRY_AFTER_RETURN_MS,
    DETAIL_RETRY_EVERY_MS,
} from '../detail-failure-watch';
import { ActorPeopleKept } from './actor-people-kept';
import { ActorsMet } from './actors-met';
import { ACTOR_WAIT_MS } from './actor-person-watch';
import { XtreamActorRouteComponent } from './xtream-actor-route.component';

const person = {
    id: 287,
    name: 'Test Actor',
    combined_credits: {
        cast: [
            {
                id: 550,
                media_type: 'movie',
                title: 'Synthetic Film',
                release_date: '1999-10-15',
            },
        ],
    },
};

const match = (): CatalogTitleMatch => ({
    queryTitle: 'Synthetic Film',
    playlistId: 'pl-de',
    playlistName: 'Portail DE',
    categoryId: 7,
    xtreamId: 42,
    type: 'movie',
    trailingYear: null,
});

const settle = async () => {
    for (let round = 0; round < 3; round++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        TestBed.tick();
    }
};

describe('XtreamActorRouteComponent', () => {
    let matchTitles: jest.Mock;
    const prefetch = jest.fn();

    function create(
        details: object = person,
        extra: {
            store?: object;
            downloads?: object;
            realDownloads?: boolean;
            query?: Record<string, string>;
        } = {}
    ): XtreamActorRouteComponent {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: ActivatedRoute,
                    useValue: {
                        params: of({ personId: '287' }),
                        queryParams: of(extra.query ?? {}),
                        snapshot: {
                            params: { personId: '287' },
                            queryParams: extra.query ?? {},
                        },
                    },
                },
                { provide: Router, useValue: { navigate: jest.fn() } },
                { provide: ActorPagePlaces, useValue: { back: null } },
                provideMockStore({
                    selectors: [
                        { selector: selectAllPlaylistsMeta, value: [] },
                    ],
                }),
                { provide: PORTAL_SHEET_PREFETCH, useValue: { prefetch } },
                {
                    provide: WorkspaceBackNavigationService,
                    useValue: { back: jest.fn() },
                },
                {
                    provide: XtreamStore,
                    useValue: {
                        vodStreams: signal([]),
                        serialStreams: signal([]),
                        currentPlaylist: signal(null),
                        getProgressPercent: () => 0,
                        isWatched: () => false,
                        hasSeriesProgress: () => false,
                        playbackPositions: signal(new Map()),
                        loadAllPositions,
                        ...extra.store,
                    },
                },
                extra.realDownloads
                    ? DownloadsService
                    : {
                          provide: DownloadsService,
                          useValue: {
                              isDownloaded: () => false,
                              loadDownloads,
                              ...extra.downloads,
                          },
                      },
                {
                    provide: TmdbEnrichmentService,
                    useValue: {
                        isEnabled: () => true,
                        language: () => 'fr-FR',
                        getPersonDetails: jest.fn().mockResolvedValue(details),
                    },
                },
                {
                    provide: CatalogTitleMatchService,
                    useValue: { isAvailable: true, matchTitles },
                },
            ],
        });
        TestBed.overrideComponent(XtreamActorRouteComponent, {
            set: { template: '', imports: [] },
        });
        const fixture = TestBed.createComponent(XtreamActorRouteComponent);
        fixture.detectChanges();
        return fixture.componentInstance;
    }

    let loadDownloads: jest.Mock;
    let loadAllPositions: jest.Mock;

    beforeEach(() => {
        prefetch.mockClear();
        matchTitles = jest.fn().mockResolvedValue([match()]);
        loadDownloads = jest.fn().mockResolvedValue(undefined);
        loadAllPositions = jest.fn().mockResolvedValue(undefined);
    });

    // A4 (fiche-acteur.html): what the cards say of a title the account
    // has — its bar, « vu », « Nouveau » (the grid's two weeks, unless it
    // was played), « Sur le disque » — read from this account's positions,
    // its catalog and the downloads.
    it('says where the viewer is with each title the account has', async () => {
        const day = 86_400;
        const now = Math.floor(Date.now() / 1000);
        const film = (id: number, name: string, daysAgo: number) => ({
            stream_id: id,
            name,
            category_id: '1',
            added: String(now - daysAgo * day),
        });
        const percent = signal(
            new Map([
                [11, 62],
                [14, 97],
            ])
        );
        let otherDates = 0;
        // Written out: a spread would read the date itself.
        const notTheirs = {
            stream_id: 15,
            name: 'Not theirs',
            category_id: '1',
            get added() {
                otherDates += 1;
                return String(now);
            },
        };
        const cast = ['Started', 'Fresh', 'Kept', 'Seen', 'Elsewhere'].map(
            (title, index) => ({
                id: index + 1,
                media_type: 'movie',
                title,
                release_date: '2020-01-01',
            })
        );
        const page = create(
            { id: 287, name: 'Test Actor', combined_credits: { cast } },
            {
                store: {
                    vodStreams: signal([
                        film(11, 'Started', 2),
                        film(12, 'Fresh', 2),
                        film(13, 'Kept', 40),
                        film(14, 'Seen', 2),
                        notTheirs,
                    ]),
                    currentPlaylist: signal({ id: 'pl-1' }),
                    getProgressPercent: (id: number) => percent().get(id) ?? 0,
                    isWatched: (id: number) => (percent().get(id) ?? 0) >= 90,
                },
                downloads: {
                    isDownloaded: (
                        id: number,
                        playlistId: string,
                        type: string
                    ) => id === 13 && playlistId === 'pl-1' && type === 'vod',
                },
            }
        );
        await settle();
        const state = (title: string) => {
            const found = page.items().find((item) => item.title === title);
            return {
                progress: found?.progress,
                watched: found?.watched,
                isNew: found?.isNew,
                onDisk: found?.onDisk,
            };
        };

        expect(loadDownloads).toHaveBeenCalled();
        // The Films grid loads the positions; this page may open first (a
        // reload, the search, the home page), so it reads them itself, once.
        expect(loadAllPositions).toHaveBeenCalledTimes(1);
        expect(loadAllPositions).toHaveBeenCalledWith('pl-1');
        expect(state('Started')).toEqual({
            progress: 62,
            watched: false,
            isNew: false,
            onDisk: false,
        });
        expect(state('Fresh')).toEqual({
            progress: 0,
            watched: false,
            isNew: true,
            onDisk: false,
        });
        expect(state('Kept')).toEqual({
            progress: 0,
            watched: false,
            isNew: false,
            onDisk: true,
        });
        expect(state('Seen')).toEqual({
            progress: 97,
            watched: true,
            isNew: false,
            onDisk: false,
        });
        // What the account lacks says nothing of it.
        expect(state('Elsewhere')).toEqual({
            progress: undefined,
            watched: undefined,
            isNew: undefined,
            onDisk: undefined,
        });
        // « Nouveau » reads the rows found, never the whole catalog.
        expect(otherDates).toBe(0);

        // A position saved meanwhile shows at once.
        percent.set(new Map([[12, 30]]));
        expect(state('Fresh')).toMatchObject({ progress: 30, isNew: false });
    });

    // The main process tells of a running download twice a second: the whole
    // filmography was matched and sorted again, its cards checked, each time.
    it('is left alone while a download advances, and says « Sur le disque » once it ends', async () => {
        const cast = [
            {
                id: 1,
                media_type: 'movie',
                title: 'Kept',
                release_date: '2020-01-01',
            },
        ];
        const page = create(
            { id: 287, name: 'Test Actor', combined_credits: { cast } },
            {
                realDownloads: true,
                store: {
                    vodStreams: signal([
                        { stream_id: 13, name: 'Kept', category_id: '1' },
                    ]),
                    currentPlaylist: signal({ id: 'pl-1' }),
                },
            }
        );
        await settle();
        const { downloads } = TestBed.inject(DownloadsService);
        const running: DownloadItem = {
            id: 1,
            playlistId: 'pl-1',
            xtreamId: 13,
            contentType: 'vod',
            title: 'Kept',
            url: 'https://example.com/13.mkv',
            filePath: 'C:/films/kept.mkv',
            status: 'downloading',
        };
        downloads.set([running]);
        const shown = page.items();
        expect(shown).toMatchObject([{ available: true, onDisk: false }]);

        for (const bytesDownloaded of [1_000, 2_000, 3_000]) {
            downloads.set([{ ...running, bytesDownloaded }]);
            expect(page.items()).toBe(shown);
        }

        downloads.set([{ ...running, status: 'completed' }]);
        expect(page.items()).toMatchObject([{ onDisk: true }]);
    });

    // Idée 22, C106 A (Hugo, 22 Nov 2026 at 15:48): « Nouveau » leaves a
    // title once its sheet was opened on the account, as on Films.
    it('drops « Nouveau » from a title whose sheet was opened on the account', async () => {
        localStorage.clear();
        const added = String(Math.floor(Date.now() / 1000) - 2 * 86_400);
        const cast = [
            { id: 1, media_type: 'movie', title: 'Fresh film' },
            { id: 2, media_type: 'movie', title: 'Opened film' },
            { id: 3, media_type: 'tv', name: 'Fresh series' },
        ].map((credit) => ({ ...credit, release_date: '2020-01-01' }));
        const page = create(
            { id: 287, name: 'Test Actor', combined_credits: { cast } },
            {
                store: {
                    vodStreams: signal(
                        [
                            { stream_id: 21, name: 'Fresh film', added },
                            { stream_id: 22, name: 'Opened film', added },
                        ].map((film) => ({ ...film, category_id: '1' }))
                    ),
                    serialStreams: signal([
                        {
                            series_id: 23,
                            name: 'Fresh series',
                            category_id: '1',
                            added,
                        },
                    ]),
                    currentPlaylist: signal({ id: 'pl-1' }),
                },
            }
        );
        const sheets = TestBed.inject(OpenedSheetsService);
        sheets.markOpened('pl-1', 'movie', 22);
        // Another account's sheet, or a film's under the series' id.
        sheets.markOpened('pl-2', 'movie', 21);
        sheets.markOpened('pl-1', 'movie', 23);
        await settle();
        const isNew = (title: string) =>
            page.items().find((item) => item.title === title)?.isNew;

        expect(isNew('Fresh film')).toBe(true);
        expect(isNew('Opened film')).toBe(false);
        expect(isNew('Fresh series')).toBe(true);

        // A sheet opened while the page lives: its card follows.
        sheets.markOpened('pl-1', 'series', 23);
        expect(isNew('Fresh series')).toBe(false);
    });

    // A5: the sheet the viewer came from, kept in the address
    // (`?from=movie-550`) so a reload keeps it.
    it('passes on the title the viewer came from', async () => {
        const page = create(person, { query: { from: 'movie-550' } });
        await settle();
        expect(page.origin()).toEqual({ mediaType: 'movie', tmdbId: 550 });
    });

    it('has no origin without a valid one in the address', () => {
        expect(create().origin()).toBeNull();
        TestBed.resetTestingModule();
        expect(
            create(person, { query: { from: 'film-550' } }).origin()
        ).toBeNull();
    });

    // A2b: « ▶ Reprendre « X » » takes the film started most recently, so
    // each film started says when it was last played.
    it('knows when each film started was last played', async () => {
        const cast = ['Started', 'Older', 'Desktop', 'Elsewhere'].map(
            (title, index) => ({
                id: index + 1,
                media_type: 'movie',
                title,
                release_date: '2020-01-01',
            })
        );
        const film = (id: number, name: string) => ({
            stream_id: id,
            name,
            category_id: '1',
        });
        const page = create(
            { id: 287, name: 'Test Actor', combined_credits: { cast } },
            {
                store: {
                    vodStreams: signal([
                        film(11, 'Started'),
                        film(12, 'Older'),
                        film(13, 'Desktop'),
                    ]),
                    currentPlaylist: signal({ id: 'pl-1' }),
                    playbackPositions: signal(
                        new Map([
                            [
                                'vod_11',
                                { updatedAt: '2026-11-20T10:00:00.000Z' },
                            ],
                            ['vod_12', { updatedAt: 'not a date' }],
                            // The desktop database's CURRENT_TIMESTAMP: UTC.
                            ['vod_13', { updatedAt: '2026-11-20 09:30:00' }],
                        ])
                    ),
                },
            }
        );
        await settle();
        const playedAt = (title: string) =>
            page.items().find((item) => item.title === title)?.playedAt;

        expect(playedAt('Started')).toBe(Date.parse('2026-11-20T10:00:00Z'));
        expect(playedAt('Older')).toBeUndefined();
        expect(playedAt('Desktop')).toBe(Date.parse('2026-11-20T09:30:00Z'));
        expect(playedAt('Elsewhere')).toBeUndefined();
    });

    // A2b: « ▶ Lire » and « ▶ Reprendre » open the title's sheet asking it
    // to play — the film's primary button, which resumes a film started.
    it('opens the sheet of a title the account has, asking it to play', async () => {
        const navigate = jest.fn();
        const page = create(person, {
            store: {
                vodStreams: signal([
                    {
                        stream_id: 42,
                        name: 'Synthetic Film',
                        category_id: '7',
                    },
                ]),
                currentPlaylist: signal({ id: 'pl-1' }),
            },
        });
        (
            TestBed.inject(Router) as unknown as { navigate: jest.Mock }
        ).navigate = navigate;
        await settle();
        const film = page.items()[0];

        page.playItem(film);
        expect(navigate).toHaveBeenCalledWith(
            ['/workspace/xtreams', 'pl-1', 'vod', '7', 42],
            { state: { playOnArrival: true } }
        );

        // A click on the card itself only opens it, as before.
        navigate.mockClear();
        page.openItem(film);
        expect(navigate).toHaveBeenCalledWith([
            '/workspace/xtreams',
            'pl-1',
            'vod',
            '7',
            42,
        ]);
        expect(navigate.mock.calls[0]).toHaveLength(1);

        // What the account lacks has nothing to play.
        navigate.mockClear();
        page.playItem({ ...film, title: 'Missing', available: false });
        expect(navigate).not.toHaveBeenCalled();
    });

    // 3R-TENDANCES-TITRE-FR-EN-F5 (Hugo, 10 Dec 2026 at 15:00: « on a
    // toujours un problème sur les noms anglais-français des films et
    // séries »): a provider naming a film in English still has it.
    it('finds a credit by its original title, in the account and under « Tous les portails »', async () => {
        const cast = [
            {
                id: 1,
                media_type: 'movie',
                title: "L'Odyssée",
                original_title: 'The Odyssey',
                release_date: '2026-07-17',
            },
            {
                id: 2,
                media_type: 'movie',
                title: 'Englouti',
                original_title: 'Whalefall',
                release_date: '2026-03-01',
            },
        ];
        matchTitles.mockResolvedValue([
            { ...match(), queryTitle: 'The Odyssey', xtreamId: 7 },
        ]);
        const page = create(
            { id: 287, name: 'Test Actor', combined_credits: { cast } },
            {
                store: {
                    vodStreams: signal([
                        {
                            stream_id: 42,
                            name: 'FR - The Odyssey (2026)',
                            category_id: '7',
                        },
                        { stream_id: 43, name: 'Englouti', category_id: '7' },
                        { stream_id: 44, name: 'Whalefall', category_id: '7' },
                    ]),
                    currentPlaylist: signal({ id: 'pl-1' }),
                },
            }
        );
        await settle();
        // Each card's row, read from the sheet it asks ahead for.
        const rows = () =>
            Object.fromEntries(
                page.items().map((item) => {
                    prefetch.mockClear();
                    page.prefetchItem(item, false);
                    const target = prefetch.mock.calls[0]?.[0] as
                        { playlistId: string; id: number } | undefined;
                    return [
                        item.title,
                        item.available && target
                            ? `${target.playlistId}:${target.id}`
                            : null,
                    ];
                })
            );

        // The title in the app's language wins when both are there.
        expect(rows()).toEqual({ "L'Odyssée": 'pl-1:42', Englouti: 'pl-1:43' });

        page.onScopeChanged('global');
        await settle();
        const asked = matchTitles.mock.calls[0][0] as string[];
        expect([...asked].sort()).toEqual(
            ['Englouti', "L'Odyssée", 'The Odyssey', 'Whalefall'].sort()
        );
        // Each title right before its original one.
        expect(asked.indexOf('The Odyssey')).toBe(
            asked.indexOf("L'Odyssée") + 1
        );
        expect(rows()).toEqual({ "L'Odyssée": 'pl-de:7', Englouti: null });
    });

    // C145 d2 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
    // ect »): the sheet a card opens, asked ahead in the account that has it.
    it('asks ahead for the sheet a card opens, in this account or the other one', async () => {
        const page = create(person, {
            store: {
                vodStreams: signal([
                    {
                        stream_id: 42,
                        name: 'Synthetic Film',
                        category_id: '7',
                    },
                ]),
                currentPlaylist: signal({ id: 'pl-1' }),
            },
        });
        await settle();
        const film = page.items()[0];

        page.prefetchItem(film, false);
        // What the account lacks opens the search: nothing to ask.
        page.prefetchItem(
            { ...film, title: 'Missing', available: false },
            true
        );
        page.onScopeChanged('global');
        await settle();
        page.prefetchItem(page.items()[0], true);

        expect(prefetch.mock.calls).toEqual([
            [
                { playlistId: 'pl-1', kind: 'vod', categoryId: '7', id: 42 },
                false,
            ],
            [{ playlistId: 'pl-de', kind: 'vod', categoryId: 7, id: 42 }, true],
        ]);
    });

    it('opens the other account’s sheet under « Tous les portails », asking it to play', async () => {
        const navigate = jest.fn();
        const page = create();
        (
            TestBed.inject(Router) as unknown as { navigate: jest.Mock }
        ).navigate = navigate;
        await settle();
        page.onScopeChanged('global');
        await settle();
        expect(page.items()[0].available).toBe(true);

        page.playItem(page.items()[0]);
        expect(navigate).toHaveBeenCalledWith(
            ['/workspace/xtreams', 'pl-de', 'vod', 7, 42],
            { state: { playOnArrival: true } }
        );
    });

    // Hugo, 17 Nov 2026 at 20:28-20:30: a film the library holds only in
    // German shown « dans votre bibliothèque », and the change shows at once.
    it('reads the library matches again when "French content only" changes', async () => {
        const page = create();
        await settle();
        page.onScopeChanged('global');
        await settle();
        expect(page.items()[0].available).toBe(true);

        matchTitles.mockResolvedValue([]);
        announceContentLanguageChange();
        TestBed.tick();
        // The cards stay as they are until the new matches come.
        expect(page.items()[0].available).toBe(true);
        await settle();

        expect(matchTitles).toHaveBeenCalledTimes(2);
        expect(page.items()[0].available).toBe(false);
    });

    it('drops matches kept aside, and reads them again when "All portals" opens', async () => {
        const page = create();
        await settle();
        page.onScopeChanged('global');
        await settle();
        page.onScopeChanged('portal');

        matchTitles.mockResolvedValue([]);
        announceContentLanguageChange();
        TestBed.tick();
        await settle();
        expect(matchTitles).toHaveBeenCalledTimes(1);

        page.onScopeChanged('global');
        await settle();
        expect(matchTitles).toHaveBeenCalledTimes(2);
        expect(page.items()[0].available).toBe(false);
    });

    it('drops an answer still on its way when "All portals" was left', async () => {
        let answer: (matches: CatalogTitleMatch[]) => void = () => undefined;
        const page = create();
        await settle();
        matchTitles.mockReturnValueOnce(
            new Promise<CatalogTitleMatch[]>((resolve) => (answer = resolve))
        );
        page.onScopeChanged('global');
        page.onScopeChanged('portal');

        announceContentLanguageChange();
        TestBed.tick();
        answer([match()]);
        await settle();
        expect(page.isMatchingGlobal()).toBe(false);

        matchTitles.mockResolvedValue([]);
        page.onScopeChanged('global');
        await settle();
        expect(page.items()[0].available).toBe(false);
    });

    // « tout les films et series qu'il a fait » (Hugo, 17 Nov 2026 at
    // 13:22): every credit, not the 80 newest; the library is asked for the
    // best known first, so its cap on titles never drops a famous one.
    it('lists every credit and asks the library for the best known first', async () => {
        const cast = Array.from({ length: 85 }, (_, index) => ({
            id: index + 1,
            media_type: 'movie',
            title: `Film ${index + 1}`,
            release_date: `${1940 + index}-01-01`,
            popularity: index === 0 ? 99 : 1,
        }));
        const page = create({
            id: 287,
            name: 'Prolific Actor',
            combined_credits: { cast },
        });
        await settle();
        expect(page.items()).toHaveLength(85);

        page.onScopeChanged('global');
        await settle();
        const asked = matchTitles.mock.calls[0][0] as string[];
        expect(asked).toHaveLength(85);
        // The oldest, but the best known.
        expect(asked[0]).toBe('Film 1');
    });

    // 5-ACTEUR-REVENU-DES-LA-1RE-IMAGE-F4: a Back from a film showed the
    // spinner, then the page.
    describe('opened again', () => {
        const tmdb = (changes: object) =>
            Object.assign(TestBed.inject(TmdbEnrichmentService), changes);
        const answers = (answer: object | null) =>
            tmdb({ getPersonDetails: jest.fn().mockResolvedValue(answer) });
        const reopen = (personId = '287'): XtreamActorRouteComponent => {
            const params = { personId };
            Object.assign(TestBed.inject(ActivatedRoute), {
                params: of(params),
                snapshot: { params, queryParams: {} },
            });
            const fixture = TestBed.createComponent(XtreamActorRouteComponent);
            fixture.detectChanges();
            return fixture.componentInstance;
        };
        const drawn = (page: XtreamActorRouteComponent) => [
            page.isLoading(),
            page.profile()?.name,
            page
                .items()
                .map(({ title }) => title)
                .sort(),
        ];

        beforeEach(async () => {
            create();
            await settle();
        });

        it('draws at once what it showed last, and TMDB has the last word', async () => {
            const before = [false, 'Test Actor', ['Synthetic Film']];
            answers(JSON.parse(JSON.stringify(person)));
            const same = reopen();
            const first = [same.profile(), same.items()];
            expect(drawn(same)).toEqual(before);
            await settle();
            // The same answer: nothing is drawn again.
            expect(same.profile()).toBe(first[0]);
            expect(same.items()).toBe(first[1]);

            answers(null);
            const silent = reopen();
            await settle();
            expect(drawn(silent)).toEqual(before);

            const [film] = person.combined_credits.cast;
            const cast = [film, { ...film, id: 551, title: 'A Newer Film' }];
            answers({ ...person, combined_credits: { cast } });
            const newer = reopen();
            expect(drawn(newer)).toEqual(before);
            await settle();
            const after = [
                false,
                'Test Actor',
                ['A Newer Film', 'Synthetic Film'],
            ];
            expect(drawn(newer)).toEqual(after);
            expect(drawn(reopen())).toEqual(after);
        });

        it('waits for TMDB when it is not what it showed last, on whom was clicked', () => {
            const waits = (personId?: string) => reopen(personId).isLoading();
            const said = [waits('288')];
            tmdb({ language: () => 'de-DE' });
            said.push(waits());
            tmdb({ language: () => 'fr-FR', isEnabled: () => false });
            said.push(waits());
            tmdb({ isEnabled: () => true });
            said.push(waits());
            TestBed.inject(TmdbCacheService).clears.update((n) => n + 1);
            said.push(waits());
            expect(said).toEqual([true, true, true, false, true]);

            // 5-ACTEUR-PAGE-VIDE-ATTEND-INTERNET-F6
            const clicked = { name: 'Clicked', profileUrl: null };
            TestBed.inject(ActorsMet).meet(288, clicked);
            const known = ['288', '289'].map((id) => reopen(id).known());
            tmdb({ isEnabled: () => false });
            known.push(reopen('288').known());
            const drawn = { name: 'Clicked', photoUrl: null };
            expect(known).toEqual([drawn, null, null]);
        });

        // 5-ACTEUR-RETOUR-EN-HAUT-F4: a Back opened on « Ce compte ».
        it('opens a Back on « Tous les comptes », on what they had while it is asked again', async () => {
            const back = { scope: 'global' };
            Object.assign(TestBed.inject(ActorPagePlaces), { back });
            const { getPersonDetails } = TestBed.inject(TmdbEnrichmentService);
            const seen = (page: XtreamActorRouteComponent) => [
                page.scope(),
                page.isMatchingGlobal(),
                page.items()[0].available,
            ];
            const first = reopen();
            expect(seen(first)).toEqual(['global', true, false]);
            await settle();
            expect(seen(first)).toEqual(['global', false, true]);

            matchTitles.mockResolvedValue([]);
            const again = reopen();
            expect(seen(again)).toEqual(['global', false, true]);
            await settle();
            expect(seen(again)).toEqual(['global', false, false]);
            // The person is not asked again for another scope.
            const asked = (getPersonDetails as jest.Mock).mock.calls.length;
            again.onScopeChanged('portal');
            await settle();
            expect(getPersonDetails).toHaveBeenCalledTimes(asked);

            const store = TestBed.inject(MockStore);
            const changes = [
                () => undefined,
                () => (TestBed.inject(DatabaseService).visibilityWrites += 1),
                () => announceContentLanguageChange(),
                () => {
                    store.overrideSelector(selectAllPlaylistsMeta, [
                        { _id: 'pl-new' } as never,
                    ]);
                    store.refreshState();
                },
            ];
            const waits: boolean[] = [];
            for (const change of changes) {
                change();
                waits.push(reopen().isMatchingGlobal());
                await settle();
            }
            expect(waits).toEqual([false, true, true, true]);
        });

        it('keeps five people, the one shown longest ago leaves', async () => {
            const people = TestBed.inject(ActorPeopleKept);
            for (const id of [1, 2, 3, 4, 287, 5]) await people.read(id);
            const kept = [287, 1, 2].map((id) => people.last(id) !== null);
            expect(kept).toEqual([true, false, true]);
        });
    });

    // DEFAUT-ACTEUR-ROND-SANS-FIN (C676 A; Hugo, 24 Dec 2026 at 18:13): the
    // Internet cut, the spinner could turn for minutes.
    describe('without an answer', () => {
        const pass = async (ms: number) => {
            await jest.advanceTimersByTimeAsync(ms);
            TestBed.tick();
        };
        const seen = (page: XtreamActorRouteComponent) => [
            page.isLoading(),
            page.failed(),
            page.profile()?.name,
        ];
        const spins = [true, false, undefined];
        const says = [false, true, undefined];
        const drawn = [false, false, 'Test Actor'];

        beforeEach(() => jest.useFakeTimers());
        afterEach(() => jest.useRealTimers());

        it('ends its spinner, says so, and draws an answer that comes late', async () => {
            let land: (person: object) => void = () => undefined;
            const page = create(new Promise((resolve) => (land = resolve)));
            await pass(ACTOR_WAIT_MS - 1);
            expect(seen(page)).toEqual(spins);
            await pass(1);
            expect(seen(page)).toEqual(says);

            land(person);
            await pass(0);
            expect(seen(page)).toEqual(drawn);
        });

        it('asks again by itself, without the spinner, until the person comes', async () => {
            const page = create(null as unknown as object);
            const { getPersonDetails } = TestBed.inject(TmdbEnrichmentService);
            const asked = getPersonDetails as jest.Mock;
            await pass(0);
            expect(seen(page)).toEqual(says);
            await pass(DETAIL_RETRY_EVERY_MS);
            expect(asked).toHaveBeenCalledTimes(2);

            window.dispatchEvent(new Event('online'));
            TestBed.tick();
            expect(seen(page)).toEqual(says);
            await pass(0);
            expect(asked).toHaveBeenCalledTimes(3);

            asked.mockResolvedValue(person);
            await pass(DETAIL_RETRY_AFTER_RETURN_MS[0]);
            expect(seen(page)).toEqual(drawn);
            window.dispatchEvent(new Event('online'));
            await pass(DETAIL_RETRY_EVERY_MS);
            expect(asked).toHaveBeenCalledTimes(4);
        });

        it('says nothing while TMDB is off', async () => {
            const page = create(null as unknown as object);
            Object.assign(TestBed.inject(TmdbEnrichmentService), {
                isEnabled: () => false,
            });
            await pass(0);
            expect(seen(page)).toEqual([false, false, undefined]);
        });
    });

    it('reads nothing on a change before any library match', async () => {
        create();
        await settle();

        announceContentLanguageChange();
        TestBed.tick();
        await settle();

        expect(matchTitles).not.toHaveBeenCalled();
    });
});
