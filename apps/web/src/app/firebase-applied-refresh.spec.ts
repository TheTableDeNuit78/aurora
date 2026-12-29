import { EnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Store } from '@ngrx/store';
import { PlaylistActions } from '@iptvnator/m3u-state';
import {
    listenToHeardFrenchChanges,
    observeContentLanguageChanges,
    XTREAM_OPEN_CATALOGS,
    type XtreamOpenCatalog,
} from '@iptvnator/services';
import type {
    ElectronBridgeApi,
    FirebaseBackupState,
    FirebaseBackupStatus,
} from '@iptvnator/shared/interfaces';
import {
    APPLIED_GATHER_MAX_MS,
    APPLIED_GATHER_MS,
    listenFirebaseApplied,
} from './firebase-applied-refresh';
import { provideFirebaseRestoreReload } from './firebase-restore-reload';

type Bridge =
    | Partial<
          Pick<
              ElectronBridgeApi,
              | 'onFirebaseBackupApplied'
              | 'onFirebaseBackupStatus'
              | 'firebaseBackupStatus'
          >
      >
    | undefined;
type Announced = (kinds: string[]) => void;
type StatusListener = (status: FirebaseBackupStatus) => void;
const host = window as unknown as { electron?: Bridge };

/** What `onFirebaseBackupStatus` hands the window (never a secret). */
function status(
    state: FirebaseBackupState,
    lastSuccessAt: number | null = null
): FirebaseBackupStatus {
    return {
        configured: true,
        state,
        lastSuccessAt,
        lastError: null,
        apiKey: null,
        databaseUrl: null,
        email: null,
    };
}

function openCatalog(): jest.Mocked<XtreamOpenCatalog> {
    return {
        playlistId: jest.fn<string | null, []>(() => 'playlist-1'),
        updatePlaylist: jest.fn<void, [{ updateDate: number }]>(),
        reloadCategories: jest.fn<Promise<void>, []>(() => Promise.resolve()),
        reloadCachedContent: jest.fn<Promise<void>, []>(() =>
            Promise.resolve()
        ),
    };
}

/** Lets the timers due and the promise chains run (fake timers). */
const settle = () => jest.advanceTimersByTimeAsync(0);
const wait = (ms: number) => jest.advanceTimersByTimeAsync(ms);

/** The code of a file of this folder, without its comments. */
function codeOf(file: string): string {
    return readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
}

describe('the page reads again what another PC changed (3R-FIREBASE-PAGE-PREVENUE)', () => {
    const hadElectron = Object.prototype.hasOwnProperty.call(host, 'electron');
    const original = host.electron;
    const favoritesChanged = jest.fn();
    const historyChanged = jest.fn();
    const activityChanged = jest.fn();
    const dispatch = jest.fn();
    const stopApplied = jest.fn();
    let announced: Announced | null = null;
    let statusHeard: StatusListener | null = null;
    const onFirebaseBackupApplied = jest.fn<() => void, [Announced]>(
        (callback) => {
            announced = callback;
            return stopApplied;
        }
    );
    const onFirebaseBackupStatus = jest.fn<() => void, [StatusListener]>(
        (callback) => {
            statusHeard = callback;
            return jest.fn();
        }
    );
    const firebaseBackupStatus = () => Promise.resolve(status('ready'));

    /** The desktop bridge of today: the channel and the backup's state. */
    const desktop = (): Bridge => ({
        onFirebaseBackupApplied,
        onFirebaseBackupStatus,
        firebaseBackupStatus,
    });

    /** The app built with this bridge and these catalogs open. */
    function build(
        bridge: Bridge,
        catalogs: XtreamOpenCatalog[] = [],
        withStore = true
    ): void {
        host.electron = bridge;
        TestBed.configureTestingModule({
            providers: [
                provideFirebaseRestoreReload(),
                { provide: XTREAM_OPEN_CATALOGS, useValue: new Set(catalogs) },
                ...(withStore
                    ? [{ provide: Store, useValue: { dispatch } }]
                    : []),
            ],
        });
        TestBed.inject(EnvironmentInjector);
    }

    /** The app started: its code loaded on demand (a few turns). */
    async function startWith(
        bridge: Bridge,
        catalogs: XtreamOpenCatalog[] = [],
        withStore = true
    ): Promise<void> {
        build(bridge, catalogs, withStore);
        for (let turn = 0; turn < 10; turn++) await settle();
        beside = jest.getTimerCount();
    }

    /** The reloads waiting, without the watch for a stopped backup (idea 166). */
    let beside = 0;
    const waiting = () => jest.getTimerCount() - beside;

    /** The main process tells the page what it just wrote. */
    function announce(kinds: unknown): void {
        if (!announced) throw new Error('the page never listened');
        announced(kinds as string[]);
    }

    /** The main process publishes these states of the backup, in order. */
    async function publish(...states: FirebaseBackupStatus[]): Promise<void> {
        if (!statusHeard) throw new Error('the app never listened');
        for (const next of states) statusHeard(next);
        await settle();
    }

    const effects = () => ({
        favorites: favoritesChanged.mock.calls.length,
        history: historyChanged.mock.calls.length,
        activity: activityChanged.mock.calls.length,
        dispatch: dispatch.mock.calls.length,
    });
    const NONE = { favorites: 0, history: 0, activity: 0, dispatch: 0 };

    beforeEach(() => {
        jest.useFakeTimers();
        announced = null;
        statusHeard = null;
        for (const spy of [
            favoritesChanged,
            historyChanged,
            activityChanged,
            stopApplied,
            onFirebaseBackupApplied,
            onFirebaseBackupStatus,
        ])
            spy.mockClear();
        dispatch.mockReset();
        window.addEventListener(
            'iptvnator-favorites-changed',
            favoritesChanged
        );
        window.addEventListener('iptvnator-history-changed', historyChanged);
        window.addEventListener('iptvnator-activity-changed', activityChanged);
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        window.removeEventListener(
            'iptvnator-favorites-changed',
            favoritesChanged
        );
        window.removeEventListener('iptvnator-history-changed', historyChanged);
        window.removeEventListener(
            'iptvnator-activity-changed',
            activityChanged
        );
        jest.useRealTimers();
        if (hadElectron) host.electron = original;
        else delete host.electron;
    });

    it('gathers the announcements of 250 ms: one reload per kind, after them', async () => {
        await startWith(desktop());
        expect(onFirebaseBackupApplied).toHaveBeenCalledTimes(1);

        announce(['favorite']);
        await wait(100);
        announce(['favorite', 'recent']);
        expect(effects()).toEqual(NONE);
        await wait(APPLIED_GATHER_MS);

        expect(favoritesChanged).toHaveBeenCalledTimes(1);
        expect(historyChanged).toHaveBeenCalledTimes(1);
        expect(activityChanged).not.toHaveBeenCalled();
        expect(dispatch).not.toHaveBeenCalled();
        await wait(5 * APPLIED_GATHER_MAX_MS);
        expect(effects()).toEqual({ ...NONE, favorites: 1, history: 1 });
        expect(waiting()).toBe(0);
    });

    it('reads the accounts again through the store', async () => {
        await startWith(desktop());
        announce(['account']);
        await wait(APPLIED_GATHER_MS);
        expect(dispatch).toHaveBeenCalledWith(PlaylistActions.loadPlaylists());
        expect(effects()).toEqual({ ...NONE, dispatch: 1 });
    });

    it('reads the positions again (the resume bars)', async () => {
        await startWith(desktop());
        announce(['position']);
        await wait(APPLIED_GATHER_MS);
        expect(activityChanged).toHaveBeenCalledTimes(1);
        expect(effects()).toEqual({ ...NONE, activity: 1 });
    });

    it('does nothing for the kinds that have their own channel, or none', async () => {
        await startWith(desktop());
        announce(['setting', 'heard']);
        announce(['heard-link', 'pin', 'epg-link', 'category', 'mystery']);
        await wait(APPLIED_GATHER_MAX_MS);
        expect(favoritesChanged).not.toHaveBeenCalled();
        expect(historyChanged).not.toHaveBeenCalled();
        expect(activityChanged).not.toHaveBeenCalled();
        expect(dispatch).not.toHaveBeenCalled();
        expect(waiting()).toBe(0);
    });

    it('reads each kind once for the 8 branches read back at the start, not 8 times', async () => {
        await startWith(desktop());
        const branches = [
            ['account'],
            ['favorite'],
            ['recent'],
            ['position'],
            ['setting'],
            ['favorite', 'position'],
            ['recent'],
            ['heard'],
        ];
        for (const kinds of branches) {
            announce(kinds);
            await wait(120);
        }
        await wait(APPLIED_GATHER_MAX_MS);
        expect(effects()).toEqual({
            favorites: 1,
            history: 1,
            activity: 1,
            dispatch: 1,
        });
    });

    it('shows them within a second however long they keep coming', async () => {
        await startWith(desktop());
        for (let at = 0; at < APPLIED_GATHER_MAX_MS; at += 200) {
            announce(['favorite']);
            await wait(200);
        }
        expect(favoritesChanged).toHaveBeenCalledTimes(1);
    });

    it('a reload that throws keeps none of the others from running', async () => {
        await startWith(desktop());
        dispatch.mockImplementation(() => {
            throw new Error('a reducer failed');
        });
        announce(['account', 'favorite']);
        await wait(APPLIED_GATHER_MS);
        expect(dispatch).toHaveBeenCalledTimes(1);
        expect(favoritesChanged).toHaveBeenCalledTimes(1);
    });

    it('leaves an odd announcement aside', async () => {
        await startWith(desktop());
        for (const odd of ['favorite', null, undefined, 42, {}, [42, null, {}]])
            announce(odd);
        await wait(APPLIED_GATHER_MAX_MS);
        expect(effects()).toEqual(NONE);
        expect(waiting()).toBe(0);

        announce([42, 'favorite']);
        await wait(APPLIED_GATHER_MS);
        expect(effects()).toEqual({ ...NONE, favorites: 1 });
    });

    // The main process, for a category written, also sends
    // HEARD_FRENCH_CHANGED_EVENT (`backup-base.ts` `tellHeard`), upon which
    // each open catalog already reads its categories, then its content
    // (`xtream.store.ts`): the page adds no second reload.
    it('a category hidden elsewhere: each open catalog reads its categories then its content once, not twice', async () => {
        let heardFrench: (() => void) | null = null;
        listenToHeardFrenchChanges({
            onHeardFrenchChanged: (callback) => {
                heardFrench = callback;
                return () => undefined;
            },
        });
        const catalogs = [openCatalog(), openCatalog()];
        // Each open catalog listens as the Xtream store does.
        const stops = catalogs.map((catalog) =>
            observeContentLanguageChanges(() => {
                void catalog
                    .reloadCategories()
                    .then(() => catalog.reloadCachedContent())
                    .catch(() => undefined);
            })
        );
        try {
            await startWith(desktop(), catalogs);
            const told = heardFrench as (() => void) | null;
            if (!told) throw new Error('the page never heard the titles');

            told();
            announce(['category']);
            await wait(APPLIED_GATHER_MAX_MS);

            for (const catalog of catalogs) {
                expect(catalog.reloadCategories).toHaveBeenCalledTimes(1);
                expect(catalog.reloadCachedContent).toHaveBeenCalledTimes(1);
            }
        } finally {
            stops.forEach((stop) => stop());
        }
    });

    it('a category announced alone reads no catalog again (its own channel does)', async () => {
        const catalog = openCatalog();
        await startWith(desktop(), [catalog]);
        announce(['category']);
        await wait(APPLIED_GATHER_MAX_MS);
        expect(catalog.reloadCategories).not.toHaveBeenCalled();
        expect(catalog.reloadCachedContent).not.toHaveBeenCalled();
    });

    it('a category written during a read-back: nothing before its end, then its one reload', async () => {
        const catalog = openCatalog();
        await startWith(desktop(), [catalog]);
        await publish(status('restoring'));

        announce(['category']);
        await wait(APPLIED_GATHER_MAX_MS);
        expect(catalog.reloadCategories).not.toHaveBeenCalled();

        await publish({ ...status('ready', 1_000), lastReadBackAt: 1_000 });
        await wait(APPLIED_GATHER_MAX_MS);
        expect(catalog.reloadCategories).toHaveBeenCalledTimes(1);
        expect(catalog.reloadCachedContent).toHaveBeenCalledTimes(1);
    });

    it('nothing without the desktop bridge, nor with an older one, and nothing throws', async () => {
        await startWith(undefined, [], false);
        TestBed.resetTestingModule();

        await startWith(
            { onFirebaseBackupStatus, firebaseBackupStatus },
            [],
            false
        );
        expect(onFirebaseBackupStatus).toHaveBeenCalledTimes(1);
        await wait(APPLIED_GATHER_MAX_MS);
        expect(effects()).toEqual(NONE);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('a bridge that throws as the page listens: the page goes on', async () => {
        const failing = jest.fn<() => void, [Announced]>(() => {
            throw new Error('an older preload');
        });
        await expect(
            startWith({
                onFirebaseBackupApplied: failing,
                onFirebaseBackupStatus,
                firebaseBackupStatus,
            })
        ).resolves.toBeUndefined();
        expect(failing).toHaveBeenCalledTimes(1);
        // The read-back's end is still listened to.
        expect(onFirebaseBackupStatus).toHaveBeenCalledTimes(1);
        expect(() => TestBed.resetTestingModule()).not.toThrow();
    });

    it('without the store, an account announced throws nothing', async () => {
        await startWith(desktop(), [], false);
        announce(['account', 'favorite']);
        await wait(APPLIED_GATHER_MS);
        expect(dispatch).not.toHaveBeenCalled();
        expect(favoritesChanged).toHaveBeenCalledTimes(1);
    });

    it('the page gone: listener off, the pending reload dropped, nothing after', async () => {
        await startWith(desktop());
        const heard = announced;
        announce(['favorite', 'account']);
        expect(waiting()).toBe(1);

        TestBed.resetTestingModule();
        expect(stopApplied).toHaveBeenCalledTimes(1);
        expect(jest.getTimerCount()).toBe(0);

        heard?.(['recent', 'position']);
        await wait(APPLIED_GATHER_MAX_MS);
        expect(effects()).toEqual(NONE);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('the app gone before its code loaded: it never listens', async () => {
        build(desktop());
        TestBed.resetTestingModule();
        for (let turn = 0; turn < 10; turn++) await settle();
        expect(onFirebaseBackupApplied).not.toHaveBeenCalled();
    });

    it('without a bridge, the stop given changes nothing', () => {
        const stop = listenFirebaseApplied(undefined, dispatch);
        expect(() => stop()).not.toThrow();
        expect(listenFirebaseApplied({}, dispatch)).toEqual(
            expect.any(Function)
        );
    });

    it('its code stays out of the first load: loaded on demand only (R-octets-initiaux)', () => {
        const code = codeOf('./firebase-restore-reload.ts');
        expect(code).toMatch(/import\('\.\/firebase-applied-refresh'\)/);
        expect(code).not.toMatch(/from '\.\/firebase-applied-refresh'/);
    });
});
