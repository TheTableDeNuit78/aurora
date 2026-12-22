import { createEnvironmentInjector, EnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { ActionsSubject } from '@ngrx/store';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import {
    PlaylistActions,
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
// eslint-disable-next-line @nx/enforce-module-boundaries -- a spec is never bundled: there is no lazy chunk here for this import to pull in
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
// eslint-disable-next-line @nx/enforce-module-boundaries -- a spec is never bundled: there is no lazy chunk here for this import to pull in
import {
    DatabaseService,
    LazySnackBar,
    SourceActivityService,
    XtreamPendingRestoreService,
} from '@iptvnator/services';
// eslint-disable-next-line @nx/enforce-module-boundaries -- a spec is never bundled: there is no lazy chunk here for this import to pull in
import {
    XTREAM_CATALOG_CHANGED_EVENT,
    XtreamDailyRefreshService,
    type XtreamNewAccountImport,
} from '@iptvnator/services/xtream-daily-refresh';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import {
    openXtreamAccountId,
    startXtreamFirstImport,
    XTREAM_FIRST_IMPORT_CHECK_MS,
    type XtreamFirstImportOptions,
} from './xtream-first-import-runtime';

/**
 * 3B-COMPTE-NEUF-PREPARE: a new account — a backup's, the phone's — is
 * prepared in the background, one at a time, without being opened, and
 * nothing is shown over the dashboard.
 */
const account = (id: string): PlaylistMeta =>
    ({
        _id: id,
        title: `Compte ${id}`,
        serverUrl: `http://${id.toLowerCase()}.example.invalid`,
        username: 'u',
        password: 'secret',
        xtreamContentTypes: ['movie'],
    }) as unknown as PlaylistMeta;
const m3u = { _id: 'M', title: 'Liste', url: 'x' } as unknown as PlaylistMeta;

const done = (updateDate = 1234): XtreamNewAccountImport => ({
    status: 'done',
    outcome: { types: [] },
    changed: true,
    updateDate,
});

/** Lets every pending promise settle (the fake timers leave them alone). */
async function flush(): Promise<void> {
    for (let turn = 0; turn < 60; turn++) await Promise.resolve();
}

describe('startXtreamFirstImport (3B-COMPTE-NEUF-PREPARE)', () => {
    const host = window as unknown as { electron?: unknown };
    const original = host.electron;
    let store: MockStore;
    let statuses: Record<string, string>;
    let db: {
        getXtreamImportStatus: jest.Mock;
        updateXtreamPlaylistDetails: jest.Mock;
    };
    let pending: {
        getOrThrow: jest.Mock;
        getSnapshotOrThrow: jest.Mock;
        applyAndConsume: jest.Mock;
    };
    let dataSource: { restoreUserData: jest.Mock };
    let snackBar: { open: jest.Mock };
    let router: { url: string };
    let refresh: XtreamDailyRefreshService;
    let premierImport: jest.SpyInstance;

    beforeEach(() => {
        jest.useFakeTimers();
        statuses = {};
        db = {
            getXtreamImportStatus: jest.fn(
                async (id: string) => statuses[id] ?? 'idle'
            ),
            updateXtreamPlaylistDetails: jest.fn().mockResolvedValue(true),
        };
        pending = {
            getOrThrow: jest.fn().mockReturnValue(null),
            getSnapshotOrThrow: jest.fn().mockReturnValue(null),
            applyAndConsume: jest.fn(),
        };
        dataSource = {
            restoreUserData: jest.fn().mockResolvedValue(undefined),
        };
        snackBar = { open: jest.fn() };
        router = { url: '/workspace/dashboard' };
        TestBed.configureTestingModule({
            providers: [
                provideMockStore({ initialState: {} }),
                { provide: DatabaseService, useValue: db },
                { provide: XtreamPendingRestoreService, useValue: pending },
                { provide: XTREAM_DATA_SOURCE, useValue: dataSource },
                { provide: LazySnackBar, useValue: snackBar },
                { provide: Router, useValue: router },
            ],
        });
        store = TestBed.inject(MockStore);
        refresh = TestBed.inject(XtreamDailyRefreshService);
        premierImport = jest.spyOn(refresh, 'importNewAccount');
        premierImport.mockImplementation(async (playlist: PlaylistMeta) => {
            statuses[playlist._id] = 'completed';
            return done();
        });
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        store.resetSelectors();
        jest.useRealTimers();
        jest.restoreAllMocks();
        host.electron = original;
    });

    function setAccounts(accounts: PlaylistMeta[]): void {
        store.overrideSelector(selectAllPlaylistsMeta, accounts);
        store.refreshState();
    }

    function start(
        accounts: PlaylistMeta[],
        options: XtreamFirstImportOptions = {}
    ): void {
        store.overrideSelector(selectPlaylistsLoadingFlag, true);
        setAccounts(accounts);
        startXtreamFirstImport(TestBed.inject(EnvironmentInjector), {
            quiet: () => Promise.resolve(),
            ...options,
        });
    }

    const askedFor = (id: string) =>
        premierImport.mock.calls.filter(
            ([playlist]) => (playlist as PlaylistMeta)._id === id
        ).length;

    it('at the launch, prepares the account never prepared, not the one already prepared', async () => {
        statuses['B'] = 'completed';
        start([account('A'), account('B'), m3u]);
        await flush();

        expect(premierImport).toHaveBeenCalledTimes(1);
        expect(premierImport.mock.calls[0][0]._id).toBe('A');
    });

    it('prepares an account that comes after the launch, without being opened', async () => {
        statuses['B'] = 'completed';
        start([account('B')]);
        await flush();
        expect(premierImport).not.toHaveBeenCalled();

        setAccounts([account('B'), account('C')]);
        jest.advanceTimersByTime(5000);
        await flush();

        expect(premierImport).toHaveBeenCalledWith(
            expect.objectContaining({ _id: 'C' }),
            expect.anything()
        );
    });

    it('two signals and three accounts: each once, one at a time', async () => {
        let enVol = 0;
        let maxEnVol = 0;
        const answers: Array<() => void> = [];
        premierImport.mockImplementation(
            (playlist: PlaylistMeta) =>
                new Promise<XtreamNewAccountImport>((resolve) => {
                    enVol++;
                    maxEnVol = Math.max(maxEnVol, enVol);
                    answers.push(() => {
                        enVol--;
                        statuses[playlist._id] = 'completed';
                        resolve(done());
                    });
                })
        );
        start([account('A'), account('B')]);
        await flush();
        // A new account, then the 30 minutes' pass, while A is prepared.
        setAccounts([account('A'), account('B'), account('C')]);
        jest.advanceTimersByTime(5000);
        await flush();
        jest.advanceTimersByTime(XTREAM_FIRST_IMPORT_CHECK_MS);
        await flush();
        while (answers.length) {
            answers.shift()?.();
            await flush();
        }
        jest.advanceTimersByTime(XTREAM_FIRST_IMPORT_CHECK_MS);
        await flush();

        expect(premierImport).toHaveBeenCalledTimes(3);
        expect(maxEnVol).toBe(1);
        expect(premierImport.mock.calls.map(([p]) => p._id)).toEqual([
            'A',
            'B',
            'C',
        ]);
    });

    it('a failure does not stop the next account, and is tried again at the next pass; the log never holds the address', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {
            /* kept quiet */
        });
        premierImport.mockImplementationOnce(async () => {
            throw new TypeError('http://a.example.invalid/player_api.php');
        });
        start([account('A'), account('B')]);
        await flush();

        expect(askedFor('A')).toBe(1);
        expect(askedFor('B')).toBe(1);
        expect(warn).toHaveBeenCalledWith(
            '[Aurora] Preparing a new account failed:',
            'TypeError'
        );
        expect(JSON.stringify(warn.mock.calls)).not.toContain('example');

        jest.advanceTimersByTime(XTREAM_FIRST_IMPORT_CHECK_MS);
        await flush();
        expect(askedFor('A')).toBe(2);
        expect(askedFor('B')).toBe(1);
    });

    it('never an account open, held, imported by its route, updating, or added by this PC', async () => {
        router.url = '/workspace/xtreams/O/vod';
        const activity = TestBed.inject(SourceActivityService);
        const release = activity.begin(['T']);
        statuses['R'] = 'importing';
        jest.spyOn(refresh, 'isUpdating').mockImplementation(
            (id: string) => id === 'U'
        );
        start([account('O'), account('T'), account('R'), account('U')]);
        await flush();
        // « Se connecter »: the form adds it, the app opens it.
        TestBed.inject(ActionsSubject).next(
            PlaylistActions.addPlaylist({ playlist: account('F') as never })
        );
        setAccounts([
            account('O'),
            account('T'),
            account('R'),
            account('U'),
            account('F'),
            account('N'),
        ]);
        jest.advanceTimersByTime(5000);
        await flush();

        for (const id of ['O', 'T', 'R', 'U', 'F'])
            expect(premierImport).not.toHaveBeenCalledWith(
                expect.objectContaining({ _id: id }),
                expect.anything()
            );
        expect(premierImport).toHaveBeenCalledTimes(1);
        expect(premierImport.mock.calls[0][0]._id).toBe('N');
        release();
    });

    it('an account added by the welcome (C353 a: the Accueil, not its route) is prepared after the wait, once', async () => {
        statuses['A0'] = 'completed';
        start([account('A0')]);
        await flush();
        expect(premierImport).not.toHaveBeenCalled();
        TestBed.inject(ActionsSubject).next(
            PlaylistActions.addPlaylist({
                playlist: account('W') as never,
                landing: 'dashboard',
            })
        );
        setAccounts([account('A0'), account('W')]);
        await flush();
        expect(premierImport).not.toHaveBeenCalled();

        jest.advanceTimersByTime(5000);
        await flush();
        expect(premierImport).toHaveBeenCalledTimes(1);
        expect(premierImport.mock.calls[0][0]._id).toBe('W');

        jest.advanceTimersByTime(XTREAM_FIRST_IMPORT_CHECK_MS);
        await flush();
        expect(askedFor('W')).toBe(1);
    });

    it('an account opened while it waits is left to its route', async () => {
        let quietNow!: () => void;
        start([account('P')], {
            quiet: () => new Promise<void>((resolve) => (quietNow = resolve)),
        });
        await flush();
        router.url = '/workspace/xtreams/P/vod';
        quietNow();
        await flush();

        expect(premierImport).not.toHaveBeenCalled();
    });

    it('done: the dashboard reads its rails once, the day is set, the parked restore applied, no toast', async () => {
        const said: unknown[] = [];
        const hear = (event: Event) => said.push((event as CustomEvent).detail);
        window.addEventListener(XTREAM_CATALOG_CHANGED_EVENT, hear);
        premierImport.mockRestore();
        const activity = TestBed.inject(SourceActivityService);
        let heldDuring = false;
        host.electron = {
            xtreamUpdateCatalog: jest.fn(async () => {
                heldDuring = activity.isBusy('A');
                return {
                    types: [
                        {
                            type: 'movie',
                            downloaded: true,
                            success: true,
                            applied: true,
                            added: 3,
                            updated: 0,
                            removed: 0,
                            categoriesAdded: 2,
                            categoriesRenamed: 0,
                            categoriesRemoved: 0,
                        },
                    ],
                };
            }),
        };
        const state = { favorites: [] };
        const snapshot = { playlistId: 'A', revision: 1, state };
        pending.getSnapshotOrThrow.mockReturnValue(snapshot);
        pending.applyAndConsume.mockImplementation(
            async (
                _id: string,
                _snapshot: unknown,
                apply: (value: unknown) => Promise<void>
            ) => {
                await apply(state);
                return 'consumed';
            }
        );
        const dispatch = jest.spyOn(store, 'dispatch');
        start([account('A')]);
        await flush();
        window.removeEventListener(XTREAM_CATALOG_CHANGED_EVENT, hear);

        expect(said).toEqual([{ playlistId: 'A' }]);
        const updateDate =
            db.updateXtreamPlaylistDetails.mock.calls[0][0].updateDate;
        expect(db.updateXtreamPlaylistDetails).toHaveBeenCalledWith({
            id: 'A',
            updateDate,
        });
        expect(dispatch).toHaveBeenCalledWith(
            PlaylistActions.updatePlaylistMeta({
                playlist: { _id: 'A', updateDate } as PlaylistMeta,
                persist: false,
            })
        );
        expect(snackBar.open).not.toHaveBeenCalled();
        expect(dataSource.restoreUserData).toHaveBeenCalledWith('A', state);
        expect(
            dataSource.restoreUserData.mock.invocationCallOrder[0]
        ).toBeLessThan(
            db.updateXtreamPlaylistDetails.mock.invocationCallOrder[0]
        );
        expect(heldDuring).toBe(true);
        expect(activity.isBusy('A')).toBe(false);
    });

    it('while a film plays, nothing starts before its end', async () => {
        let filmEnds!: () => void;
        start([account('A')], {
            quiet: () => new Promise<void>((resolve) => (filmEnds = resolve)),
        });
        await flush();
        jest.advanceTimersByTime(60 * 60 * 1000);
        await flush();
        expect(premierImport).not.toHaveBeenCalled();

        filmEnds();
        await flush();
        expect(premierImport).toHaveBeenCalledTimes(1);
    });

    it('an account deleted while it is prepared: no day set in the store', async () => {
        let answer!: (value: XtreamNewAccountImport) => void;
        premierImport.mockImplementation(
            () =>
                new Promise<XtreamNewAccountImport>(
                    (resolve) => (answer = resolve)
                )
        );
        const dispatch = jest.spyOn(store, 'dispatch');
        start([account('A')]);
        await flush();
        setAccounts([]);
        answer(done());
        await flush();

        expect(premierImport).toHaveBeenCalledTimes(1);
        expect(dispatch).not.toHaveBeenCalled();
        expect(TestBed.inject(SourceActivityService).isBusy('A')).toBe(false);
    });

    it('stops with the app: no pass, no new account looked at', async () => {
        statuses['B'] = 'completed';
        store.overrideSelector(selectPlaylistsLoadingFlag, true);
        setAccounts([account('B')]);
        const app = createEnvironmentInjector(
            [],
            TestBed.inject(EnvironmentInjector)
        );
        startXtreamFirstImport(app, { quiet: () => Promise.resolve() });
        await flush();
        app.destroy();
        setAccounts([account('B'), account('C')]);
        jest.advanceTimersByTime(XTREAM_FIRST_IMPORT_CHECK_MS);
        await flush();

        expect(premierImport).not.toHaveBeenCalled();
    });

    // 3B-COMPTE-NEUF-COURSE (la case dans l'exe, 4 déc. 2026 à 05:50 : aucune vitrine en 15 min) : la mise à jour du jour part
    // au même instant et tient le compte le temps de lire ses statuts ; rendu, il se prépare aussitôt, pas au passage suivant.
    it("an account the day's update holds at that moment is prepared once let go, not at the next pass", async () => {
        let letGo: (status: string) => void = () => undefined;
        db.getXtreamImportStatus.mockImplementationOnce(
            () =>
                new Promise<string>((resolve) => {
                    letGo = resolve;
                })
        );
        const dayUpdate = refresh.updateAccount(account('A'));
        expect(refresh.isUpdating('A')).toBe(true);
        start([account('A')]);
        await flush();
        TestBed.tick();
        await flush();
        expect(premierImport).not.toHaveBeenCalled();

        letGo('idle');
        await expect(dayUpdate).resolves.toEqual({
            status: 'skipped',
            reason: 'not-imported',
        });
        TestBed.tick();
        await flush();
        expect(askedFor('A')).toBe(1);

        jest.advanceTimersByTime(XTREAM_FIRST_IMPORT_CHECK_MS);
        await flush();
        expect(askedFor('A')).toBe(1);
    });

    it('an account the update takes between the look and the import is prepared once let go', async () => {
        let letGo: (status: string) => void = () => undefined;
        let dayUpdate: Promise<unknown> = Promise.resolve();
        premierImport.mockImplementationOnce(async () => {
            db.getXtreamImportStatus.mockImplementationOnce(
                () =>
                    new Promise<string>((resolve) => {
                        letGo = resolve;
                    })
            );
            dayUpdate = refresh.updateAccount(account('A'));
            return {
                status: 'skipped',
                reason: 'busy',
            } as XtreamNewAccountImport;
        });
        start([account('A')]);
        await flush();
        TestBed.tick();
        await flush();
        expect(askedFor('A')).toBe(1);

        letGo('idle');
        await dayUpdate;
        TestBed.tick();
        await flush();
        expect(askedFor('A')).toBe(2);
    });

    it('an account held by another task (a deletion undone) is prepared once released', async () => {
        const activity = TestBed.inject(SourceActivityService);
        const release = activity.begin(['A']);
        start([account('A')]);
        await flush();
        TestBed.tick();
        await flush();
        expect(premierImport).not.toHaveBeenCalled();

        release();
        TestBed.tick();
        await flush();
        expect(askedFor('A')).toBe(1);
    });

    it('an account being deleted (« Annuler » still offered) is never prepared, and is once the deletion is undone', async () => {
        const activity = TestBed.inject(SourceActivityService);
        activity.setLeaving('A', true);
        start([account('A')]);
        await flush();
        TestBed.tick();
        await flush();
        expect(premierImport).not.toHaveBeenCalled();

        activity.setLeaving('A', false);
        TestBed.tick();
        await flush();
        expect(askedFor('A')).toBe(1);
    });

    it('an account being deleted, then gone: nothing, and no error', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {
            /* kept quiet */
        });
        const activity = TestBed.inject(SourceActivityService);
        activity.setLeaving('A', true);
        start([account('A')]);
        await flush();
        TestBed.tick();
        await flush();

        setAccounts([]);
        activity.setLeaving('A', false);
        TestBed.tick();
        await flush();
        expect(premierImport).not.toHaveBeenCalled();
        expect(db.getXtreamImportStatus).not.toHaveBeenCalled();
        expect(warn).not.toHaveBeenCalledWith(
            '[Aurora] Preparing a new account failed:',
            expect.anything()
        );
    });

    it('an account held twice, seen again meanwhile, then let go: it waits its turn, once, never two at once', async () => {
        let enVol = 0;
        let maxEnVol = 0;
        const answers: Array<() => void> = [];
        premierImport.mockImplementation(
            (playlist: PlaylistMeta) =>
                new Promise<XtreamNewAccountImport>((resolve) => {
                    enVol++;
                    maxEnVol = Math.max(maxEnVol, enVol);
                    answers.push(() => {
                        enVol--;
                        statuses[playlist._id] = 'completed';
                        resolve(done());
                    });
                })
        );
        const activity = TestBed.inject(SourceActivityService);
        const releaseFirst = activity.begin(['B']);
        const releaseSecond = activity.begin(['B']);
        // B is looked at while held, then A is being prepared.
        start([account('B'), account('A')]);
        await flush();
        TestBed.tick();
        await flush();
        expect(askedFor('A')).toBe(1);
        // The 30 minutes' pass sees B again while A is prepared.
        jest.advanceTimersByTime(XTREAM_FIRST_IMPORT_CHECK_MS);
        await flush();

        releaseFirst();
        TestBed.tick();
        await flush();
        expect(askedFor('B')).toBe(0);
        releaseSecond();
        TestBed.tick();
        await flush();
        // Let go while A is prepared: it waits for A.
        expect(askedFor('B')).toBe(0);
        expect(maxEnVol).toBe(1);

        while (answers.length) {
            answers.shift()?.();
            await flush();
            TestBed.tick();
            await flush();
        }
        jest.advanceTimersByTime(XTREAM_FIRST_IMPORT_CHECK_MS);
        await flush();
        TestBed.tick();
        await flush();

        expect(askedFor('A')).toBe(1);
        expect(askedFor('B')).toBe(1);
        expect(maxEnVol).toBe(1);
    });

    it('a failed preparation is not taken again at once: it waits for the next pass', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => {
            /* kept quiet */
        });
        premierImport.mockImplementationOnce(async () => {
            throw new TypeError('down');
        });
        start([account('A')]);
        await flush();
        TestBed.tick();
        await flush();
        TestBed.tick();
        await flush();
        expect(askedFor('A')).toBe(1);

        jest.advanceTimersByTime(XTREAM_FIRST_IMPORT_CHECK_MS);
        await flush();
        expect(askedFor('A')).toBe(2);
    });

    // Ouvert (sa route l'importe) ou ajouté par ce PC : jamais repris par ce chemin, même rendu plus tard.
    it('an account open while held is left to its route, even closed and let go', async () => {
        router.url = '/workspace/xtreams/O/vod';
        const activity = TestBed.inject(SourceActivityService);
        const release = activity.begin(['O']);
        start([account('O')]);
        await flush();
        TestBed.tick();
        await flush();

        router.url = '/workspace/dashboard';
        release();
        TestBed.tick();
        await flush();
        expect(premierImport).not.toHaveBeenCalled();
    });

    it('an account held, then deleted, then let go: nothing, and no error', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {
            /* kept quiet */
        });
        const activity = TestBed.inject(SourceActivityService);
        const release = activity.begin(['A']);
        start([account('A')]);
        await flush();
        TestBed.tick();
        await flush();

        setAccounts([]);
        release();
        TestBed.tick();
        await flush();
        expect(premierImport).not.toHaveBeenCalled();
        expect(db.getXtreamImportStatus).not.toHaveBeenCalled();
        expect(warn).not.toHaveBeenCalledWith(
            '[Aurora] Preparing a new account failed:',
            expect.anything()
        );
    });

    it('stops with the app: an account let go after it is left alone', async () => {
        const activity = TestBed.inject(SourceActivityService);
        const release = activity.begin(['A']);
        store.overrideSelector(selectPlaylistsLoadingFlag, true);
        setAccounts([account('A')]);
        const app = createEnvironmentInjector(
            [],
            TestBed.inject(EnvironmentInjector)
        );
        startXtreamFirstImport(app, { quiet: () => Promise.resolve() });
        await flush();
        app.destroy();
        release();
        TestBed.tick();
        await flush();
        expect(premierImport).not.toHaveBeenCalled();
    });

    it('stops with the app: the watch ends with it, a let-go account is not even looked at', async () => {
        const activity = TestBed.inject(SourceActivityService);
        const release = activity.begin(['A']);
        store.overrideSelector(selectPlaylistsLoadingFlag, true);
        setAccounts([account('A')]);
        const app = createEnvironmentInjector(
            [],
            TestBed.inject(EnvironmentInjector)
        );
        startXtreamFirstImport(app, { quiet: () => Promise.resolve() });
        await flush();
        TestBed.tick();
        await flush();
        const looked = jest.spyOn(refresh, 'isUpdating');
        app.destroy();
        release();
        TestBed.tick();
        await flush();

        expect(looked).not.toHaveBeenCalled();
        expect(premierImport).not.toHaveBeenCalled();
    });

    it("reads the open account from the workspace's address", () => {
        expect(openXtreamAccountId('/workspace/xtreams/abc/vod')).toBe('abc');
        expect(openXtreamAccountId('/workspace/xtreams/a%20b')).toBe('a b');
        expect(openXtreamAccountId('/workspace/dashboard')).toBeNull();
    });
});
