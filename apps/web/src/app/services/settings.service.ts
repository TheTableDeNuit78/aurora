import { inject, Injectable } from '@angular/core';
import { StorageMap } from '@ngx-pwa/local-storage';
import { Observable } from 'rxjs';
import { STORE_KEY } from '@iptvnator/shared/interfaces';

/**
 * Title bar and local storage helpers. Aurora asks no release server whether a
 * newer version exists: it has no automatic updates (Hugo #434) and shows no
 * app version (Hugo, 17 Nov 2026 at 03:51).
 */
@Injectable({
    providedIn: 'root',
})
export class SettingsService {
    private storage = inject(StorageMap);

    /**
     * Windows' own title bar is dark (Hugo's choice C50 A), as Aurora, the
     * app's only theme (C99 A), which `early-theme.ts` puts on `<body>`
     * before Angular. The main process keeps it for the next start and
     * ignores it on macOS and Linux.
     */
    syncNativeTitleBar(): void {
        const electron =
            typeof window === 'undefined' ? undefined : window.electron;
        if (typeof electron?.setNativeThemeMode !== 'function') {
            return;
        }
        void electron.setNativeThemeMode('dark').catch(() => {
            // An older main process: the bar keeps its colour.
        });
    }

    /**
     * Returns the value of the given key from the local storage
     * @param key key to get
     * @returns returns the value of the given key
     */
    getValueFromLocalStorage<T = unknown>(key: STORE_KEY): Observable<T> {
        return this.storage.get(key) as Observable<T>;
    }
}
