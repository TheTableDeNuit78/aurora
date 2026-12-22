import {
    DestroyRef,
    inject,
    provideAppInitializer,
    type EnvironmentProviders,
} from '@angular/core';
import {
    AURORA_HOME_HIDDEN_EVENT,
    AURORA_HOME_HIDDEN_STORAGE_KEY,
    AURORA_MUTED_PREFIX,
    type ElectronBridgeApi,
} from '@iptvnator/shared/interfaces';

/**
 * 3R-FIREBASE-TOUT-PETIT (Hugo, 2 Dec 2026 at 21:43: « Tout ce qui prend peu
 * de place dans Firebase, sauf les téléchargements »): the ⚠ titles
 * (`aurora-muted-titles-…`) and the titles taken off the Home page live in
 * this window's `localStorage`. In the PC's app only, they are handed to the
 * base at the launch, then again each 30 s and when the window hides — only
 * when their text moved, since the PC's server also writes them for the phone
 * (`hosted-mirror-muted.ts`) without a word to this page. A PC that had none
 * of a list at the launch (a new PC) takes the one its backup read back, at
 * the launch and after each read-back; a list of its own is never replaced.
 */
export interface BackupLists {
    muted?: Record<string, string>;
    homeHidden?: string;
}

export type BackupListsBridge = Pick<
    ElectronBridgeApi,
    | 'firebaseBackupKeepLists'
    | 'firebaseBackupReadLists'
    | 'onFirebaseBackupSettingsRestored'
>;

export interface BackupListsHost {
    readonly storage: Storage;
    readonly window: Pick<Window, 'dispatchEvent'>;
    readonly document: Pick<
        Document,
        'addEventListener' | 'removeEventListener' | 'visibilityState'
    >;
}

/** How often the lists are read again. */
export const BACKUP_LISTS_EVERY_MS = 30_000;

/** This window's lists; `{}` when its storage cannot be read. */
export function readWindowLists(storage: Storage): BackupLists {
    const lists: BackupLists = {};
    try {
        const muted: Record<string, string> = {};
        let any = false;
        for (let index = 0; index < storage.length; index++) {
            const key = storage.key(index);
            if (key === null || !key.startsWith(AURORA_MUTED_PREFIX)) continue;
            const text = storage.getItem(key);
            if (text === null) continue;
            muted[key] = text;
            any = true;
        }
        if (any) lists.muted = muted;
        const homeHidden = storage.getItem(AURORA_HOME_HIDDEN_STORAGE_KEY);
        if (homeHidden !== null) lists.homeHidden = homeHidden;
    } catch {
        return {};
    }
    return lists;
}

/** The lists as one text, whatever order the storage lists its keys in. */
function listsText(lists: BackupLists): string {
    const muted = lists.muted;
    return JSON.stringify([
        muted ? Object.keys(muted).sort().map((key) => [key, muted[key]]) : null,
        lists.homeHidden ?? null,
    ]);
}

/** A text the lists' readers can read: a JSON array. */
function isListText(text: unknown): text is string {
    if (typeof text !== 'string') return false;
    try {
        return Array.isArray(JSON.parse(text));
    } catch {
        return false;
    }
}

/** Writes `text` under `key` only where this window has nothing. */
function putIfAbsent(storage: Storage, key: string, text: string): boolean {
    try {
        if (storage.getItem(key) !== null) return false;
        storage.setItem(key, text);
        return true;
    } catch {
        return false; // A storage that refuses: the next read-back tries again.
    }
}

/** Starts the lists' backup on this window; answers its stop. */
export function startBackupLists(
    bridge: BackupListsBridge,
    host: BackupListsHost
): () => void {
    const keep = bridge.firebaseBackupKeepLists;
    const read = bridge.firebaseBackupReadLists;
    if (!keep && !read) return () => undefined;
    const { storage } = host;
    const atLaunch = readWindowLists(storage);
    const wantsMuted = atLaunch.muted === undefined;
    const wantsHome = atLaunch.homeHidden === undefined;
    let stopped = false;
    let sending = false;
    let sent: string | null = null;

    const send = (): void => {
        if (stopped || sending || keep === undefined) return;
        const lists = readWindowLists(storage);
        const text = listsText(lists);
        if (text === sent) return;
        if (lists.muted === undefined && lists.homeHidden === undefined) {
            sent = text; // Nothing to keep, nothing to remove.
            return;
        }
        sending = true;
        let call: Promise<void>;
        try {
            call = Promise.resolve(keep(lists));
        } catch (error) {
            call = Promise.reject(error);
        }
        void call.then(
            () => {
                sent = text;
                sending = false;
            },
            () => {
                // Refused: the next round hands the lists again.
                sending = false;
            }
        );
    };

    const take = (kept: unknown): void => {
        if (stopped || typeof kept !== 'object' || kept === null) return;
        const { muted, homeHidden } = kept as Record<string, unknown>;
        if (
            wantsMuted &&
            typeof muted === 'object' &&
            muted !== null &&
            !Array.isArray(muted)
        ) {
            for (const key of Object.keys(muted)) {
                const text = (muted as Record<string, unknown>)[key];
                if (!key.startsWith(AURORA_MUTED_PREFIX) || !isListText(text)) {
                    continue;
                }
                putIfAbsent(storage, key, text);
            }
        }
        if (
            wantsHome &&
            isListText(homeHidden) &&
            putIfAbsent(storage, AURORA_HOME_HIDDEN_STORAGE_KEY, homeHidden)
        ) {
            host.window.dispatchEvent(new Event(AURORA_HOME_HIDDEN_EVENT));
        }
    };

    const readBack = (): void => {
        if (stopped || read === undefined) return;
        let call: Promise<unknown>;
        try {
            call = Promise.resolve(read());
        } catch (error) {
            call = Promise.reject(error);
        }
        void call.then(take, () => {
            // Not read: the next read-back asks again.
        });
    };

    const timer = setInterval(send, BACKUP_LISTS_EVERY_MS);
    const onVisibility = (): void => {
        if (host.document.visibilityState === 'hidden') send();
    };
    host.document.addEventListener('visibilitychange', onVisibility);
    const wantsAny = wantsMuted || wantsHome;
    const stopReadBack = wantsAny
        ? bridge.onFirebaseBackupSettingsRestored?.(() => readBack())
        : undefined;
    send();
    if (wantsAny) readBack();
    return () => {
        stopped = true;
        clearInterval(timer);
        host.document.removeEventListener('visibilitychange', onVisibility);
        stopReadBack?.();
    };
}

export function provideBackupLists(): EnvironmentProviders {
    return provideAppInitializer(() => {
        if (typeof window === 'undefined' || !window.electron) return;
        const destroyRef = inject(DestroyRef);
        try {
            const stop = startBackupLists(window.electron, {
                storage: window.localStorage,
                window,
                document,
            });
            destroyRef.onDestroy(stop);
        } catch {
            // No storage here: the lists stay on this PC, as before.
        }
    });
}
