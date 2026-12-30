import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import {
    PHONE_CALM,
    RuntimeCapabilitiesService,
    TmdbAiringService,
    TmdbEnrichmentService,
} from '@iptvnator/services';
import { TmdbMatchService } from '@iptvnator/services/tmdb-match';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { HOST_UNREACHABLE_MESSAGE } from '@iptvnator/shared/interfaces/host-unreachable';
import { XTREAM_DATA_SOURCE } from '../data-sources/xtream-data-source.interface';
import { XtreamApiService } from '../services/xtream-api.service';
import { resolveXtreamVodDetailsSelection } from './xtream-details-request';
import {
    requestXtreamDetails,
    xtreamDetailsAnswerKey,
} from './xtream-details-request-guard';
import { XtreamCategoryRowsAhead } from './xtream-category-rows-ahead';
import { XtreamKeptSheets } from './xtream-kept-sheets';
import { XtreamPositionsAhead } from './xtream-positions-ahead';
import { XtreamFilmSheetAhead } from './xtream-film-sheet-ahead';
import { XtreamSheetPrefetch } from './xtream-sheet-prefetch';
import { createSheetPrefetchQueue } from './xtream-sheet-prefetch-queue';
import { vodInfoForEnrichment } from './xtream-tmdb-kept-merges';
import { XtreamWorkspaceSheetPrefetch } from './xtream-workspace-sheet-prefetch';
import { XtreamStore } from './xtream.store';

// C145 d2 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
// ect » — « au survol (0,15 s), le détail ET TMDB, pris sur le disque s'ils y
// sont, sinon demandés, 2 à la fois au plus, et tout de suite à l'appui du
// bouton »).

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => (resolve = done));
    return { promise, resolve };
}

const settle = async (turns = 30) => {
    for (let turn = 0; turn < turns; turn++)
        await new Promise((done) => setTimeout(done, 0));
};

const film = (id: string) => ({
    info: {
        tmdb_id: 603,
        name: `Film ${id}`,
        o_name: `Film ${id}`,
        releasedate: '1999-03-31',
        plot: 'Provider plot',
    },
    movie_data: {
        stream_id: Number(id),
        name: `Film ${id}`,
        container_extension: 'mkv',
        category_id: '5',
    },
});

const series = {
    info: { name: 'Synthetic Series Alpha', plot: 'Provider plot' },
    episodes: {
        '2': [{ id: '20', episode_num: 1, season: 2, title: 'S2E1' }],
        '1': [{ id: '10', episode_num: 1, season: 1, title: 'S1E1' }],
    },
};

const playlist = {
    id: 'p',
    serverUrl: 'http://provider.test',
    username: 'u',
    password: 'w',
};

function setUp(
    options: { tmdb?: boolean; playlists?: unknown[]; sqlite?: boolean } = {}
) {
    const matches = new TmdbMatchService();
    const keep = jest.fn();
    const dataSource = {
        keepDetailAnswer: keep,
        getKeptDetailAnswers: jest.fn(async () => []),
        getAllCategories: jest.fn<Promise<unknown[]>, [string, string]>(
            async () => []
        ),
        getCategories: jest.fn(async () => []),
        getPlaybackPosition: jest.fn(
            async (): Promise<PlaybackPositionData | null> => null
        ),
        warmPlaybackPositions: jest.fn(async (): Promise<unknown> => ({})),
    };
    const api = {
        getVodInfo: jest.fn(async (_c: unknown, id: string) => film(id)),
        getSeriesInfo: jest.fn(async () => series),
        getVodStream: jest.fn(async () => null),
    };
    const tmdb = {
        isEnabled: jest.fn(() => options.tmdb ?? true),
        language: jest.fn(() => 'fr-FR'),
        getMatches: jest.fn(async () => matches),
        enrichMovie: jest.fn(async () => ({
            id: 603,
            overview: 'TMDB overview',
            vote_average: 8.2,
        })),
        enrichTv: jest.fn(async () => ({ id: 1399, overview: 'TMDB tv' })),
        getSeason: jest.fn(async () => ({
            episodes: [{ episode_number: 1, name: 'Le premier' }],
        })),
        askSagaAhead: jest.fn(),
        askPersonAhead: jest.fn(),
    };
    const airing = { getAiring: jest.fn(async () => null) };
    let current: typeof playlist | null = playlist;
    const calm = signal(false);
    const store = {
        currentPlaylist: () => current,
        vodCategories: () => [],
        vodCategoriesPlaylistId: () => 'p',
        vodStreams: () => [],
        vodStreamsPlaylistId: () => 'p',
        seriesRowsAhead: jest.fn(
            async (): Promise<readonly PlaybackPositionData[]> => []
        ),
    };
    TestBed.configureTestingModule({
        providers: [
            { provide: XTREAM_DATA_SOURCE, useValue: dataSource },
            { provide: TmdbEnrichmentService, useValue: tmdb },
            { provide: TmdbAiringService, useValue: airing },
            { provide: XtreamApiService, useValue: api },
            { provide: XtreamStore, useValue: store },
            { provide: PHONE_CALM, useValue: calm },
            {
                provide: Store,
                useValue: { selectSignal: () => () => options.playlists ?? [] },
            },
            // Electron or the web; left alone, jest's has no desktop bridge.
            ...(options.sqlite === undefined
                ? []
                : [
                      {
                          provide: RuntimeCapabilitiesService,
                          useValue: {
                              supportsXtreamSqliteDataSource: options.sqlite,
                          },
                      },
                  ]),
        ],
    });
    return {
        prefetch: TestBed.inject(XtreamSheetPrefetch),
        workspace: TestBed.inject(XtreamWorkspaceSheetPrefetch),
        kept: TestBed.inject(XtreamKeptSheets),
        keep,
        dataSource,
        api,
        store,
        tmdb,
        airing,
        matches,
        calm,
        leave: () => (current = null),
    };
}

function opening<T>(key: string, request: () => Promise<T>) {
    const drawn: T[] = [];
    const steps: string[] = [];
    const options = {
        key,
        isCurrent: () => true,
        request: jest.fn(request),
        drawNow: (answer: T) => {
            steps.push('draw');
            drawn.push(answer);
        },
        setLoading: (loading: boolean) => steps.push(`loading:${loading}`),
        clear: () => steps.push('clear'),
        sayAhead: jest.fn(),
        fail: jest.fn(),
        warn: jest.fn(),
    };
    return { drawn, steps, options };
}

/** How a sheet asked ahead is asked: nobody opened it, no toast. */
const QUIET = { suppressErrorLog: true };

const filmSelection = (
    api: unknown,
    dataSource: unknown,
    id: string
): Record<string, unknown> =>
    resolveXtreamVodDetailsSelection({
        apiService: api as never,
        currentCategories: [],
        currentCategoriesPlaylistId: 'p',
        currentStreams: [],
        currentStreamsPlaylistId: 'p',
        credentials: {
            serverUrl: playlist.serverUrl,
            username: 'u',
            password: 'w',
        },
        dataSource: dataSource as never,
        isCurrent: () => false,
        playlistId: 'p',
        routeCategoryId: 0,
        vodDetails: film(id) as never,
        vodId: id,
    }).selection as Record<string, unknown>;

afterEach(() => {
    TestBed.resetTestingModule();
    jest.useRealTimers();
});

describe('createSheetPrefetchQueue (C145 d2)', () => {
    it('asks two sheets at once at most, then only the latest card waiting; the button goes at once', async () => {
        const queue = createSheetPrefetchQueue(2);
        const asked = new Map<string, ReturnType<typeof deferred<void>>>();
        const run = (key: string) => () => {
            const step = deferred<void>();
            asked.set(key, step);
            return step.promise;
        };
        queue.push('a', run('a'), false);
        queue.push('b', run('b'), false);
        queue.push('c', run('c'), false);
        queue.push('d', run('d'), false);
        queue.push('a', run('a-again'), false);
        expect(queue.running()).toEqual(['a', 'b']);
        expect(queue.waiting()).toBe('d');

        queue.push('e', run('e'), true);
        expect(queue.running()).toEqual(['a', 'b', 'e']);

        asked.get('a')?.resolve();
        await settle(2);
        expect(queue.running()).toEqual(['b', 'e']);
        expect(queue.waiting()).toBe('d');
        asked.get('b')?.resolve();
        await settle(2);
        expect(queue.running()).toEqual(['e', 'd']);
        expect(queue.waiting()).toBeNull();
        expect([...asked.keys()]).toEqual(['a', 'b', 'e', 'd']);
    });
});

describe('XtreamSheetPrefetch (C145 d2)', () => {
    it("loads the film sheet's code ahead, asking the provider nothing (H26 4-7)", async () => {
        const { prefetch, kept, api } = setUp();
        expect(kept.vodHelpers()).toBeUndefined();

        await prefetch.warmSheetCode();
        expect(kept.vodHelpers()?.resolveXtreamVodDetailsSelection).toBe(
            resolveXtreamVodDetailsSelection
        );
        expect(api.getVodInfo).not.toHaveBeenCalled();
    });

    it("R3-web-avant: loads the position read's code with the sheet's, reading no position; a source without it (Electron) warms the rest", async () => {
        const { prefetch, kept, api, dataSource } = setUp();

        await prefetch.warmSheetCode();
        expect(dataSource.warmPlaybackPositions).toHaveBeenCalledTimes(1);
        expect(dataSource.getPlaybackPosition).not.toHaveBeenCalled();
        expect(api.getVodInfo).not.toHaveBeenCalled();

        Reflect.deleteProperty(dataSource, 'warmPlaybackPositions');
        await expect(prefetch.warmSheetCode()).resolves.toBeDefined();
        expect(kept.vodHelpers()).toBeDefined();
    });

    it("H26 4-R9: reads a hovered film's stored position at every hover, its sheet whole or not; a series' hover reads its episodes'", async () => {
        const { prefetch, dataSource, store } = setUp();
        const ahead = TestBed.inject(XtreamPositionsAhead);
        const row = {
            contentXtreamId: 42,
            contentType: 'vod',
            positionSeconds: 1200,
            durationSeconds: 6000,
            playlistId: 'p',
        } as PlaybackPositionData;
        dataSource.getPlaybackPosition.mockResolvedValueOnce(row);
        expect(ahead.peek('p', 42)).toBeUndefined();

        prefetch.prefetch({ kind: 'vod', id: 42 }, false);
        await settle();
        expect(dataSource.getPlaybackPosition).toHaveBeenCalledWith(
            'p',
            42,
            'vod'
        );
        expect(ahead.peek('p', 42)).toEqual(row);

        // The sheet is whole now; the next hover reads the row again (none).
        prefetch.prefetch({ kind: 'vod', id: 42 }, true);
        await settle();
        expect(dataSource.getPlaybackPosition).toHaveBeenCalledTimes(2);
        expect(ahead.peek('p', 42)).toBeNull();

        expect(ahead.peekSeries('p', 7)).toBeUndefined();
        store.seriesRowsAhead.mockResolvedValueOnce([row]);
        prefetch.prefetch({ kind: 'series', id: 7 }, false);
        await settle();
        expect(dataSource.getPlaybackPosition).toHaveBeenCalledTimes(2);
        expect(ahead.peekSeries('p', 7)).toEqual([row]);
        prefetch.prefetch({ kind: 'series', id: 7 }, true);
        await settle();
        expect(ahead.peekSeries('p', 7)).toEqual([]);
        // Once a hover, the season its sheet opens on included.
        expect(store.seriesRowsAhead.mock.calls).toEqual([
            ['p', 7],
            ['p', 7],
        ]);
    });

    it('asks nobody ahead for a phone hot or short of battery, pressed or not: only what is read on the spot', async () => {
        const { prefetch, api, tmdb, dataSource, calm } = setUp();
        calm.set(true);
        for (const urgent of [false, true]) {
            prefetch.prefetch({ kind: 'vod', id: 42 }, urgent);
            prefetch.prefetch({ kind: 'series', id: 7 }, urgent);
        }
        await settle();
        expect(api.getVodInfo).not.toHaveBeenCalled();
        expect(api.getSeriesInfo).not.toHaveBeenCalled();
        expect(tmdb.enrichMovie).not.toHaveBeenCalled();
        expect(tmdb.enrichTv).not.toHaveBeenCalled();
        // Where the film was left, read on the spot each time.
        const { getPlaybackPosition } = dataSource;
        expect(getPlaybackPosition).toHaveBeenCalledTimes(2);
        expect(getPlaybackPosition).toHaveBeenNthCalledWith(1, 'p', 42, 'vod');
        expect(getPlaybackPosition).toHaveBeenNthCalledWith(2, 'p', 42, 'vod');

        calm.set(false);
        prefetch.prefetch({ kind: 'vod', id: 42 }, true);
        await settle();
        expect(api.getVodInfo).toHaveBeenCalledTimes(1);
    });

    it('H26 4-R9: a failed read keeps the row read before and stops nothing', async () => {
        const { prefetch, dataSource, api } = setUp();
        const ahead = TestBed.inject(XtreamPositionsAhead);
        ahead.keep('p', 42, null);
        dataSource.getPlaybackPosition.mockRejectedValueOnce(new Error('disk'));
        prefetch.prefetch({ kind: 'vod', id: 42 }, false);
        await settle();
        expect(ahead.peek('p', 42)).toBeNull();
        expect(api.getVodInfo).toHaveBeenCalledTimes(1);
    });

    it("asks a film's sheet and its TMDB merge ahead, keeps them off the disk, and its opening draws them at once, asking nothing", async () => {
        const { prefetch, kept, keep, api, tmdb, dataSource } = setUp();
        const key = xtreamDetailsAnswerKey('vod', 'p', '42');
        prefetch.prefetch({ kind: 'vod', id: 42 }, false);
        await settle();

        expect(api.getVodInfo).toHaveBeenCalledTimes(1);
        expect(tmdb.enrichMovie).toHaveBeenCalledTimes(1);
        expect(keep).not.toHaveBeenCalled();
        expect(kept.answers.keys()).toEqual([]);
        const selection = filmSelection(api, dataSource, '42');
        const info = vodInfoForEnrichment(selection);
        const merged = kept.tmdbSheet
            .ahead('vod', 'p', '42', info)
            .draw(selection);
        expect((merged['info'] as { plot?: string }).plot).toBe(
            'TMDB overview'
        );

        const sheet = opening(key, () => api.getVodInfo(null, '42'));
        await requestXtreamDetails(kept.answers, sheet.options);
        expect(sheet.drawn).toEqual([film('42')]);
        expect(sheet.options.request).not.toHaveBeenCalled();
        const drawn = kept.tmdbSheet('vod', 'p', '42', info).draw(selection);
        expect((drawn['info'] as { plot?: string }).plot).toBe('TMDB overview');
        expect(keep.mock.calls.map(([entry]) => Object.keys(entry))).toEqual([
            ['kind', 'playlistId', 'itemId', 'answer'],
            ['kind', 'playlistId', 'itemId', 'merge'],
        ]);
    });

    // 5-ACCUEIL-LIRE-UN-FILM-DE-LA-VITRINE-129MS-F4
    it('knows the film its sheet would play once asked ahead, its TMDB merge in, and asks nothing for it', async () => {
        const { prefetch, api, tmdb, dataSource } = setUp();
        const sheets = TestBed.inject(XtreamFilmSheetAhead);
        expect(sheets.known(playlist, '42')).toBeNull();
        const provider = deferred<ReturnType<typeof film>>();
        api.getVodInfo.mockImplementationOnce(() => provider.promise);
        const merge = tmdb.enrichMovie.getMockImplementation();
        const slow = deferred<void>();
        tmdb.enrichMovie.mockImplementationOnce(async (...args) => {
            await slow.promise;
            return merge?.(...args) as never;
        });
        prefetch.prefetch({ kind: 'vod', id: 42 }, false);
        const heard = jest.fn();
        const answered = sheets.answered('p', '42').then(heard);
        await settle();
        expect(heard).not.toHaveBeenCalled();
        // Its detail names it, its TMDB merge still on its way.
        provider.resolve(film('42'));
        await answered;
        expect(sheets.known(playlist, '42')).toMatchObject({
            info: { name: 'Film 42' },
        });
        slow.resolve();
        await sheets.whole('p', '42');
        await settle();
        const asked = [api.getVodInfo, tmdb.enrichMovie, api.getVodStream].map(
            (ask) => ask.mock.calls.length
        );
        expect(sheets.known(playlist, '42')).toMatchObject({
            ...filmSelection(api, dataSource, '42'),
            info: { name: 'Film 42', plot: 'TMDB overview' },
        });
        // Not another film's, nor another account's of the same number.
        expect(sheets.known(playlist, '43')).toBeNull();
        expect(sheets.known({ ...playlist, id: 'q' }, '42')).toBeNull();

        // Its detail names nothing to play: the sheet looks elsewhere.
        api.getVodInfo.mockResolvedValueOnce({
            info: film('44').info,
        } as never);
        prefetch.prefetch({ kind: 'vod', id: 44 }, false);
        await settle();
        expect(sheets.known(playlist, '44')).toBeNull();
        expect(asked).toEqual([1, 1, 0]);
        expect(api.getVodStream).not.toHaveBeenCalled();
    });

    it('asks the provider again in silence past a minute, and at every opening after the first', async () => {
        const { prefetch, kept, api } = setUp();
        const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
        const open = async (id: string) => {
            const sheet = opening(xtreamDetailsAnswerKey('vod', 'p', id), () =>
                api.getVodInfo(null, id)
            );
            await requestXtreamDetails(kept.answers, sheet.options);
            return sheet.options.request.mock.calls.length;
        };
        prefetch.prefetch({ kind: 'vod', id: 41 }, false);
        prefetch.prefetch({ kind: 'vod', id: 42 }, false);
        await settle();
        now.mockReturnValue(1_000_000 + 59_999);
        expect(await open('41')).toBe(0);
        expect(await open('41')).toBe(1);
        now.mockReturnValue(1_000_000 + 60_000);
        expect(await open('42')).toBe(1);

        // Pushed out of those asked ahead (by their size): a first opening.
        prefetch.prefetch({ kind: 'vod', id: 43 }, false);
        await settle();
        kept.answersAhead.delete(xtreamDetailsAnswerKey('vod', 'p', '43'));
        expect(await open('43')).toBe(1);
        now.mockRestore();
    });

    it('asks nothing again for a sheet already whole, and never unmakes it', async () => {
        const { prefetch, kept, api, tmdb } = setUp();
        prefetch.prefetch({ kind: 'vod', id: 42 }, false);
        await settle();
        prefetch.prefetch({ kind: 'vod', id: '42' }, true);
        await settle();
        expect(api.getVodInfo).toHaveBeenCalledTimes(1);
        expect(tmdb.enrichMovie).toHaveBeenCalledTimes(1);
        const key = xtreamDetailsAnswerKey('vod', 'p', '42');
        const sheet = opening(key, () => api.getVodInfo(null, '42'));
        await requestXtreamDetails(kept.answers, sheet.options);
        expect(sheet.steps).toEqual(['draw', 'loading:false']);
    });

    it('lets an opening while the sheet is asked wait for it, never asking twice', async () => {
        const { prefetch, kept, api } = setUp();
        const provider = deferred<ReturnType<typeof film>>();
        api.getVodInfo.mockImplementationOnce(() => provider.promise);
        const key = xtreamDetailsAnswerKey('vod', 'p', '42');
        prefetch.prefetch({ kind: 'vod', id: 42 }, false);
        await settle();

        const sheet = opening(key, () => api.getVodInfo(null, '42'));
        const opened = requestXtreamDetails(kept.answers, sheet.options);
        expect(sheet.steps).toEqual(['loading:true', 'clear']);
        provider.resolve(film('42'));
        await opened;

        expect(sheet.drawn).toEqual([film('42')]);
        expect(api.getVodInfo).toHaveBeenCalledTimes(1);
        expect(sheet.options.request).not.toHaveBeenCalled();
    });

    // 3R-FICHE-FOURNISSEUR-FIGE-60-S-F5 (Hugo, 19 Dec 2026 at 21:35: « ton
    // point 3 go »): a provider that lets the connection in and never answers.
    // The sheet asked ahead ran out of its 30 s, its failure was dropped, and
    // the opening that waited for it asked for 30 s more in grey.
    describe.each([
        ['vod', 'getVodInfo'],
        ['series', 'getSeriesInfo'],
    ] as const)('a %s asked ahead that fails', (kind, ask) => {
        const silent = new Error('timeout of 30000ms exceeded');
        const failAfter = (api: object, ms: number, error: Error) =>
            (api as Record<string, jest.Mock>)[ask].mockImplementationOnce(
                () =>
                    new Promise((_done, fail) =>
                        setTimeout(() => fail(error), ms)
                    )
            );
        const openWhileAsked = async (ms: number, error: Error) => {
            const { prefetch, kept, api } = setUp();
            // The film sheet's code here already: nothing but the timers waits.
            await kept.loadVodHelpers();
            const key = xtreamDetailsAnswerKey(kind, 'p', '42');
            await kept.restore('p');
            jest.useFakeTimers();
            failAfter(api, ms, error);
            prefetch.prefetch({ kind, id: 42 }, true);
            await jest.advanceTimersByTimeAsync(100);
            expect(api[ask]).toHaveBeenCalledTimes(1);
            // DEFAUT-FICHE-D-AVANCE-MESSAGE-ERREUR-F3: a card pressed or
            // hovered opens nothing — its sheet's failure has no toast.
            expect(api[ask]).toHaveBeenCalledWith(
                expect.anything(),
                '42',
                QUIET
            );
            const open = () => {
                const sheet = opening<unknown>(key, () => api[ask](null, '42'));
                void requestXtreamDetails(kept.answers, sheet.options);
                return sheet;
            };
            return { api, open, sheet: open() };
        };

        it('slowly, its opening waiting: says why at once, never asking for as long again', async () => {
            const { api, open, sheet } = await openWhileAsked(30_000, silent);
            await jest.advanceTimersByTimeAsync(29_899);
            expect(sheet.options.fail).not.toHaveBeenCalled();
            await jest.advanceTimersByTimeAsync(1);

            expect(sheet.options.fail.mock.calls).toEqual([[silent]]);
            expect(sheet.options.sayAhead.mock.calls).toEqual([[silent]]);
            expect(sheet.options.request).not.toHaveBeenCalled();
            expect(api[ask]).toHaveBeenCalledTimes(1);
            expect(sheet.steps[sheet.steps.length - 1]).toBe('loading:false');

            // The sheet opened again later asks: the failure is not kept.
            const again = open();
            await jest.advanceTimersByTimeAsync(0);
            expect(again.options.request).toHaveBeenCalledTimes(1);
            expect(again.options.fail).not.toHaveBeenCalled();
            expect(again.drawn).toHaveLength(1);
        });

        it('slowly, its opening left meanwhile: the next opening asks', async () => {
            const { open, sheet } = await openWhileAsked(30_000, silent);
            sheet.options.isCurrent = () => false;
            await jest.advanceTimersByTimeAsync(30_000);
            expect(sheet.options.fail).not.toHaveBeenCalled();
            expect(sheet.options.sayAhead).not.toHaveBeenCalled();

            const next = open();
            await jest.advanceTimersByTimeAsync(0);
            expect(next.drawn).toHaveLength(1);
            expect(next.options.fail).not.toHaveBeenCalled();
        });

        it('quickly: its opening asks again at once, as before', async () => {
            const { sheet } = await openWhileAsked(
                1_000,
                new Error('Request failed with status code 503')
            );
            await jest.advanceTimersByTimeAsync(1_000);
            expect(sheet.options.request).toHaveBeenCalledTimes(1);
            expect(sheet.options.sayAhead).not.toHaveBeenCalled();
            expect(sheet.options.fail).not.toHaveBeenCalled();
            expect(sheet.drawn).toHaveLength(1);
        });
    });

    // The same fix, read again by the 5th window (19 Dec 2026, 22:05): only a
    // provider that gave no answer, and an opening that waited for it.
    describe.each([
        ['vod', 'getVodInfo'],
        ['series', 'getSeriesInfo'],
    ] as const)('a %s asked ahead that fails late', (kind, ask) => {
        const openAt = async (openMs: number, failMs: number, error: Error) => {
            const { prefetch, kept, api } = setUp();
            await kept.loadVodHelpers();
            const key = xtreamDetailsAnswerKey(kind, 'p', '42');
            await kept.restore('p');
            jest.useFakeTimers();
            (api as unknown as Record<string, jest.Mock>)[
                ask
            ].mockImplementationOnce(
                () =>
                    new Promise((_done, fail) =>
                        setTimeout(() => fail(error), failMs)
                    )
            );
            prefetch.prefetch({ kind, id: 42 }, false);
            await jest.advanceTimersByTimeAsync(openMs);
            expect(api[ask]).toHaveBeenCalledTimes(1);
            const sheet = opening<unknown>(key, () => api[ask](null, '42'));
            void requestXtreamDetails(kept.answers, sheet.options);
            await jest.advanceTimersByTimeAsync(failMs - openMs - 1);
            expect(sheet.options.request).not.toHaveBeenCalled();
            expect(sheet.options.fail).not.toHaveBeenCalled();
            await jest.advanceTimersByTimeAsync(1);
            return sheet;
        };

        // Each message as the sheet's store receives it, in its own words.
        it.each([
            ['axios, the connection let in', 'timeout of 30000ms exceeded'],
            ['the desktop, no connection let in', HOST_UNREACHABLE_MESSAGE],
            ['the system', 'connect ETIMEDOUT 192.0.2.1:80'],
            ["the phone, by the PC's proxy", 'Bad Gateway (ECONNABORTED)'],
        ])(
            'no answer (%s): its opening says why at once',
            async (_who, message) => {
                const silent = new Error(message);
                const sheet = await openAt(100, 30_000, silent);
                expect(sheet.options.fail.mock.calls).toEqual([[silent]]);
                expect(sheet.options.request).not.toHaveBeenCalled();
            }
        );

        it("the phone's PC silent (status 0): its opening says why at once", async () => {
            const silent = Object.assign(new Error('Unknown Error'), {
                status: 0,
            });
            const sheet = await openAt(100, 30_000, silent);
            expect(sheet.options.fail.mock.calls).toEqual([[silent]]);
            expect(sheet.options.request).not.toHaveBeenCalled();
        });

        it('a 503 that took 6 s (the provider answered): its opening asks again at once', async () => {
            const sheet = await openAt(
                100,
                6_000,
                new Error(
                    "Error invoking remote method 'XTREAM_REQUEST': Error: The provider answered with an error (503)"
                )
            );
            expect(sheet.options.fail.mock.calls).toEqual([]);
            expect(sheet.options.request).toHaveBeenCalledTimes(1);
            expect(sheet.drawn).toHaveLength(1);
        });

        it('hovered at 0 s, clicked at 29 s, timed out at 30 s: its opening, 1 s old, asks', async () => {
            const sheet = await openAt(
                29_000,
                30_000,
                new Error('timeout of 30000ms exceeded')
            );
            expect(sheet.options.fail.mock.calls).toEqual([]);
            expect(sheet.options.request).toHaveBeenCalledTimes(1);
            expect(sheet.drawn).toHaveLength(1);
        });
    });

    it("waits 300 ms at most for TMDB once the provider's answer is here", async () => {
        const { prefetch, kept, api, tmdb } = setUp();
        // TMDB never answers.
        tmdb.enrichMovie.mockImplementationOnce(() => new Promise(jest.fn()));
        const key = xtreamDetailsAnswerKey('vod', 'p', '42');
        prefetch.prefetch({ kind: 'vod', id: 42 }, false);
        await settle();
        jest.useFakeTimers();
        const sheet = opening(key, () => api.getVodInfo(null, '42'));
        void requestXtreamDetails(kept.answers, sheet.options);
        await jest.advanceTimersByTimeAsync(299);
        expect(sheet.drawn).toEqual([]);
        await jest.advanceTimersByTimeAsync(1);
        expect(sheet.drawn).toEqual([film('42')]);
    });

    it("asks a series' sheet, TMDB's show and the season it shows first", async () => {
        const { prefetch, kept, keep, api, tmdb } = setUp();
        prefetch.prefetch({ kind: 'series', id: 7 }, false);
        await settle();
        expect(api.getSeriesInfo).toHaveBeenCalledTimes(1);
        expect(tmdb.enrichTv).toHaveBeenCalledTimes(1);
        expect(tmdb.getSeason).toHaveBeenCalledTimes(1);
        expect(tmdb.getSeason).toHaveBeenCalledWith(1399, 1);
        expect(keep).not.toHaveBeenCalled();

        const item = { ...series, series_id: '7' };
        const drawn = kept.tmdbSheet
            .ahead('series', 'p', '7', series.info)
            .drawSeries(item);
        expect(drawn.seasons).toEqual(['1']);
        prefetch.prefetch({ kind: 'series', id: 7 }, true);
        await settle();
        expect(api.getSeriesInfo).toHaveBeenCalledTimes(1);
        expect(tmdb.getSeason).toHaveBeenCalledTimes(1);
    });

    it("asks the season a series' stored positions open its sheet on, not its first (5-FICHES-SAISON-OUVERTE-AVANT-F4)", async () => {
        const { prefetch, kept, store, tmdb } = setUp();
        store.seriesRowsAhead.mockResolvedValue([
            {
                contentXtreamId: 10,
                contentType: 'episode',
                positionSeconds: 2700,
                durationSeconds: 2700,
            },
        ]);
        // Asked beside the show's page too, as its opening does.
        const askSeasonAhead = jest.fn();
        Object.assign(tmdb, { askSeasonAhead });
        tmdb.enrichTv.mockImplementation((async (query: {
            onShowMatched?: (tmdbId: number) => void;
        }) => {
            query.onShowMatched?.(1399);
            return { id: 1399, overview: 'TMDB tv' };
        }) as never);
        prefetch.prefetch({ kind: 'series', id: 7 }, false);
        await settle();
        expect(store.seriesRowsAhead).toHaveBeenCalledWith('p', 7);
        expect(askSeasonAhead.mock.calls).toEqual([[1399, 2]]);
        expect(tmdb.getSeason.mock.calls).toEqual([[1399, 2]]);
        expect(
            kept.tmdbSheet
                .ahead('series', 'p', '7', series.info)
                .drawSeries({ ...series, series_id: '7' }).seasons
        ).toEqual(['2']);
        prefetch.prefetch({ kind: 'series', id: 7 }, true);
        await settle();
        expect(tmdb.getSeason).toHaveBeenCalledTimes(1);
    });

    it("keeps a series' TMDB head ahead even when TMDB has none of its seasons", async () => {
        const { prefetch, kept, tmdb } = setUp();
        tmdb.getSeason.mockResolvedValue(null as never);
        prefetch.prefetch({ kind: 'series', id: 7 }, false);
        await settle();
        expect(tmdb.getSeason).toHaveBeenCalledTimes(1);

        const drawn = kept
            .tmdbSheet('series', 'p', '7', series.info)
            .drawSeries({
                ...series,
                series_id: '7',
            });
        expect((drawn.item['info'] as { plot?: string }).plot).toBe('TMDB tv');
        expect(drawn.seasons ?? []).not.toContain('1');
    });

    it('asks a season TMDB has not got once ahead, not at every hover; a show TMDB did not answer is asked again past a minute', async () => {
        const { prefetch, tmdb } = setUp();
        const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
        tmdb.getSeason.mockResolvedValue(null as never);
        prefetch.prefetch({ kind: 'series', id: 7 }, false);
        await settle();
        prefetch.prefetch({ kind: 'series', id: 7 }, false);
        await settle();
        expect(tmdb.enrichTv).toHaveBeenCalledTimes(1);
        expect(tmdb.getSeason).toHaveBeenCalledTimes(1);

        // H26 4-2: within the minute, its press after the hover asks nothing.
        tmdb.enrichTv.mockResolvedValueOnce(null as never);
        prefetch.prefetch({ kind: 'series', id: 8 }, false);
        await settle();
        prefetch.prefetch({ kind: 'series', id: 8 }, true);
        await settle();
        expect(tmdb.enrichTv).toHaveBeenCalledTimes(2);
        now.mockReturnValue(1_000_000 + 59_999);
        prefetch.prefetch({ kind: 'series', id: 8 }, false);
        await settle();
        expect(tmdb.enrichTv).toHaveBeenCalledTimes(2);
        // Past it, asked again: a failure then may not be one now.
        now.mockReturnValue(1_000_000 + 60_000);
        prefetch.prefetch({ kind: 'series', id: 8 }, false);
        await settle();
        expect(tmdb.enrichTv).toHaveBeenCalledTimes(3);
        now.mockRestore();
    });

    it('H26 4-2: a film TMDB found nothing for is drawn at once after its press, its TMDB pass not asked again ahead within a minute', async () => {
        const { prefetch, kept, api, tmdb } = setUp();
        const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
        // TMDB finds nothing on the hover; a pass after it would never end.
        tmdb.enrichMovie
            .mockResolvedValueOnce(null as never)
            .mockImplementation(() => new Promise(jest.fn()));
        const key = xtreamDetailsAnswerKey('vod', 'p', '42');
        prefetch.prefetch({ kind: 'vod', id: 42 }, false);
        await settle();
        expect(tmdb.enrichMovie).toHaveBeenCalledTimes(1);

        // The button goes down on the card, then the click opens it.
        prefetch.prefetch({ kind: 'vod', id: 42 }, true);
        await settle();
        const sheet = opening(key, () => api.getVodInfo(null, '42'));
        void requestXtreamDetails(kept.answers, sheet.options);
        expect(sheet.steps).toEqual(['draw', 'loading:false']);
        expect(sheet.drawn).toEqual([film('42')]);
        expect(tmdb.enrichMovie).toHaveBeenCalledTimes(1);

        // Past the minute, its hover asks TMDB again.
        now.mockReturnValue(1_000_000 + 60_000);
        prefetch.prefetch({ kind: 'vod', id: 42 }, false);
        await settle();
        expect(tmdb.enrichMovie).toHaveBeenCalledTimes(2);
        now.mockRestore();
    });

    it('H26 4-2: a film whose TMDB pass was cut short by TMDB turned off is asked again at its next hover', async () => {
        const { prefetch, tmdb } = setUp();
        tmdb.enrichMovie.mockImplementationOnce(async () => {
            tmdb.isEnabled.mockReturnValue(false);
            return null as never;
        });
        prefetch.prefetch({ kind: 'vod', id: 42 }, false);
        await settle();
        tmdb.isEnabled.mockReturnValue(true);
        prefetch.prefetch({ kind: 'vod', id: 42 }, true);
        await settle();
        expect(tmdb.enrichMovie).toHaveBeenCalledTimes(2);
    });

    it("asks a hovered series' next episode with the TMDB id its sheet draws, a whole one's too, never a film's", async () => {
        const { prefetch, airing } = setUp();
        prefetch.prefetch({ kind: 'series', id: 7 }, false);
        await settle();
        expect(airing.getAiring).toHaveBeenCalledTimes(1);
        expect(airing.getAiring).toHaveBeenCalledWith(1399);
        prefetch.prefetch({ kind: 'series', id: 7 }, false);
        await settle();
        expect(airing.getAiring).toHaveBeenCalledTimes(2);
        prefetch.prefetch({ kind: 'vod', id: 42 }, false);
        await settle();
        expect(airing.getAiring).toHaveBeenCalledTimes(2);
    });

    it("asks a hovered film's saga once its sheet is merged, a whole one's too (5-FICHES-SAGA-AVANT-LE-CLIC-F4)", async () => {
        const { prefetch, tmdb } = setUp();
        const merge = deferred<unknown>();
        tmdb.enrichMovie.mockImplementationOnce(() => merge.promise as never);
        prefetch.prefetch({ kind: 'vod', id: 42 }, false);
        await settle();
        expect(tmdb.askSagaAhead).not.toHaveBeenCalled();
        merge.resolve({
            id: 603,
            overview: 'TMDB overview',
            belongs_to_collection: { id: 2344, name: 'Synthetic - Saga' },
        });
        await settle();
        const saga = { id: 2344, name: 'Synthetic - Saga' };
        expect(tmdb.askSagaAhead.mock.calls).toEqual([[saga]]);
        prefetch.prefetch({ kind: 'vod', id: 42 }, false);
        await settle();
        expect(tmdb.askSagaAhead.mock.calls).toEqual([[saga], [saga]]);
        expect(tmdb.enrichMovie).toHaveBeenCalledTimes(1);
        expect(tmdb.askPersonAhead).not.toHaveBeenCalled();
    });

    it("asks a hovered series' first two creators, those its row reads (5-FICHES-SAGA-AVANT-LE-CLIC-F4)", async () => {
        const { prefetch, tmdb } = setUp();
        tmdb.enrichTv.mockResolvedValue({
            id: 1399,
            overview: 'TMDB tv',
            created_by: [
                { id: 1, name: 'A' },
                { id: 2, name: 'B' },
                { id: 3, name: 'C' },
            ],
        } as never);
        prefetch.prefetch({ kind: 'series', id: 7 }, false);
        await settle();
        expect(tmdb.askPersonAhead.mock.calls).toEqual([[1], [2]]);
        expect(tmdb.askSagaAhead).not.toHaveBeenCalled();
    });

    it('asks the next episode beside the season, not after it', async () => {
        const { prefetch, tmdb, airing } = setUp();
        const season = deferred<null>();
        tmdb.getSeason.mockImplementationOnce(() => season.promise as never);
        prefetch.prefetch({ kind: 'series', id: 7 }, false);
        await settle();
        expect(tmdb.getSeason).toHaveBeenCalledTimes(1);
        expect(airing.getAiring).toHaveBeenCalledWith(1399);
        season.resolve(null);
        await settle();
        expect(airing.getAiring).toHaveBeenCalledTimes(1);
    });

    it('hovers 50 cards with two selection stores at most, none pushed out of the opened ones', async () => {
        const { prefetch, kept, matches, api } = setUp();
        const register = jest.spyOn(matches, 'register');
        const opened = xtreamDetailsAnswerKey('vod', 'p', '1');
        kept.answers.set(opened, JSON.stringify(film('1')));
        for (let id = 100; id < 150; id++) {
            prefetch.prefetch({ kind: 'vod', id }, false);
            await settle(3);
        }
        await settle();
        expect(api.getVodInfo.mock.calls.length).toBeGreaterThan(20);
        expect(
            new Set(register.mock.calls.map(([owner]) => owner)).size
        ).toBeLessThanOrEqual(2);
        expect(kept.answers.keys()).toEqual([opened]);

        // The first cards hovered are pushed out of those asked ahead: opened,
        // one is asked and drawn as a first opening.
        const first = opening(xtreamDetailsAnswerKey('vod', 'p', '100'), () =>
            api.getVodInfo(null, '100')
        );
        await requestXtreamDetails(kept.answers, first.options);
        expect(first.options.request).toHaveBeenCalledTimes(1);
        expect(first.drawn).toEqual([film('100')]);
    });

    it('asks nothing for a channel, another playlist, a left playlist or TMDB off beyond the answer', async () => {
        const { prefetch, api, tmdb, airing } = setUp({ tmdb: false });
        prefetch.prefetch({ kind: 'live' as never, id: 3 }, true);
        prefetch.prefetch({ kind: 'vod', id: 3, playlistId: 'other' }, true);
        await settle();
        expect(api.getVodInfo).not.toHaveBeenCalled();
        prefetch.prefetch({ kind: 'vod', id: 3 }, true);
        await settle();
        expect(api.getVodInfo).toHaveBeenCalledTimes(1);
        expect(tmdb.enrichMovie).not.toHaveBeenCalled();
        prefetch.prefetch({ kind: 'series', id: 7 }, true);
        await settle();
        expect(airing.getAiring).not.toHaveBeenCalled();
    });

    it('keeps nothing asked for a playlist left meanwhile', async () => {
        const { prefetch, kept, api, leave } = setUp();
        const provider = deferred<ReturnType<typeof film>>();
        api.getVodInfo.mockImplementationOnce(() => provider.promise);
        prefetch.prefetch({ kind: 'vod', id: 42 }, false);
        await settle();
        leave();
        provider.resolve(film('42'));
        await settle();
        expect(
            kept.answersAhead.peek(xtreamDetailsAnswerKey('vod', 'p', '42'))
        ).toBeUndefined();
    });
});

describe('XtreamWorkspaceSheetPrefetch (C145 d2, the home page and the global pages)', () => {
    const other = {
        _id: 'q',
        serverUrl: 'http://other.test',
        username: 'u2',
        password: 'w2',
        userAgent: '  Aurora-UA  ',
    };
    const stalker = {
        _id: 's',
        serverUrl: 'http://stalker.test',
        username: 'u3',
        password: 'w3',
        macAddress: '00:1A:79:00:00:01',
    };
    const m3u = { _id: 'm', url: 'http://list.test/list.m3u' };

    it("asks a card's sheet with its own playlist's account, open or not, and keeps it under that playlist", async () => {
        const { workspace, kept, api, tmdb } = setUp({
            playlists: [other, stalker, m3u],
        });
        workspace.prefetch({ kind: 'vod', id: 42, playlistId: 'q' }, true);
        await settle();
        expect(api.getVodInfo).toHaveBeenCalledTimes(1);
        expect(api.getVodInfo).toHaveBeenCalledWith(
            {
                serverUrl: 'http://other.test',
                username: 'u2',
                password: 'w2',
                userAgent: 'Aurora-UA',
            },
            '42',
            QUIET
        );
        expect(tmdb.enrichMovie).toHaveBeenCalledTimes(1);
        expect(
            kept.answersAhead.peek(xtreamDetailsAnswerKey('vod', 'q', '42'))
        ).toBe(JSON.stringify(film('42')));
        expect(
            kept.answersAhead.peek(xtreamDetailsAnswerKey('vod', 'p', '42'))
        ).toBeUndefined();
    });

    it('asks the open playlist with its account for a card that is its, or names none', async () => {
        const { workspace, kept, api } = setUp({ playlists: [other] });
        workspace.prefetch({ kind: 'series', id: 7, playlistId: 'p' }, true);
        workspace.prefetch({ kind: 'vod', id: 9 }, true);
        await settle();
        const account = {
            serverUrl: 'http://provider.test',
            username: 'u',
            password: 'w',
            userAgent: undefined,
        };
        expect(api.getSeriesInfo).toHaveBeenCalledWith(account, '7', QUIET);
        expect(api.getVodInfo).toHaveBeenCalledWith(account, '9', QUIET);
        expect(
            kept.answersAhead.peek(xtreamDetailsAnswerKey('vod', 'p', '9'))
        ).toBeDefined();
    });

    it('asks nothing for a channel, a Stalker or M3U playlist, an unknown one, nor with no playlist at all', async () => {
        const { workspace, api, leave } = setUp({
            playlists: [other, stalker, m3u],
        });
        workspace.prefetch(
            { kind: 'live' as never, id: 3, playlistId: 'q' },
            true
        );
        workspace.prefetch({ kind: 'vod', id: 3, playlistId: 's' }, true);
        workspace.prefetch({ kind: 'series', id: 3, playlistId: 'm' }, true);
        workspace.prefetch({ kind: 'vod', id: 3, playlistId: 'gone' }, true);
        leave();
        workspace.prefetch({ kind: 'vod', id: 3 }, true);
        await settle();
        expect(api.getVodInfo).not.toHaveBeenCalled();
        expect(api.getSeriesInfo).not.toHaveBeenCalled();
    });

    it("keeps a card's sheet whichever playlist the workspace opens or leaves meanwhile", async () => {
        const { workspace, kept, api, leave } = setUp({ playlists: [other] });
        const provider = deferred<ReturnType<typeof film>>();
        api.getVodInfo.mockImplementationOnce(() => provider.promise);
        workspace.prefetch({ kind: 'vod', id: 42, playlistId: 'q' }, false);
        await settle();
        leave();
        provider.resolve(film('42'));
        await settle();
        expect(
            kept.answersAhead.peek(xtreamDetailsAnswerKey('vod', 'q', '42'))
        ).toBe(JSON.stringify(film('42')));
    });

    // 3R-FICHE-ACCUEIL-LIGNE-CATEGORIE-SAUTE-F5 (the 5th window, 12 Dec 2026;
    // Hugo, 18:32: « n'importe quel défaut qui donne des fausses choses ou
    // ment sur des trucs, etc. Pour le choix 530, faut le corriger. »): from
    // the home page after a start, the sheet's « Films › … » line came a
    // frame late and pushed its title down 24 px.
    it("reads a card's own playlist's categories of the base for its sheet's line, its sheet whole or not, once while fresh", async () => {
        const { workspace, dataSource } = setUp({
            playlists: [other],
            sqlite: true,
        });
        const rows = TestBed.inject(XtreamCategoryRowsAhead);
        const action = { id: 905, name: 'FR - Action', xtream_id: 5 };
        dataSource.getAllCategories.mockResolvedValue([action]);
        const reads = (type: string) =>
            dataSource.getAllCategories.mock.calls.filter(
                ([playlistId, kind]) => playlistId === 'q' && kind === type
            ).length;

        workspace.prefetch({ kind: 'vod', id: 42, playlistId: 'q' }, false);
        await settle();
        expect(reads('movies')).toBe(1);
        expect(rows.peek('q', 'vod')).toEqual([action]);
        expect(rows.peek('p', 'vod')).toBeUndefined();

        // Pressed (its sheet whole now), then another film of the account.
        workspace.prefetch({ kind: 'vod', id: 42, playlistId: 'q' }, true);
        workspace.prefetch({ kind: 'vod', id: 43, playlistId: 'q' }, false);
        await settle();
        expect(reads('movies')).toBe(1);

        workspace.prefetch({ kind: 'series', id: 7, playlistId: 'q' }, false);
        await settle();
        expect(reads('series')).toBe(1);
        expect(rows.peek('q', 'series')).toEqual([action]);
    });

    it('reads no category of the base on the web: its lists hold them all', async () => {
        const { workspace, dataSource } = setUp({
            playlists: [other],
            sqlite: false,
        });
        workspace.prefetch({ kind: 'vod', id: 42, playlistId: 'q' }, false);
        await settle();
        expect(dataSource.getAllCategories).not.toHaveBeenCalled();
        expect(
            TestBed.inject(XtreamCategoryRowsAhead).peek('q', 'vod')
        ).toBeUndefined();
    });
});
