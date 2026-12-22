import {
    EnvironmentInjector,
    signal,
    type WritableSignal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import { TranslateService } from '@ngx-translate/core';
import {
    PlaylistActions,
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util/tokens';
// eslint-disable-next-line @nx/enforce-module-boundaries -- a spec is never bundled: there is no lazy chunk here for this import to pull in
import { LazySnackBar } from '@iptvnator/services';
// eslint-disable-next-line @nx/enforce-module-boundaries -- a spec is never bundled: there is no lazy chunk here for this import to pull in
import {
    XTREAM_DAILY_UPDATE_MS,
    XtreamDailyRefreshService,
} from '@iptvnator/services/xtream-daily-refresh';
import type {
    ExternalPlayerSession,
    PlaylistMeta,
    XtreamCatalogSyncResult,
    XtreamCatalogUpdateOutcome,
} from '@iptvnator/shared/interfaces';
import { Subject } from 'rxjs';
import {
    countXtreamNewTitles,
    runXtreamDailyUpdate,
    startXtreamDailyUpdate,
    XTREAM_NEW_TITLES_URL,
    XTREAM_UPDATE_CHECK_MS,
    XTREAM_UPDATE_IDLE_SETTLE_MS,
    XtreamPassMemory,
    xtreamNewTitlesText,
    type XtreamNewTitles,
} from './xtream-daily-update-runtime';

const accounts = [
    { _id: 'a', title: 'Compte A' },
    { _id: 'fresh', title: 'Compte du jour' },
    { _id: 'b', title: 'Compte B' },
] as PlaylistMeta[];

function done(updateDate: number | undefined, shrunk: string[] = []) {
    return {
        status: 'done' as const,
        outcome: { types: [] },
        ...(updateDate === undefined ? {} : { updateDate }),
        shrunk,
        changed: false,
    };
}

/** One catalog applied, with this many rows added. */
function synced(added: number): XtreamCatalogSyncResult {
    return {
        success: true,
        applied: true,
        added,
        updated: 0,
        removed: 0,
        categoriesAdded: 0,
        categoriesRenamed: 0,
        categoriesRemoved: 0,
    };
}

/** Read in full: these films, series and channels added. */
function adding(movies: number, series: number, live = 0) {
    const outcome: XtreamCatalogUpdateOutcome = {
        types: [
            { type: 'movie', downloaded: true, ...synced(movies) },
            { type: 'series', downloaded: true, ...synced(series) },
            { type: 'live', downloaded: true, ...synced(live) },
        ],
    };
    return {
        ...done(5),
        outcome,
        changed: movies + series + live > 0,
    };
}

const NEW = 'HOME.PLAYLISTS.XTREAM_NEW_TITLES';

/** A toast's ref, as Material hands it: its button, its end. */
function toastRef() {
    const action = new Subject<void>();
    const dismissed = new Subject<void>();
    return {
        action,
        dismissed,
        ref: {
            onAction: () => action.asObservable(),
            afterDismissed: () => dismissed.asObservable(),
        },
    };
}

describe('runXtreamDailyUpdate (R5, C207 b)', () => {
    let store: MockStore;
    let refresh: { isDue: jest.Mock; updateAccount: jest.Mock };
    let snackBar: { open: jest.Mock };
    let router: { navigateByUrl: jest.Mock };
    let warn: jest.SpyInstance;
    /** What this app's players, the TV and the phone read. */
    let playing: { playingNow: WritableSignal<readonly string[]> };
    /** MPV or VLC outside the app. */
    let external: {
        activeSession: WritableSignal<ExternalPlayerSession | null>;
    };
    /** Loaded as the runtime loads it: in its own chunk, never statically. */
    let playingToken: unknown;

    beforeAll(async () => {
        ({ PlayingAnywhereService: playingToken } =
            await import('@iptvnator/ui/playback/playing-streams'));
    });

    function setUp(loaded: boolean) {
        refresh = {
            isDue: jest.fn(
                (playlist: PlaylistMeta) => playlist._id !== 'fresh'
            ),
            updateAccount: jest.fn(),
        };
        snackBar = { open: jest.fn().mockResolvedValue(null) };
        router = { navigateByUrl: jest.fn().mockResolvedValue(true) };
        playing = { playingNow: signal<readonly string[]>([]) };
        external = {
            activeSession: signal<ExternalPlayerSession | null>(null),
        };
        TestBed.configureTestingModule({
            providers: [
                provideMockStore({
                    selectors: [
                        { selector: selectPlaylistsLoadingFlag, value: loaded },
                        { selector: selectAllPlaylistsMeta, value: accounts },
                    ],
                }),
                { provide: XtreamDailyRefreshService, useValue: refresh },
                { provide: LazySnackBar, useValue: snackBar },
                { provide: Router, useValue: router },
                {
                    provide: TranslateService,
                    useValue: {
                        // The key, then each value: « KEY|Compte B ».
                        instant: (
                            key: string,
                            params?: Record<string, unknown>
                        ) =>
                            params === undefined
                                ? key
                                : [key, ...Object.values(params)].join('|'),
                    },
                },
                { provide: playingToken, useValue: playing },
                { provide: PORTAL_EXTERNAL_PLAYBACK, useValue: external },
            ],
        });
        store = TestBed.inject(MockStore);
        jest.spyOn(store, 'dispatch');
    }

    beforeEach(() => {
        warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    });

    afterEach(() => {
        warn.mockRestore();
        TestBed.resetTestingModule();
    });

    it('updates the accounts due, one at a time; the store follows the day without writing it again', async () => {
        setUp(true);
        let finishA: (value: unknown) => void = () => undefined;
        refresh.updateAccount
            .mockReturnValueOnce(
                new Promise((resolve) => {
                    finishA = resolve;
                })
            )
            .mockResolvedValueOnce(done(undefined, ['movie']));

        const running = TestBed.runInInjectionContext(runXtreamDailyUpdate);
        await new Promise((resolve) => setTimeout(resolve, 0));
        // B waits for A.
        expect(refresh.updateAccount).toHaveBeenCalledTimes(1);
        finishA(done(1234));
        await running;

        expect(
            refresh.updateAccount.mock.calls.map(([playlist]) => playlist._id)
        ).toEqual(['a', 'b']);
        expect(store.dispatch).toHaveBeenCalledTimes(1);
        expect(store.dispatch).toHaveBeenCalledWith(
            PlaylistActions.updatePlaylistMeta({
                playlist: { _id: 'a', updateDate: 1234 } as PlaylistMeta,
                persist: false,
            })
        );
        // B's list was much shorter: kept, and said.
        expect(snackBar.open).toHaveBeenCalledTimes(1);
        expect(snackBar.open.mock.calls[0][0]).toBe(
            'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.SHRUNK|Compte B'
        );
        // C221 c: the day's update stays prudent — no « Appliquer quand même ».
        expect(snackBar.open.mock.calls[0][1]).toBeUndefined();
        expect(
            refresh.updateAccount.mock.calls.every((call) => call.length === 1)
        ).toBe(true);
    });

    it('an account that fails does not stop the next, and its error message is never logged', async () => {
        setUp(true);
        refresh.updateAccount
            .mockRejectedValueOnce(
                new TypeError('http://user:secret@host/player_api.php')
            )
            .mockResolvedValueOnce(done(99));

        await TestBed.runInInjectionContext(runXtreamDailyUpdate);

        expect(refresh.updateAccount).toHaveBeenCalledTimes(2);
        expect(store.dispatch).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(warn.mock.calls)).not.toContain('secret');
        expect(warn.mock.calls[0]).toContain('TypeError');
    });

    it('waits for the sources to be loaded', async () => {
        setUp(false);
        refresh.updateAccount.mockResolvedValue(done(5));
        const running = TestBed.runInInjectionContext(runXtreamDailyUpdate);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(refresh.updateAccount).not.toHaveBeenCalled();

        store.overrideSelector(selectPlaylistsLoadingFlag, true);
        store.refreshState();
        await running;
        expect(refresh.updateAccount).toHaveBeenCalledTimes(2);
    });

    describe('the new films and series, said in one toast (3R-NOUVEAUTES-NOTIF, choice 2 b)', () => {
        const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

        it('an update that adds 3 films and 1 series: exactly one toast, and its « Voir » opens the dashboard', async () => {
            setUp(true);
            const toast = toastRef();
            snackBar.open.mockResolvedValue(toast.ref);
            refresh.isDue.mockImplementation(
                (playlist: PlaylistMeta) => playlist._id === 'a'
            );
            // Twelve channels as well: they never count.
            refresh.updateAccount.mockResolvedValue(adding(3, 1, 12));

            await TestBed.runInInjectionContext(runXtreamDailyUpdate);
            await settle();

            expect(snackBar.open).toHaveBeenCalledTimes(1);
            expect(snackBar.open).toHaveBeenCalledWith(
                `${NEW}.BOTH|${NEW}.MOVIES_MANY|3|${NEW}.SERIES_ONE|1`,
                `${NEW}.VIEW`,
                { duration: 15_000 }
            );
            expect(router.navigateByUrl).not.toHaveBeenCalled();

            toast.action.next();
            expect(router.navigateByUrl).toHaveBeenCalledTimes(1);
            expect(router.navigateByUrl).toHaveBeenCalledWith(
                '/workspace/dashboard'
            );
            expect(XTREAM_NEW_TITLES_URL).toBe('/workspace/dashboard');
        });

        it('says only what is not 0, in the singular or the plural; the channels never count', () => {
            const translate = {
                instant: (key: string, params?: Record<string, unknown>) =>
                    params === undefined
                        ? key
                        : [key, ...Object.values(params)].join('|'),
            };
            const text = (movies: number, series: number) =>
                xtreamNewTitlesText(translate, { movies, series });

            expect(text(1, 0)).toBe(`${NEW}.MOVIES_ONE|1`);
            expect(text(2, 0)).toBe(`${NEW}.MOVIES_MANY|2`);
            expect(text(0, 1)).toBe(`${NEW}.SERIES_ONE|1`);
            expect(text(0, 3)).toBe(`${NEW}.SERIES_MANY|3`);
            expect(text(1, 1)).toBe(
                `${NEW}.BOTH|${NEW}.MOVIES_ONE|1|${NEW}.SERIES_ONE|1`
            );
            expect(text(0, 0)).toBe('');
            expect(countXtreamNewTitles(adding(4, 2, 40).outcome)).toEqual({
                movies: 4,
                series: 2,
            });
            expect(countXtreamNewTitles(adding(0, 0, 40).outcome)).toEqual({
                movies: 0,
                series: 0,
            });
        });

        it('two accounts in one pass: one toast, their films and series summed up', async () => {
            setUp(true);
            refresh.updateAccount
                .mockResolvedValueOnce(adding(2, 1))
                .mockResolvedValueOnce(adding(1, 0, 3));

            await TestBed.runInInjectionContext(runXtreamDailyUpdate);
            await settle();

            expect(refresh.updateAccount).toHaveBeenCalledTimes(2);
            expect(snackBar.open).toHaveBeenCalledTimes(1);
            expect(snackBar.open.mock.calls[0][0]).toBe(
                `${NEW}.BOTH|${NEW}.MOVIES_MANY|3|${NEW}.SERIES_ONE|1`
            );
        });

        it('no film and no series added — channels only, a restore, a first import, a catalog kept by a guard —: no toast', async () => {
            setUp(true);
            refresh.updateAccount
                // Channels only.
                .mockResolvedValueOnce(adding(0, 0, 7))
                // A restore applied: the lists changed, the provider added
                // nothing (`added` is counted before the restore).
                .mockResolvedValueOnce({ ...adding(0, 0), changed: true });
            await TestBed.runInInjectionContext(runXtreamDailyUpdate);

            refresh.updateAccount
                .mockResolvedValueOnce({
                    ...done(undefined),
                    outcome: {
                        types: [
                            // Its first import not over: the worker kept it.
                            {
                                type: 'movie',
                                downloaded: true,
                                ...synced(9),
                                applied: false,
                                skipped: 'not-imported',
                            },
                            // A list much shorter than its catalog, kept.
                            {
                                type: 'series',
                                downloaded: true,
                                ...synced(4),
                                applied: false,
                                skipped: 'shrunk',
                            },
                            { type: 'live', downloaded: false },
                        ],
                    },
                })
                .mockResolvedValueOnce(done(5));
            await TestBed.runInInjectionContext(runXtreamDailyUpdate);
            await settle();

            expect(refresh.updateAccount).toHaveBeenCalledTimes(4);
            expect(snackBar.open).not.toHaveBeenCalled();
        });

        it('« Actualiser » goes through the service alone: the pass after it finds its account read in full, and says nothing', async () => {
            setUp(true);
            // Read in full by « Actualiser » a moment before: not due.
            refresh.isDue.mockReturnValue(false);

            await TestBed.runInInjectionContext(runXtreamDailyUpdate);
            await settle();

            expect(refresh.updateAccount).not.toHaveBeenCalled();
            expect(snackBar.open).not.toHaveBeenCalled();
        });

        it('after the pass’s « liste raccourcie », never over it: the new titles open once it is gone', async () => {
            setUp(true);
            const shrunk = toastRef();
            snackBar.open
                .mockResolvedValueOnce(shrunk.ref)
                .mockResolvedValue(null);
            refresh.updateAccount
                .mockResolvedValueOnce({
                    ...done(undefined, ['movie']),
                    outcome: adding(0, 2).outcome,
                })
                .mockResolvedValueOnce(done(5));

            await TestBed.runInInjectionContext(runXtreamDailyUpdate);
            await settle();
            // « Liste raccourcie » as before: its text, no button, 10 s.
            expect(snackBar.open).toHaveBeenCalledTimes(1);
            expect(snackBar.open).toHaveBeenCalledWith(
                'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.SHRUNK|Compte A',
                undefined,
                { duration: 10_000 }
            );

            shrunk.dismissed.next();
            await settle();
            expect(snackBar.open).toHaveBeenCalledTimes(2);
            expect(snackBar.open.mock.calls[1][0]).toBe(`${NEW}.SERIES_MANY|2`);
        });

        it('while its toast waits, the titles of the next pass join it; a toast on screen is never closed by the next one', async () => {
            const memory = new XtreamPassMemory();
            let ready: () => void = () => undefined;
            let goneNow: () => void = () => undefined;
            const shown: XtreamNewTitles[] = [];
            const show = jest.fn((titles: XtreamNewTitles) => {
                shown.push(titles);
                return new Promise<void>((resolve) => {
                    goneNow = resolve;
                });
            });

            memory.announce(
                { movies: 1, series: 0 },
                () =>
                    new Promise<void>((resolve) => {
                        ready = resolve;
                    }),
                show
            );
            memory.announce(
                { movies: 2, series: 1 },
                () => Promise.resolve(),
                show
            );
            await settle();
            expect(show).not.toHaveBeenCalled();

            ready();
            await settle();
            expect(shown).toEqual([{ movies: 3, series: 1 }]);

            // On screen: the next one waits for it to go.
            memory.announce(
                { movies: 0, series: 4 },
                () => Promise.resolve(),
                show
            );
            await settle();
            expect(show).toHaveBeenCalledTimes(1);
            goneNow();
            await settle();
            expect(shown).toEqual([
                { movies: 3, series: 1 },
                { movies: 0, series: 4 },
            ]);
        });
    });

    describe('startXtreamDailyUpdate, once the chunk is loaded (R-octets-initiaux)', () => {
        type Bridge = Record<string, unknown> | undefined;
        const host = window as unknown as {
            electron?: Bridge;
            requestIdleCallback?: unknown;
        };
        const original = host.electron;
        const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

        afterEach(() => {
            host.electron = original;
            delete host.requestIdleCallback;
        });

        it("waits for the renderer's idle moment, at most 10 s, then updates in the app's injection context", async () => {
            setUp(true);
            refresh.updateAccount.mockResolvedValue(done(5));
            host.electron = { xtreamUpdateCatalog: jest.fn() };
            let idleRun: (() => void) | undefined;
            const idle = jest.fn((run: () => void) => {
                idleRun = run;
                return 1;
            });
            host.requestIdleCallback = idle;

            startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
            expect(idle).toHaveBeenCalledWith(expect.any(Function), {
                timeout: 10_000,
            });
            await settle();
            expect(refresh.updateAccount).not.toHaveBeenCalled();

            idleRun?.();
            await settle();
            expect(
                refresh.updateAccount.mock.calls.map(([p]) => p._id)
            ).toEqual(['a', 'b']);
        });

        it('without requestIdleCallback, on the next turn', async () => {
            setUp(true);
            refresh.updateAccount.mockResolvedValue(done(5));
            host.electron = { xtreamUpdateCatalog: jest.fn() };

            startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
            expect(refresh.isDue).not.toHaveBeenCalled();
            await settle();
            expect(refresh.updateAccount).toHaveBeenCalledTimes(2);
        });

        it('an older preload, without the update: nothing runs', async () => {
            setUp(true);
            host.electron = { xtreamDailyUpdateStartMs: 0 };
            startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
            host.electron = undefined;
            startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
            await settle();
            expect(refresh.isDue).not.toHaveBeenCalled();
            expect(refresh.updateAccount).not.toHaveBeenCalled();
        });

        it('an update that fails at its start is said, never its message', async () => {
            setUp(true);
            host.electron = { xtreamUpdateCatalog: jest.fn() };
            jest.spyOn(store, 'select').mockImplementation(() => {
                throw new TypeError('http://user:secret@host');
            });

            startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
            await settle();
            expect(warn).toHaveBeenCalledWith(
                '[Xtream daily update] Not started:',
                'TypeError'
            );
            expect(JSON.stringify(warn.mock.calls)).not.toContain('secret');
        });

        describe('while the app stays open (3R-NOUVEAUTES-AUTO, C251 b)', () => {
            const film = 'http://provider.test/movie/u/p/1.mp4';
            let online: jest.SpyInstance | undefined;
            const ids = () =>
                refresh.updateAccount.mock.calls.map(
                    ([playlist]) => playlist._id
                );
            /** Lets the fake time run, and every promise it wakes. */
            const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);
            /** A signal set: the effects see it at the next tick. */
            const tick = () => TestBed.tick();

            beforeEach(() => {
                jest.useFakeTimers();
                host.electron = { xtreamUpdateCatalog: jest.fn() };
            });

            afterEach(() => {
                // The injector first, while its timers are still the fake ones.
                TestBed.resetTestingModule();
                jest.useRealTimers();
                online?.mockRestore();
                online = undefined;
            });

            it('an account that becomes due while the app stays open is updated at the next pass, 30 min later, without a new launch', async () => {
                setUp(true);
                const due = new Set<string>();
                refresh.isDue.mockImplementation((playlist: PlaylistMeta) =>
                    due.has(playlist._id)
                );
                refresh.updateAccount.mockResolvedValue(done(5));

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                await pass(0);
                // The launch's pass: nothing due.
                expect(refresh.isDue).toHaveBeenCalled();
                expect(refresh.updateAccount).not.toHaveBeenCalled();

                due.add('b');
                await pass(XTREAM_UPDATE_CHECK_MS - 1);
                expect(refresh.updateAccount).not.toHaveBeenCalled();
                await pass(1);
                expect(ids()).toEqual(['b']);
                // C221 c: never « Appliquer quand même »; the lists reload
                // once nothing plays.
                expect(refresh.updateAccount.mock.calls[0][1]).toEqual({
                    waitBeforeReload: expect.any(Function),
                });
                expect(store.dispatch).toHaveBeenCalledWith(
                    PlaylistActions.updatePlaylistMeta({
                        playlist: { _id: 'b', updateDate: 5 } as PlaylistMeta,
                        persist: false,
                    })
                );
            });

            it('never two passes at once: a pass still running lets the next checks go by', async () => {
                setUp(true);
                let finishA: (value: unknown) => void = () => undefined;
                refresh.updateAccount
                    .mockReturnValueOnce(
                        new Promise((resolve) => {
                            finishA = resolve;
                        })
                    )
                    .mockResolvedValue(done(5));

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                await pass(0);
                expect(ids()).toEqual(['a']);
                const checked = refresh.isDue.mock.calls.length;

                // Two checks go by while A still downloads: no second pass.
                await pass(2 * XTREAM_UPDATE_CHECK_MS);
                expect(ids()).toEqual(['a']);
                expect(refresh.isDue).toHaveBeenCalledTimes(checked);

                finishA(done(1));
                await pass(0);
                expect(ids()).toEqual(['a', 'b']);
                // The next check after it: a pass again.
                await pass(XTREAM_UPDATE_CHECK_MS);
                expect(ids()).toEqual(['a', 'b', 'a', 'b']);
            });

            it('nothing starts while something plays; it starts a minute after the playback ends, and a playback that comes back starts the minute again', async () => {
                setUp(true);
                refresh.updateAccount.mockResolvedValue(done(5));
                playing.playingNow.set([film]);

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                tick();
                await pass(10 * 60 * 1000);
                expect(refresh.updateAccount).not.toHaveBeenCalled();

                // The film ends; the next episode starts 30 s later.
                playing.playingNow.set([]);
                tick();
                await pass(30_000);
                playing.playingNow.set([
                    'http://provider.test/series/u/p/2.mp4',
                ]);
                tick();
                await pass(XTREAM_UPDATE_IDLE_SETTLE_MS);
                expect(refresh.updateAccount).not.toHaveBeenCalled();

                playing.playingNow.set([]);
                tick();
                await pass(XTREAM_UPDATE_IDLE_SETTLE_MS - 1);
                expect(refresh.updateAccount).not.toHaveBeenCalled();
                await pass(1);
                expect(ids()).toEqual(['a', 'b']);
            });

            it('nor while MPV or VLC reads outside the app; its closed session, kept by the app, no longer counts', async () => {
                setUp(true);
                refresh.updateAccount.mockResolvedValue(done(5));
                const session = {
                    id: 'outside',
                    status: 'playing',
                    title: 'Film',
                    streamUrl: film,
                } as ExternalPlayerSession;
                external.activeSession.set(session);

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                tick();
                await pass(10 * 60 * 1000);
                expect(refresh.updateAccount).not.toHaveBeenCalled();

                // The app's service never sets it back to null.
                external.activeSession.set({ ...session, status: 'closed' });
                tick();
                await pass(XTREAM_UPDATE_IDLE_SETTLE_MS - 1);
                expect(refresh.updateAccount).not.toHaveBeenCalled();
                await pass(1);
                expect(ids()).toEqual(['a', 'b']);
            });

            it('a channel started during an update: the day follows at once, the lists and the toast wait for its end', async () => {
                setUp(true);
                let finishA: (value: unknown) => void = () => undefined;
                refresh.updateAccount
                    .mockReturnValueOnce(
                        new Promise((resolve) => {
                            finishA = resolve;
                        })
                    )
                    .mockResolvedValue(done(5));

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                await pass(0);
                expect(ids()).toEqual(['a']);
                const { waitBeforeReload } = refresh.updateAccount.mock
                    .calls[0][1] as { waitBeforeReload: () => Promise<void> };

                playing.playingNow.set(['http://provider.test/live/u/p/3.ts']);
                tick();
                let reloaded = false;
                void waitBeforeReload().then(() => {
                    reloaded = true;
                });
                finishA(done(1234, ['movie']));
                await pass(10 * 60 * 1000);
                // The store follows the database at once.
                expect(store.dispatch).toHaveBeenCalledWith(
                    PlaylistActions.updatePlaylistMeta({
                        playlist: {
                            _id: 'a',
                            updateDate: 1234,
                        } as PlaylistMeta,
                        persist: false,
                    })
                );
                // Nothing over the channel: no reload, no toast, B waits.
                expect(reloaded).toBe(false);
                expect(snackBar.open).not.toHaveBeenCalled();
                expect(ids()).toEqual(['a']);

                playing.playingNow.set([]);
                tick();
                await pass(XTREAM_UPDATE_IDLE_SETTLE_MS - 1);
                expect(reloaded).toBe(false);
                expect(snackBar.open).not.toHaveBeenCalled();
                await pass(1);
                expect(reloaded).toBe(true);
                expect(snackBar.open).toHaveBeenCalledTimes(1);
                expect(snackBar.open.mock.calls[0][0]).toBe(
                    'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.SHRUNK|Compte A'
                );
                expect(ids()).toEqual(['a', 'b']);
            });

            it('offline, a pass does nothing and the next one tries again', async () => {
                setUp(true);
                const due = new Set<string>();
                refresh.isDue.mockImplementation((playlist: PlaylistMeta) =>
                    due.has(playlist._id)
                );
                refresh.updateAccount.mockResolvedValue(done(5));
                online = jest
                    .spyOn(window.navigator, 'onLine', 'get')
                    .mockReturnValue(false);

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                await pass(0);
                due.add('a');
                const checked = refresh.isDue.mock.calls.length;
                await pass(XTREAM_UPDATE_CHECK_MS);
                expect(refresh.isDue).toHaveBeenCalledTimes(checked);
                expect(refresh.updateAccount).not.toHaveBeenCalled();

                online.mockReturnValue(true);
                await pass(XTREAM_UPDATE_CHECK_MS);
                expect(ids()).toEqual(['a']);
            });

            it('once the injector is destroyed, no pass any more — not even the one that waited for a film', async () => {
                setUp(true);
                refresh.updateAccount.mockResolvedValue(done(5));
                playing.playingNow.set([film]);

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                tick();
                await pass(0);
                const checked = refresh.isDue.mock.calls.length;
                expect(checked).toBeGreaterThan(0);

                // The 30-min check is armed…
                expect(jest.getTimerCount()).toBeGreaterThan(0);
                TestBed.resetTestingModule();
                // …and goes with the app: no timer left behind.
                expect(jest.getTimerCount()).toBe(0);
                playing.playingNow.set([]);
                await pass(3 * XTREAM_UPDATE_CHECK_MS);
                expect(refresh.updateAccount).not.toHaveBeenCalled();
                expect(refresh.isDue).toHaveBeenCalledTimes(checked);
            });

            it('a list it could not read in full is tried again at the next pass, then 1 h and 2 h later, its « liste raccourcie » said once; read in full, all starts again', async () => {
                setUp(true);
                refresh.isDue.mockImplementation(
                    (playlist: PlaylistMeta) => playlist._id === 'a'
                );
                // A list much shorter than its catalog: the day not written.
                refresh.updateAccount.mockResolvedValue(
                    done(undefined, ['movie'])
                );
                const tries = () => refresh.updateAccount.mock.calls.length;

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                await pass(0);
                expect(tries()).toBe(1);
                expect(snackBar.open).toHaveBeenCalledTimes(1);

                // The next pass tries again; then one pass sits out (1 h).
                await pass(XTREAM_UPDATE_CHECK_MS);
                expect(tries()).toBe(2);
                await pass(XTREAM_UPDATE_CHECK_MS);
                expect(tries()).toBe(2);
                await pass(XTREAM_UPDATE_CHECK_MS);
                expect(tries()).toBe(3);
                // Then three (2 h).
                await pass(3 * XTREAM_UPDATE_CHECK_MS);
                expect(tries()).toBe(3);
                await pass(XTREAM_UPDATE_CHECK_MS);
                expect(tries()).toBe(4);
                // The same short list, told once while the app stays open.
                expect(snackBar.open).toHaveBeenCalledTimes(1);

                // Read in full at last (seven passes sat out: 4 h).
                refresh.updateAccount.mockResolvedValue(done(5));
                await pass(7 * XTREAM_UPDATE_CHECK_MS);
                expect(tries()).toBe(4);
                await pass(XTREAM_UPDATE_CHECK_MS);
                expect(tries()).toBe(5);

                // A new failure starts from the next pass again, and says so.
                refresh.updateAccount.mockResolvedValue(
                    done(undefined, ['movie'])
                );
                await pass(XTREAM_UPDATE_CHECK_MS);
                expect(tries()).toBe(6);
                expect(snackBar.open).toHaveBeenCalledTimes(2);
                await pass(XTREAM_UPDATE_CHECK_MS);
                expect(tries()).toBe(7);
            });

            it('an account that throws sits out its passes as well, and the others go on', async () => {
                setUp(true);
                refresh.updateAccount.mockImplementation(
                    async (playlist: PlaylistMeta) => {
                        if (playlist._id === 'a') throw new TypeError('down');
                        return done(undefined);
                    }
                );
                const tried = (id: string) =>
                    ids().filter((x) => x === id).length;

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                await pass(0);
                expect([tried('a'), tried('b')]).toEqual([1, 1]);
                await pass(XTREAM_UPDATE_CHECK_MS);
                expect([tried('a'), tried('b')]).toEqual([2, 2]);
                // Both failed twice: both sit out one pass.
                await pass(XTREAM_UPDATE_CHECK_MS);
                expect([tried('a'), tried('b')]).toEqual([2, 2]);
                await pass(XTREAM_UPDATE_CHECK_MS);
                expect([tried('a'), tried('b')]).toEqual([3, 3]);
            });

            it('an account that keeps failing is tried again as before — 30 min, 1 h, 2 h, 4 h — then every 6 h, never later (3R-NOUVEAUTES-6H)', async () => {
                setUp(true);
                refresh.isDue.mockImplementation(
                    (playlist: PlaylistMeta) => playlist._id === 'a'
                );
                // Its provider down: its day is never written.
                refresh.updateAccount.mockResolvedValue(done(undefined));

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                await pass(0);
                expect(ids()).toEqual(['a']);
                const triedAt = [0];
                for (let check = 1; check <= 40; check += 1) {
                    const before = refresh.updateAccount.mock.calls.length;
                    await pass(XTREAM_UPDATE_CHECK_MS);
                    if (refresh.updateAccount.mock.calls.length > before)
                        triedAt.push(check);
                }

                // 1, 2, 4, 8 passes as before; then 12 (6 h), never 16, 32
                // or 48 (a day).
                expect(triedAt).toEqual([0, 1, 3, 7, 15, 27, 39]);
                const gaps = triedAt
                    .slice(1)
                    .map(
                        (at, index) =>
                            (at - triedAt[index]) * XTREAM_UPDATE_CHECK_MS
                    );
                expect(Math.max(...gaps)).toBe(XTREAM_DAILY_UPDATE_MS);
            });

            it('the new titles wait for the end of a playback, then a minute — a playback back within it starts the minute again —, then are said once (3R-NOUVEAUTES-NOTIF)', async () => {
                setUp(true);
                refresh.isDue.mockImplementation(
                    (playlist: PlaylistMeta) => playlist._id === 'a'
                );
                let finishA: (value: unknown) => void = () => undefined;
                refresh.updateAccount
                    .mockReturnValueOnce(
                        new Promise((resolve) => {
                            finishA = resolve;
                        })
                    )
                    .mockResolvedValue(done(5));

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                await pass(0);
                expect(ids()).toEqual(['a']);
                // A film starts while the account downloads.
                playing.playingNow.set([film]);
                tick();
                finishA(adding(2, 0));
                await pass(10 * 60 * 1000);
                expect(snackBar.open).not.toHaveBeenCalled();

                // The film ends; the next episode starts 30 s later.
                playing.playingNow.set([]);
                tick();
                await pass(30_000);
                playing.playingNow.set([
                    'http://provider.test/series/u/p/2.mp4',
                ]);
                tick();
                await pass(XTREAM_UPDATE_IDLE_SETTLE_MS);
                expect(snackBar.open).not.toHaveBeenCalled();

                playing.playingNow.set([]);
                tick();
                await pass(XTREAM_UPDATE_IDLE_SETTLE_MS - 1);
                expect(snackBar.open).not.toHaveBeenCalled();
                await pass(1);
                expect(snackBar.open).toHaveBeenCalledTimes(1);
                expect(snackBar.open.mock.calls[0][0]).toBe(
                    `${NEW}.MOVIES_MANY|2`
                );

                // The passes after it bring nothing new: nothing more said.
                await pass(2 * XTREAM_UPDATE_CHECK_MS);
                expect(ids()).toEqual(['a', 'a', 'a']);
                expect(snackBar.open).toHaveBeenCalledTimes(1);
            });

            it('once the injector is destroyed, the new titles that waited for a film are never said', async () => {
                setUp(true);
                refresh.isDue.mockImplementation(
                    (playlist: PlaylistMeta) => playlist._id === 'a'
                );
                let finishA: (value: unknown) => void = () => undefined;
                refresh.updateAccount.mockReturnValueOnce(
                    new Promise((resolve) => {
                        finishA = resolve;
                    })
                );

                startXtreamDailyUpdate(TestBed.inject(EnvironmentInjector));
                await pass(0);
                playing.playingNow.set([film]);
                tick();
                finishA(adding(1, 1));
                await pass(60_000);
                expect(snackBar.open).not.toHaveBeenCalled();

                TestBed.resetTestingModule();
                // Nothing left behind: no timer.
                expect(jest.getTimerCount()).toBe(0);
                playing.playingNow.set([]);
                await pass(3 * XTREAM_UPDATE_CHECK_MS);
                expect(snackBar.open).not.toHaveBeenCalled();
            });
        });
    });
});
