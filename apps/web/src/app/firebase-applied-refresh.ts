import type { Action } from '@ngrx/store';
import { PlaylistActions } from '@iptvnator/m3u-state';
import { announceActivityChange } from '@iptvnator/services/activity-changes';
import type { ElectronBridgeApi } from '@iptvnator/shared/interfaces';

// Idea 166: in this chunk too, loaded with the same bridge.
export { startFirebaseStopped } from './firebase-stopped-notice';

/** Announcements this close together are read again once per kind. */
export const APPLIED_GATHER_MS = 250;
/** However long they keep coming, the page shows them within this. */
export const APPLIED_GATHER_MAX_MS = 1_000;

/**
 * The kinds the page reads again, in this order (the accounts first). The
 * others have their own channel or show nothing: the settings
 * (`FIREBASE_BACKUP_SETTINGS_RESTORED`); the titles heard and the categories
 * (`HEARD_FRENCH_CHANGED_EVENT`, upon which each open catalog already reads
 * its categories then its content again — `xtream.store.ts`, never twice).
 */
const REFRESHED: readonly string[] = [
    'account',
    'favorite',
    'recent',
    'position',
];

type AppliedBridge = Pick<ElectronBridgeApi, 'onFirebaseBackupApplied'>;

/** Each kind's one reload, by the signal its screens already listen to. */
function refresh(kind: string, dispatch: (action: Action) => void): void {
    if (kind === 'account') dispatch(PlaylistActions.loadPlaylists());
    else if (kind === 'favorite')
        window.dispatchEvent(new Event('iptvnator-favorites-changed'));
    else if (kind === 'recent')
        window.dispatchEvent(new Event('iptvnator-history-changed'));
    else if (kind === 'position') announceActivityChange();
}

/**
 * 3R-FIREBASE-PAGE-PREVENUE (Hugo, 7 Dec 2026 at 22:54, C376 C: the
 * listening live): the main process writes in the base what the other PC
 * changed, then tells the kinds it wrote (`FIREBASE_BACKUP_APPLIED`); the
 * page reads again, at once, what it shows of them — the favourites, the
 * history (« Reprendre »), the positions, the accounts — with no message and
 * no reload of the window. Announcements close together are gathered: one
 * reload per kind, which reads the last state. An odd announcement is left
 * aside; a bridge without the channel (the browser, an older preload) or one
 * that throws changes nothing. The returned stop ends it all: listener off,
 * the pending reloads dropped. Loaded on demand by
 * `provideFirebaseRestoreReload` (none of it in the first load).
 */
export function listenFirebaseApplied(
    bridge: AppliedBridge | undefined,
    dispatch: (action: Action) => void
): () => void {
    if (!bridge || typeof bridge.onFirebaseBackupApplied !== 'function')
        return () => undefined;
    const gathered = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let firstAt = 0;
    let stopped = false;
    const flush = () => {
        timer = null;
        const kinds = REFRESHED.filter((kind) => gathered.has(kind));
        gathered.clear();
        for (const kind of kinds) {
            try {
                refresh(kind, dispatch);
            } catch {
                // That one shows at its next read; the others go on.
            }
        }
    };
    const heard = (kinds: unknown) => {
        if (stopped || !Array.isArray(kinds)) return;
        const wanted = kinds.filter(
            (kind): kind is string =>
                typeof kind === 'string' && REFRESHED.indexOf(kind) >= 0
        );
        if (wanted.length === 0) return;
        wanted.forEach((kind) => gathered.add(kind));
        const now = Date.now();
        if (timer === null) firstAt = now;
        else clearTimeout(timer);
        const left = firstAt + APPLIED_GATHER_MAX_MS - now;
        timer = setTimeout(
            flush,
            Math.max(0, Math.min(APPLIED_GATHER_MS, left))
        );
    };
    let unsubscribe: (() => void) | null = null;
    try {
        const stop = bridge.onFirebaseBackupApplied(heard);
        if (typeof stop === 'function') unsubscribe = stop;
    } catch {
        // A bridge that throws at once: the page goes on without it.
    }
    return () => {
        stopped = true;
        if (timer !== null) clearTimeout(timer);
        timer = null;
        gathered.clear();
        try {
            unsubscribe?.();
        } catch {
            // The page is gone either way.
        }
    };
}
