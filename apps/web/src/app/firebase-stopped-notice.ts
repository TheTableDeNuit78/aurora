import type { Injector, WritableSignal } from '@angular/core';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import type {
    ElectronBridgeApi,
    FirebaseBackupStatus,
} from '@iptvnator/shared/interfaces';
import {
    BACKUP_STOPPED,
    type BackupStop,
} from '@iptvnator/workspace/shell/util';
import {
    openStayingToast,
    type StayingToast,
    type StayingToastDeps,
} from './xtream-new-titles-notice';

/** After the launch: its read-back has mostly ended, nothing is slowed. */
export const FIREBASE_STOPPED_DELAY_MS = 10_000;
/** Failing for this long, the backup is said stopped. */
export const FIREBASE_SILENT_MS = 3 * 24 * 60 * 60 * 1_000;
/** The page that starts the backup again. */
export const FIREBASE_BACKUP_URL = '/workspace/settings/backup';
/** Kept from one launch to the next: the first failure since a send worked. */
export const FAILING_SINCE_KEY = 'aurora:backup:failing-since';
/** Kept from one launch to the next: the stop whose message was shown. */
export const STOPPED_TOLD_KEY = 'aurora:backup:stopped-told';

/** No network, or a slow one: what waits leaves by itself, never told. */
const NETWORK_ERRORS: readonly string[] = ['offline', 'timeout'];

export interface FirebaseStoppedDeps {
    readonly bridge: Pick<
        ElectronBridgeApi,
        'onFirebaseBackupStatus' | 'firebaseBackupStatus'
    >;
    readonly stopped: WritableSignal<BackupStop | null>;
    readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
    readonly now: () => number;
    /** Shows the stop's message, calls `shown` with it; returns its end. */
    readonly tell: (stop: BackupStop, shown: () => void) => () => void;
}

/**
 * Idea 166 (Hugo, 22 Dec 2026 at 17:40): the backup stopped is said, by a dot
 * on Settings for as long as it lasts and one message. Only what waits for
 * him (a password to type again), or three days of failures: never a network
 * cut, never a sign-out he asked for.
 *
 * The three days run from the first failure, not from the last success: the
 * engine forgets that one at each launch, and dates each read-back as a
 * success even when every send is refused. Only a send that worked
 * (`lastSuccessAt` past `lastReadBackAt`) ends a stop.
 */
export function followFirebaseStopped(deps: FirebaseStoppedDeps): () => void {
    const { bridge, stopped, storage, now, tell } = deps;
    let ended = false;
    let telling: BackupStop | null = null;
    let untell: (() => void) | null = null;

    const calm = () => {
        stopped.set(null);
        untell?.();
        untell = telling = null;
    };
    const over = () => {
        calm();
        storage.removeItem(FAILING_SINCE_KEY);
        storage.removeItem(STOPPED_TOLD_KEY);
    };
    const failingSince = (): number => {
        const at = Number(storage.getItem(FAILING_SINCE_KEY));
        // Nothing kept, or a clock set back since: from now.
        if (at > 0 && at <= now()) return at;
        storage.setItem(FAILING_SINCE_KEY, String(now()));
        return now();
    };
    const stop = (why: BackupStop) => {
        stopped.set(why);
        const told = storage.getItem(STOPPED_TOLD_KEY);
        // Once per stop; the password asked for is still worth its message
        // after « nothing left for three days », never the other way round.
        if (told === 'sign-in' || told === why || telling === why) return;
        untell?.();
        telling = why;
        untell = tell(why, () => storage.setItem(STOPPED_TOLD_KEY, why));
    };
    const read = (status: FirebaseBackupStatus) => {
        const { state, lastError, lastSuccessAt } = status;
        if (state === 'off') {
            // Signed out by him; still configured, the app is closing.
            if (!status.configured) over();
        } else if (state === 'needs-sign-in' || state === 'needs-backup-key') {
            stop('sign-in');
        } else if (lastError !== null) {
            if (NETWORK_ERRORS.includes(lastError)) return;
            if (now() - failingSince() >= FIREBASE_SILENT_MS) stop('silent');
        } else if (
            lastSuccessAt !== null &&
            lastSuccessAt > (status.lastReadBackAt ?? 0)
        ) {
            over();
        } else if (state === 'ready' && stopped() === 'sign-in') {
            // Signed in again, read back: its first send ends the stop.
            calm();
        }
    };

    let heard = false;
    const off = bridge.onFirebaseBackupStatus?.((status) => {
        heard = true;
        if (!ended) read(status);
    });
    // What was said before the listening; never over a newer state.
    void bridge
        .firebaseBackupStatus?.()
        .then((status) => {
            if (!ended && !heard) read(status);
        })
        .catch(() => undefined);
    return () => {
        ended = true;
        off?.();
        untell?.();
    };
}

/** What the message needs of the app. */
export interface TellFirebaseStoppedDeps extends StayingToastDeps {
    readonly router: Pick<Router, 'url' | 'events' | 'navigateByUrl'>;
    readonly whenNothingPlays: () => Promise<void>;
}

/**
 * The stop's message, never over a film: it waits until nothing plays, and
 * comes back when a playback or another toast took its place. « Voir », the
 * cross, or the Backup page opened any other way end it; already on that
 * page, it says nothing more.
 */
export function tellFirebaseStopped(
    deps: TellFirebaseStoppedDeps,
    stop: BackupStop,
    shown: () => void
): () => void {
    let ended = false;
    let toast: StayingToast | null = null;
    const end = () => {
        ended = true;
        arrivals.unsubscribe();
        toast?.close();
    };
    const arrived = () => {
        if (ended || !deps.router.url.startsWith(FIREBASE_BACKUP_URL)) return;
        shown();
        end();
    };
    const arrivals = deps.router.events.subscribe(arrived);
    const say = async () => {
        while (!ended) {
            await deps.whenNothingPlays();
            if (ended) return;
            const text = String(
                deps.translate.instant(
                    stop === 'sign-in'
                        ? 'SETTINGS.FIREBASE_BACKUP.STOPPED_SIGN_IN'
                        : 'SETTINGS.FIREBASE_BACKUP.STOPPED_SILENT'
                )
            );
            toast = await openStayingToast(
                deps,
                () => text,
                FIREBASE_BACKUP_URL
            );
            // Its code did not load: said at the next launch.
            if (!toast) return end();
            // The backup runs again, or its page opened, meanwhile.
            if (ended) return toast.close();
            shown();
            if (await toast.gone) end();
            toast = null;
        }
    };
    arrived();
    if (!ended) void say().catch(end);
    return end;
}

/**
 * Follows the backup from {@link FIREBASE_STOPPED_DELAY_MS} after the launch;
 * the returned stop ends it all. Nothing without the desktop app, nor with a
 * bridge older than the backup.
 */
export function startFirebaseStopped(
    bridge: ElectronBridgeApi | undefined,
    injector: Injector
): () => void {
    if (
        typeof bridge?.onFirebaseBackupStatus !== 'function' ||
        typeof bridge.firebaseBackupStatus !== 'function'
    )
        return () => undefined;
    let end: (() => void) | null = null;
    // Loaded with the first message only: it brings the catalogs' update.
    const playback = () => import('./xtream-daily-update-runtime');
    const timer = setTimeout(() => {
        const deps: TellFirebaseStoppedDeps = {
            snackBar: injector.get(LazySnackBar),
            translate: injector.get(TranslateService),
            router: injector.get(Router),
            whenNothingPlays: async () =>
                (await playback()).whenNothingPlays(injector),
            whenPlaying: async () =>
                (await playback()).whenSomethingPlays(injector),
        };
        end = followFirebaseStopped({
            bridge,
            stopped: injector.get(BACKUP_STOPPED),
            storage: window.localStorage,
            now: () => Date.now(),
            tell: (stop, shown) => tellFirebaseStopped(deps, stop, shown),
        });
    }, FIREBASE_STOPPED_DELAY_MS);
    return () => {
        clearTimeout(timer);
        end?.();
    };
}
