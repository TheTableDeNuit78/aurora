import { EnvironmentInjector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
    XTREAM_OPEN_CATALOGS,
    type XtreamOpenCatalog,
} from '@iptvnator/services';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import type {
    ElectronBridgeApi,
    FirebaseBackupState,
    FirebaseBackupStatus,
} from '@iptvnator/shared/interfaces';
import {
    BACKUP_STOPPED,
    type BackupStop,
} from '@iptvnator/workspace/shell/util';
import { Subject } from 'rxjs';
import { provideFirebaseRestoreReload } from './firebase-restore-reload';
import {
    FAILING_SINCE_KEY,
    FIREBASE_BACKUP_URL,
    followFirebaseStopped,
    STOPPED_TOLD_KEY,
    tellFirebaseStopped,
    type TellFirebaseStoppedDeps,
} from './firebase-stopped-notice';
import { newTitlesBar } from './xtream-new-titles-bar.stub';

type Listener = (status: FirebaseBackupStatus) => void;
type Bridge =
    | Partial<
          Pick<
              ElectronBridgeApi,
              | 'onFirebaseBackupStatus'
              | 'firebaseBackupStatus'
              | 'onFirebaseBackupApplied'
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

    /** Idea 166 (Hugo, 22 Dec 2026 at 17:40): the backup stopped is said. */
    describe('the backup stopped', () => {
        const DAY = 24 * 60 * 60 * 1_000;
        let now: number;
        const untell = jest.fn();
        const tell = jest.fn((_stop: BackupStop, shown: () => void) => {
            shown();
            return untell;
        });
        const told = () => tell.mock.calls.map(([stop]) => stop);

        /** A send that worked, a read-back before it. */
        const sent = (): FirebaseBackupStatus => ({
            ...status('ready', null, now),
            lastReadBackAt: now - 1,
        });
        /** The server refuses each send. */
        const refused = () => status('ready', 'permission-denied', now);

        beforeEach(() => {
            now = 100 * DAY;
            localStorage.clear();
            tell.mockClear();
            untell.mockClear();
        });
        afterEach(() => localStorage.clear());

        /** A launch of the app: what it kept is still there. */
        function launch(
            asked: Promise<FirebaseBackupStatus> = new Promise(() => undefined)
        ) {
            const stopped = signal<BackupStop | null>(null);
            let heard: Listener | null = null;
            const end = followFirebaseStopped({
                bridge: {
                    onFirebaseBackupStatus: (callback) => {
                        heard = callback;
                        return stop;
                    },
                    firebaseBackupStatus: () => asked,
                },
                stopped,
                storage: localStorage,
                now: () => now,
                tell,
            });
            return {
                stopped,
                end,
                say: (next: FirebaseBackupStatus) => heard?.(next),
            };
        }

        it.each(['needs-sign-in', 'needs-backup-key'] as const)(
            'puts the dot and says it once when the backup waits for him (%s), the dot alone at the next launch',
            (state) => {
                const { say, stopped } = launch();
                say(status(state));
                say(status(state));
                expect(stopped()).toBe('sign-in');
                expect(told()).toEqual(['sign-in']);

                const next = launch();
                next.say(status(state));
                expect(next.stopped()).toBe('sign-in');
                expect(told()).toEqual(['sign-in']);
            }
        );

        it('takes the dot away once he signed in again, and says the next stop after a send', () => {
            const { say, stopped } = launch();
            say(status('needs-sign-in'));
            say(worked(now));
            expect(stopped()).toBeNull();
            expect(untell).toHaveBeenCalledTimes(1);

            // Nothing sent since: the same stop, already said.
            say(status('needs-sign-in'));
            expect(stopped()).toBe('sign-in');
            expect(told()).toEqual(['sign-in']);

            say(sent());
            expect(stopped()).toBeNull();
            say(status('needs-sign-in'));
            expect(told()).toEqual(['sign-in', 'sign-in']);
        });

        it('says it after three days of refused sends, a read-back that works at each launch', () => {
            for (let day = 0; day <= 3; day += 1) {
                const { say, stopped } = launch();
                say(worked(now));
                say(refused());
                expect(stopped()).toBe(day < 3 ? null : 'silent');
                now += DAY;
            }
            expect(told()).toEqual(['silent']);
        });

        it.each(['offline', 'timeout'])(
            'says nothing of a network cut, however long (%s)',
            (error) => {
                const { say, stopped } = launch();
                for (let day = 0; day <= 10; day += 1) {
                    say(status('ready', error, now));
                    now += DAY;
                }
                expect(stopped()).toBeNull();
                expect(tell).not.toHaveBeenCalled();
                expect(localStorage.getItem(FAILING_SINCE_KEY)).toBeNull();
            }
        );

        it('forgets the failures once a send works, and counts from the next one', () => {
            const { say, stopped } = launch();
            say(refused());
            now += 3 * DAY;
            say(refused());
            expect(stopped()).toBe('silent');

            say(sent());
            expect(stopped()).toBeNull();
            expect(untell).toHaveBeenCalledTimes(1);
            expect(localStorage.getItem(STOPPED_TOLD_KEY)).toBeNull();
            say(refused());
            now += 2 * DAY;
            say(refused());
            expect(stopped()).toBeNull();
        });

        it('counts from now when the clock was set back', () => {
            localStorage.setItem(FAILING_SINCE_KEY, String(now + DAY));
            const { say, stopped } = launch();
            say(refused());
            now += 3 * DAY;
            say(refused());
            expect(stopped()).toBe('silent');
        });

        it('takes a sign-out he asked for as no stop, and the app closing as nothing', () => {
            const { say, stopped } = launch();
            say(status('needs-sign-in'));
            say(status('off'));
            expect(stopped()).toBe('sign-in');

            say({ ...status('off'), configured: false });
            expect(stopped()).toBeNull();
            expect(localStorage.getItem(STOPPED_TOLD_KEY)).toBeNull();
        });

        it('still asks for his password after « nothing left for three days », never the other way round', () => {
            const { say } = launch();
            say(refused());
            now += 3 * DAY;
            say(refused());
            say(status('needs-sign-in'));
            expect(told()).toEqual(['silent', 'sign-in']);
            say(refused());
            expect(told()).toEqual(['silent', 'sign-in']);
        });

        it('reads what was said before it listened, never over a newer state, nothing once ended', async () => {
            const before = launch(Promise.resolve(status('needs-sign-in')));
            await settle();
            expect(before.stopped()).toBe('sign-in');

            const later = launch(Promise.resolve(status('needs-sign-in')));
            later.say(sent());
            await settle();
            expect(later.stopped()).toBeNull();

            const ended = launch();
            ended.end();
            ended.say(status('needs-sign-in'));
            expect(ended.stopped()).toBeNull();
            expect(stop).toHaveBeenCalledTimes(1);
        });

        it('starts ten seconds after the launch, in the app itself, and ends with it', async () => {
            jest.useFakeTimers();
            try {
                // Already said: the dot alone, no toast to load here.
                localStorage.setItem(STOPPED_TOLD_KEY, 'sign-in');
                TestBed.configureTestingModule({
                    providers: [LazySnackBar, TranslateService, Router].map(
                        (provide) => ({ provide, useValue: {} })
                    ),
                });
                const ask = jest.fn(() =>
                    Promise.resolve(status('needs-sign-in'))
                );
                startWith(
                    {
                        onFirebaseBackupStatus: listen,
                        firebaseBackupStatus: ask,
                        // Its code comes with this channel's.
                        onFirebaseBackupApplied: () => () => undefined,
                    },
                    []
                );
                const stopped = TestBed.inject(BACKUP_STOPPED);
                for (let i = 0; i < 50 && jest.getTimerCount() === 0; i += 1)
                    await import('./firebase-applied-refresh');

                await jest.advanceTimersByTimeAsync(9_999);
                expect(ask).not.toHaveBeenCalled();
                await jest.advanceTimersByTimeAsync(1);
                expect(ask).toHaveBeenCalledTimes(1);
                expect(stopped()).toBe('sign-in');

                TestBed.resetTestingModule();
                // The read-backs' listening, and this one.
                expect(stop).toHaveBeenCalledTimes(2);
            } finally {
                jest.useRealTimers();
            }
        });
    });

    describe('the message of a stopped backup', () => {
        const events = new Subject<unknown>();
        const shown = jest.fn();
        let bar: ReturnType<typeof newTitlesBar>;
        let router: { url: string; navigateByUrl: jest.Mock };
        /** The film over, then a film started: held until the test says so. */
        let quiet: ReturnType<typeof held>;
        let film: ReturnType<typeof held>;

        beforeAll(() => import('./xtream-new-titles-toast.component'));

        beforeEach(() => {
            shown.mockClear();
            bar = newTitlesBar();
            router = {
                url: '/workspace/home',
                navigateByUrl: jest.fn(() => Promise.resolve(true)),
            };
            quiet = held();
            film = held();
        });

        const say = (stopped: BackupStop = 'sign-in') =>
            tellFirebaseStopped(
                {
                    snackBar: { resolve: () => Promise.resolve(bar.bar) },
                    translate: { instant: (key: string) => key },
                    router: Object.assign(router, { events }),
                    whenNothingPlays: () => quiet.promise,
                    whenPlaying: () => film.promise,
                } as unknown as TellFirebaseStoppedDeps,
                stopped,
                shown
            );

        /** Nothing plays: the message opens. */
        async function opened(): Promise<void> {
            quiet.release();
            await settle();
            await settle();
        }

        it('waits for the film to end, then stays; « Voir » opens the Backup page', async () => {
            say();
            await settle();
            expect(bar.toasts).toHaveLength(0);
            expect(shown).not.toHaveBeenCalled();

            await opened();
            expect(bar.texts()).toEqual([
                'SETTINGS.FIREBASE_BACKUP.STOPPED_SIGN_IN',
            ]);
            expect(bar.last().duration).toBe(0);
            expect(shown).toHaveBeenCalledTimes(1);

            bar.last().toast.action.next();
            bar.last().toast.dismissed.next();
            await settle();
            expect(router.navigateByUrl).toHaveBeenCalledWith(
                FIREBASE_BACKUP_URL
            );
            expect(bar.toasts).toHaveLength(1);
        });

        it('comes back after a film that took its place; the cross ends it', async () => {
            say('silent');
            await opened();
            const first = film;
            film = held();
            quiet = held();
            first.release();
            await settle();
            expect(bar.last().gone).toBe(true);
            expect(bar.toasts).toHaveLength(1);

            await opened();
            expect(bar.texts()).toEqual(
                Array(2).fill('SETTINGS.FIREBASE_BACKUP.STOPPED_SILENT')
            );
            bar.last().data.close();
            await settle();
            await settle();
            expect(bar.toasts).toHaveLength(2);
        });

        it('says nothing on the Backup page, and goes once he opens it another way', async () => {
            router.url = FIREBASE_BACKUP_URL;
            say();
            await opened();
            expect(bar.toasts).toHaveLength(0);
            expect(shown).toHaveBeenCalledTimes(1);

            router.url = '/workspace/home';
            say();
            await opened();
            expect(bar.last().gone).toBe(false);
            router.url = FIREBASE_BACKUP_URL;
            events.next({});
            await settle();
            expect(bar.toasts).toHaveLength(1);
            expect(bar.last().gone).toBe(true);
        });

        it('goes when the backup runs again, even before it opened', async () => {
            const end = say();
            await opened();
            end();
            expect(bar.last().gone).toBe(true);

            quiet = held();
            say()();
            await opened();
            expect(bar.toasts).toHaveLength(1);
        });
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
