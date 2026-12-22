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

/** The end of a read-back that worked: the engine dates it. */
const worked = (at = 1_000): FirebaseBackupStatus => ({
    ...status('ready', null, at),
    lastReadBackAt: at,
});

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
    const start = (catalogs: XtreamOpenCatalog[]) =>
        startWith({ onFirebaseBackupStatus: listen }, catalogs);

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

        await publish(status('sending'), status('ready', null, 1_000));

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

    // 5-LANCEMENT-COMPTEURS-REMONTES-F2: the engine dates each read-back, the
    // page asks nothing at the launch.
    it('reloads once a read-back begun before the listening is over (a window reloaded during one), its state never asked', async () => {
        const catalog = openCatalog();
        const ask = jest.fn<Promise<FirebaseBackupStatus>, []>(() =>
            Promise.resolve(status('restoring'))
        );
        startWith(
            { onFirebaseBackupStatus: listen, firebaseBackupStatus: ask },
            [catalog]
        );

        await publish(worked(Date.now()));

        expect(catalog.reloadCategories).toHaveBeenCalledTimes(1);
        expect(ask).not.toHaveBeenCalled();
    });

    it('reloads nothing for a read-back over before the page (a window reloaded later): its sends say its old date', async () => {
        const catalog = openCatalog();
        start([catalog]);
        const before = Date.now() - 60_000;

        await publish(
            { ...worked(before), state: 'sending' },
            { ...worked(before), lastSuccessAt: Date.now() }
        );

        expect(catalog.reloadCategories).not.toHaveBeenCalled();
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
