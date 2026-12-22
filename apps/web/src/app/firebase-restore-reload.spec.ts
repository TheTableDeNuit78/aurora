import { EnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
    XTREAM_OPEN_CATALOGS,
    type XtreamOpenCatalog,
} from '@iptvnator/services';
import type {
    ElectronBridgeApi,
    FirebaseBackupState,
    FirebaseBackupStatus,
} from '@iptvnator/shared/interfaces';
import { provideFirebaseRestoreReload } from './firebase-restore-reload';

type Listener = (status: FirebaseBackupStatus) => void;
type Bridge =
    | Partial<
          Pick<
              ElectronBridgeApi,
              'onFirebaseBackupStatus' | 'firebaseBackupStatus'
          >
      >
    | undefined;
/** The main process's answer when the app asks its state. */
type Answer = () => Promise<FirebaseBackupStatus>;
const host = window as unknown as { electron?: Bridge };
/** Lets the reloads' promise chains run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** What `onFirebaseBackupStatus` hands the window (never a secret). */
function status(
    state: FirebaseBackupState,
    lastError: string | null = null,
    lastSuccessAt: number | null = null
): FirebaseBackupStatus {
    return {
        configured: true,
        state,
        lastSuccessAt,
        lastError,
        apiKey: null,
        databaseUrl: null,
        email: null,
    };
}

/** The end of a read-back that worked: it sets the last success. */
const worked = (at = 1_000) => status('ready', null, at);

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

/** A promise the test settles itself. */
function held(): { promise: Promise<void>; release: () => void } {
    let release: () => void = () => undefined;
    const promise = new Promise<void>((resolve) => {
        release = () => resolve();
    });
    return { promise, release };
}

/**
 * Follows a promise and each promise chained on it: `unheld()` counts those
 * that rejected with nothing chained after them, what Node reports as an
 * unhandled rejection (jest's sandbox keeps the test's
 * `process.on('unhandledRejection')` from ever hearing it).
 */
function followed<T>(start: Promise<T>): {
    promise: Promise<T>;
    unheld: () => number;
} {
    const ends = new Set<Promise<unknown>>();
    const rejected = new Set<Promise<unknown>>();
    const follow = <U>(promise: Promise<U>): Promise<U> => {
        const then = promise.then.bind(promise);
        ends.add(promise);
        then(undefined, () => {
            rejected.add(promise);
        });
        promise.then = ((ok?: unknown, ko?: unknown) => {
            ends.delete(promise);
            return follow(then(ok as never, ko as never));
        }) as unknown as Promise<U>['then'];
        return promise;
    };
    return {
        promise: follow(start),
        unheld: () => [...ends].filter((end) => rejected.has(end)).length,
    };
}

describe('provideFirebaseRestoreReload (3R-FIREBASE-CATEGORIES-RELUES)', () => {
    const hadElectron = Object.prototype.hasOwnProperty.call(host, 'electron');
    const original = host.electron;
    const stop = jest.fn();
    let listener: Listener | null = null;
    const listen = jest.fn<() => void, [Listener]>((callback) => {
        listener = callback;
        return stop;
    });

    /** The app started with this bridge and these catalogs open. */
    function startWith(bridge: Bridge, catalogs: XtreamOpenCatalog[]): void {
        host.electron = bridge;
        TestBed.configureTestingModule({
            providers: [
                provideFirebaseRestoreReload(),
                { provide: XTREAM_OPEN_CATALOGS, useValue: new Set(catalogs) },
            ],
        });
        TestBed.inject(EnvironmentInjector);
    }

    /** The desktop app, its bridge listening; the main process at rest. */
    const start = (
        catalogs: XtreamOpenCatalog[],
        answer: Answer = () => Promise.resolve(status('ready'))
    ) =>
        startWith(
            { onFirebaseBackupStatus: listen, firebaseBackupStatus: answer },
            catalogs
        );

    /** The main process publishes these states, in order; it fails when the app never listened. */
    async function publish(...states: FirebaseBackupStatus[]): Promise<void> {
        const heard = listener;
        if (!heard) throw new Error('the app never listened');
        for (const next of states) heard(next);
        await settle();
    }

    afterEach(() => {
        TestBed.resetTestingModule();
        if (hadElectron) host.electron = original;
        else delete host.electron;
        listener = null;
        listen.mockClear();
        stop.mockClear();
    });

    it('reloads each open catalog, its categories then its content, once a read-back is over', async () => {
        const catalog = openCatalog();
        const other = openCatalog();
        start([catalog, other]);

        await publish(status('restoring'), worked());

        for (const each of [catalog, other]) {
            expect(each.reloadCategories).toHaveBeenCalledTimes(1);
            expect(each.reloadCachedContent).toHaveBeenCalledTimes(1);
            expect(
                each.reloadCategories.mock.invocationCallOrder[0]
            ).toBeLessThan(
                each.reloadCachedContent.mock.invocationCallOrder[0]
            );
        }
    });

    it('reads the content again only once its categories are read', async () => {
        const catalog = openCatalog();
        const { reloadCachedContent } = catalog;
        const categories = held();
        catalog.reloadCategories.mockReturnValue(categories.promise);
        start([catalog]);

        await publish(status('restoring'), worked());
        expect(reloadCachedContent).not.toHaveBeenCalled();

        categories.release();
        await settle();
        expect(reloadCachedContent).toHaveBeenCalledTimes(1);
    });

    it('reloads again after a second read-back', async () => {
        const catalog = openCatalog();
        start([catalog]);

        await publish(status('restoring'), worked(1_000));
        await publish(status('restoring', null, 1_000), worked(2_000));

        expect(catalog.reloadCategories).toHaveBeenCalledTimes(2);
        expect(catalog.reloadCachedContent).toHaveBeenCalledTimes(2);
    });

    it('reloads two read-backs ending close together in turns, never one catalog twice at once', async () => {
        const catalog = openCatalog();
        const first = held();
        catalog.reloadCategories
            .mockReturnValueOnce(first.promise)
            .mockReturnValue(Promise.resolve());
        start([catalog]);

        await publish(status('restoring'), worked(1_000));
        await publish(status('restoring', null, 1_000), worked(2_000));
        // The first reload still reads: the second waits for its turn.
        expect(catalog.reloadCategories).toHaveBeenCalledTimes(1);
        expect(catalog.reloadCachedContent).not.toHaveBeenCalled();

        first.release();
        await settle();

        expect(catalog.reloadCategories).toHaveBeenCalledTimes(2);
        expect(catalog.reloadCachedContent).toHaveBeenCalledTimes(2);
        expect(
            catalog.reloadCachedContent.mock.invocationCallOrder[0]
        ).toBeLessThan(catalog.reloadCategories.mock.invocationCallOrder[1]);
    });

    it('reloads a catalog opened after the launch', async () => {
        start([]);
        const catalog = openCatalog();
        TestBed.inject(XTREAM_OPEN_CATALOGS).add(catalog);

        await publish(status('restoring'), worked());

        expect(catalog.reloadCategories).toHaveBeenCalledTimes(1);
        expect(catalog.reloadCachedContent).toHaveBeenCalledTimes(1);
    });

    it('reloads nothing after a send, even one that worked', async () => {
        const catalog = openCatalog();
        start([catalog]);

        await publish(status('sending'), worked());

        expect(catalog.reloadCategories).not.toHaveBeenCalled();
        expect(catalog.reloadCachedContent).not.toHaveBeenCalled();
    });

    it('reloads nothing after a read-back that failed', async () => {
        const catalog = openCatalog();
        start([catalog]);

        // No network: it tries again later; then the key is refused.
        await publish(status('restoring'), status('restoring', 'offline'));
        await publish(status('needs-backup-key', 'wrong-backup-key'));
        // An error always means « not read », even with a new last success.
        await publish(
            status('restoring', null, 1_000),
            status('needs-sign-in', 'auth-expired', 2_000)
        );

        expect(catalog.reloadCategories).not.toHaveBeenCalled();
        expect(catalog.reloadCachedContent).not.toHaveBeenCalled();
    });

    it('reloads nothing when a sign-out or the app closing ends the read-back (no new success)', async () => {
        const catalog = openCatalog();
        start([catalog]);

        // Signed out during the read-back: no error, the last success cleared.
        await publish(
            status('restoring', null, 1_000),
            status('needs-sign-in', null, null)
        );
        // Closed during it: no error, the last success kept.
        await publish(
            status('restoring', null, 1_000),
            status('off', null, 1_000)
        );

        expect(catalog.reloadCategories).not.toHaveBeenCalled();
        expect(catalog.reloadCachedContent).not.toHaveBeenCalled();
    });

    it('reloads nothing while the read-back goes on (« restoring » again, no error)', async () => {
        const catalog = openCatalog();
        const { reloadCategories, reloadCachedContent } = catalog;
        start([catalog]);

        await publish(status('restoring'), status('restoring'));

        expect(reloadCategories).not.toHaveBeenCalled();
        expect(reloadCachedContent).not.toHaveBeenCalled();
    });

    it('still reloads the other catalogs when one fails, and the next read-back reloads again (its failure held)', async () => {
        const failing = openCatalog();
        failing.reloadCategories.mockRejectedValue(new Error('base busy'));
        const other = openCatalog();
        start([failing, other]);

        await publish(status('restoring'), worked(1_000));

        expect(failing.reloadCategories).toHaveBeenCalledTimes(1);
        expect(failing.reloadCachedContent).not.toHaveBeenCalled();
        expect(other.reloadCategories).toHaveBeenCalledTimes(1);
        expect(other.reloadCachedContent).toHaveBeenCalledTimes(1);

        // The failure never stops the turns that follow.
        await publish(status('restoring', null, 1_000), worked(2_000));

        expect(failing.reloadCategories).toHaveBeenCalledTimes(2);
        expect(other.reloadCategories).toHaveBeenCalledTimes(2);
        expect(other.reloadCachedContent).toHaveBeenCalledTimes(2);
    });

    it('still reloads the other catalogs when one throws at once, and the next read-back reloads again', async () => {
        const throwing = openCatalog();
        throwing.reloadCategories.mockImplementation(() => {
            throw new Error('store gone');
        });
        const other = openCatalog();
        start([throwing, other]);

        await publish(status('restoring'), worked(1_000));

        expect(other.reloadCategories).toHaveBeenCalledTimes(1);
        expect(other.reloadCachedContent).toHaveBeenCalledTimes(1);

        await publish(status('restoring', null, 1_000), worked(2_000));

        expect(throwing.reloadCategories).toHaveBeenCalledTimes(2);
        expect(other.reloadCategories).toHaveBeenCalledTimes(2);
        expect(other.reloadCachedContent).toHaveBeenCalledTimes(2);
    });

    it('does nothing, without an error, when no catalog is open', async () => {
        start([]);

        await expect(
            publish(status('restoring'), worked())
        ).resolves.toBeUndefined();
        expect(listen).toHaveBeenCalledTimes(1);
    });

    it('reloads once a read-back begun before the listening is over (a window reloaded during one)', async () => {
        const catalog = openCatalog();
        const { reloadCategories } = catalog;
        start([catalog], () => Promise.resolve(status('restoring')));
        await settle();

        await publish(worked());

        expect(reloadCategories).toHaveBeenCalledTimes(1);
    });

    it('reloads nothing when the state asked at the listening is not a read-back', async () => {
        const catalog = openCatalog();
        const { reloadCategories } = catalog;
        start([catalog], () => Promise.resolve(status('ready', null, 500)));
        await settle();

        await publish(worked());

        expect(reloadCategories).not.toHaveBeenCalled();
    });

    it('lets a state pushed before the answer win, so the next end still reloads', async () => {
        const catalog = openCatalog();
        const { reloadCategories } = catalog;
        let answer: (current: FirebaseBackupStatus) => void = () => undefined;
        start(
            [catalog],
            () =>
                new Promise((resolve) => {
                    answer = resolve;
                })
        );

        await publish(status('restoring'));
        answer(status('ready'));
        await settle();
        await publish(worked());

        expect(reloadCategories).toHaveBeenCalledTimes(1);
    });

    it('lets a state pushed before the answer win the other way too: a late « restoring » answer reloads nothing', async () => {
        const catalog = openCatalog();
        const { reloadCategories } = catalog;
        let answer: (current: FirebaseBackupStatus) => void = () => undefined;
        start(
            [catalog],
            () =>
                new Promise((resolve) => {
                    answer = resolve;
                })
        );

        await publish(status('ready', null, 1_000));
        answer(status('restoring', null, 1_000));
        await settle();
        await publish(worked(2_000));

        expect(reloadCategories).not.toHaveBeenCalled();
    });

    it('still listens when the state request fails, its failure held', async () => {
        const catalog = openCatalog();
        const asked = followed<FirebaseBackupStatus>(
            Promise.reject(new Error('no answer'))
        );
        start([catalog], () => asked.promise);
        await settle();

        await publish(status('restoring'), worked());

        expect(catalog.reloadCategories).toHaveBeenCalledTimes(1);
        expect(asked.unheld()).toBe(0);
    });

    it('still listens when the main answers nothing (another version), without an unhandled rejection', async () => {
        const catalog = openCatalog();
        // A main of another version: no status at all.
        const asked = followed(
            Promise.resolve(undefined as unknown as FirebaseBackupStatus)
        );
        start([catalog], () => asked.promise);
        await settle();

        await publish(status('restoring'), worked());

        expect(catalog.reloadCategories).toHaveBeenCalledTimes(1);
        expect(asked.unheld()).toBe(0);
    });

    it('starts and still listens when the bridge throws at once when asked its state', async () => {
        const catalog = openCatalog();
        const broken: Answer = () => {
            throw new Error('preload broke');
        };

        expect(() => start([catalog], broken)).not.toThrow();
        await publish(status('restoring'), worked());

        expect(catalog.reloadCategories).toHaveBeenCalledTimes(1);
    });

    it('still listens when the bridge cannot ask the state (an older preload)', async () => {
        const catalog = openCatalog();
        startWith({ onFirebaseBackupStatus: listen }, [catalog]);

        await publish(status('restoring'), worked());

        expect(catalog.reloadCategories).toHaveBeenCalledTimes(1);
    });

    it('fails a publish when the app never listened, so each « nothing » test proves the listening', async () => {
        startWith(undefined, [openCatalog()]);

        await expect(publish(status('ready'))).rejects.toThrow();
    });

    it('does nothing, without an error, without the bridge (the browser, an older preload)', () => {
        const ask = jest.fn<Promise<FirebaseBackupStatus>, []>(() =>
            Promise.resolve(status('ready'))
        );

        expect(() => startWith(undefined, [openCatalog()])).not.toThrow();
        TestBed.resetTestingModule();
        // A bridge that can answer but not listen: it is never even asked.
        expect(() =>
            startWith({ firebaseBackupStatus: ask }, [openCatalog()])
        ).not.toThrow();
        expect(ask).not.toHaveBeenCalled();
    });

    it('listens from the start of the app and stops when the app closes', () => {
        start([openCatalog()]);
        expect(listen).toHaveBeenCalledTimes(1);
        expect(stop).not.toHaveBeenCalled();

        TestBed.resetTestingModule();

        expect(stop).toHaveBeenCalledTimes(1);
    });

    it("is one of the app's providers, so it listens from the launch", () => {
        const config = readFileSync(
            fileURLToPath(new URL('./app.config.ts', import.meta.url)),
            'utf8'
        )
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/\/\/.*$/gm, '');
        expect(config).toMatch(/^\s*provideFirebaseRestoreReload\(\),\s*$/m);
    });
});
