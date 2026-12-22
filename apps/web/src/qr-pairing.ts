import type { EnvironmentInjector } from '@angular/core';
import { loadActivityRuntime } from './app/services/activity-sync.providers';
import { loadFavoritesRuntime } from './app/services/favorites-sync.providers';
import { loadHistoryRuntime } from './app/services/history-sync.providers';

/**
 * T3 (Hugo, 30 Nov 2026 — C237 a, C238 a): the QR in the PC's Settings →
 * Server opens this page at `<address>#c=<code>`. Before the app reads its
 * server, the phone joins with that code (kept on the device, C233 a) and the
 * code leaves the address bar; once the app runs, favourites, history and
 * Continue watching are turned on with the PC, as their Settings boxes do.
 */
export const QR_SYNC_PENDING_KEY = 'aurora:qr-sync-pending';

type Connect = (
    apiUrl: string,
    enteredToken: string,
    currentInstanceId: string | undefined,
    reuse: null
) => Promise<void>;

export interface PairingWindow {
    location: { hash: string; href: string; pathname: string; search: string };
    history: {
        state: unknown;
        replaceState(data: unknown, unused: string, url?: string): void;
    };
    localStorage: Pick<Storage, 'setItem'>;
    electron?: unknown;
}

export interface SyncRuntime {
    enabled(): boolean;
    setEnabled(enabled: boolean): Promise<void>;
}

/** The code a QR carries, or null when the address has none. */
export function readQrCode(hash: string): string | null {
    const match = /^#c=([^&#]+)$/.exec(hash);
    if (!match) return null;
    try {
        return decodeURIComponent(match[1]).trim() || null;
    } catch {
        return null;
    }
}

export interface HashWindow {
    location: { hash: string; reload(): void };
    addEventListener(type: 'hashchange', listener: () => void): void;
}

/**
 * The copied address pasted into a tab already open on this page (Hugo, 1 Dec.
 * 2026 at 14:38: « le qr code fonctionne mais ducoup c'est le lien […] qui me
 * donne pas le jeton »): only the `#` changes, the page does not load again,
 * and `pairFromQr` — read once, at start — never sees the code. The page then
 * loads again, and joins with it as the QR does.
 */
export function reloadOnQrCode(win: HashWindow): void {
    win.addEventListener('hashchange', () => {
        if (readQrCode(win.location.hash) !== null) win.location.reload();
    });
}

/** True once the phone joined the PC with the code from the address. */
export async function pairFromQr(
    win: PairingWindow,
    backendUrl = '/api',
    connect?: Connect
): Promise<boolean> {
    const code = readQrCode(win.location.hash);
    if (code === null) return false;
    // The code leaves the address bar and the history at once, joined or not.
    win.history.replaceState(
        win.history.state,
        '',
        win.location.pathname + win.location.search
    );
    if (win.electron) return false;
    try {
        const apiUrl = new URL(backendUrl, win.location.href)
            .toString()
            .replace(/\/$/, '');
        const join =
            connect ??
            (await import('./qr-connect')).connectBrowserSourceServer;
        await join(apiUrl, code, undefined, null);
        win.localStorage.setItem(QR_SYNC_PENDING_KEY, '1');
        return true;
    } catch {
        // The page opens as before: Settings → Server still asks for the code.
        return false;
    }
}

/**
 * Turns on each sync that is off. The mark stays until all three are on, so a
 * phone that lost the PC at its first start tries again at the next.
 */
export async function enableSyncAfterQr(
    storage: Pick<Storage, 'getItem' | 'removeItem'>,
    loaders: (() => Promise<SyncRuntime>)[]
): Promise<boolean> {
    if (storage.getItem(QR_SYNC_PENDING_KEY) !== '1') return false;
    let all = true;
    for (const load of loaders) {
        try {
            const runtime = await load();
            if (!runtime.enabled()) await runtime.setEnabled(true);
            if (!runtime.enabled()) all = false;
        } catch {
            all = false;
        }
    }
    if (all) storage.removeItem(QR_SYNC_PENDING_KEY);
    return all;
}

/** The three syncs of the running app, in the order of their Settings. */
export function syncLoaders(
    injector: EnvironmentInjector
): (() => Promise<SyncRuntime>)[] {
    return [
        () => loadFavoritesRuntime(injector),
        () => loadHistoryRuntime(injector),
        () => loadActivityRuntime(injector),
    ];
}
