import { inject, Injectable } from '@angular/core';
import { StorageMap } from '@ngx-pwa/local-storage';
import { Observable } from 'rxjs';
import {
    normalizeTheme,
    resolveThemePreset,
    STORE_KEY,
    Theme,
} from '@iptvnator/shared/interfaces';

type LegacyMediaQueryList = MediaQueryList & {
    addListener?: (listener: (event: MediaQueryListEvent) => void) => void;
    removeListener?: (listener: (event: MediaQueryListEvent) => void) => void;
};

/**
 * Theme and local storage helpers. Aurora asks no release server whether a
 * newer version exists: it has no automatic updates (Hugo #434) and shows no
 * app version (Hugo, 17 Nov 2026 at 03:51).
 */
@Injectable({
    providedIn: 'root',
})
export class SettingsService {
    private storage = inject(StorageMap);
    private readonly systemThemeMediaQuery =
        typeof window !== 'undefined' && 'matchMedia' in window
            ? window.matchMedia('(prefers-color-scheme: dark)')
            : null;
    private readonly systemThemeChangeHandler = (
        event: MediaQueryListEvent
    ): void => {
        this.applyResolvedTheme(
            event.matches ? Theme.DarkTheme : Theme.LightTheme
        );
    };
    private isSystemThemeSyncActive = false;

    /**
     * Changes the visual theme of the application. Every value opens in
     * Aurora, the app's only theme (C99 A, Hugo, 20 Nov 2026 at 20:49:
     * `normalizeTheme`); the System branch below is IPTVnator's, kept, and
     * no longer reached.
     * @param selectedTheme theme to set
     */
    changeTheme(selectedTheme: Theme): void {
        this.stopSystemThemeSync();

        const theme = normalizeTheme(selectedTheme);
        this.syncNativeTitleBar(theme);
        if (theme === Theme.SystemTheme) {
            this.startSystemThemeSync();
            this.applyResolvedTheme(
                this.systemThemeMediaQuery?.matches
                    ? Theme.DarkTheme
                    : Theme.LightTheme
            );
            return;
        }

        this.applyResolvedTheme(theme);
    }

    /**
     * Windows' own title bar follows the chosen theme, light or dark, or the
     * system's for the System theme (Hugo's choice C50 A). The main process
     * keeps it for the next start and ignores it on macOS and Linux.
     */
    private syncNativeTitleBar(theme: Theme): void {
        const electron =
            typeof window === 'undefined' ? undefined : window.electron;
        if (typeof electron?.setNativeThemeMode !== 'function') {
            return;
        }
        const mode =
            theme === Theme.SystemTheme
                ? 'system'
                : resolveThemePreset(theme).mode;
        void electron.setNativeThemeMode(mode).catch(() => {
            // An older main process: the bar keeps its colour.
        });
    }

    private applyResolvedTheme(selectedTheme: Theme): void {
        const preset = resolveThemePreset(selectedTheme);
        document.body.dataset['appTheme'] = preset.id;
        // The preset is no longer written for the next start: Aurora is the
        // only theme (C99 A), and `early-theme.ts` puts it without reading
        // anything — one storage write less each time a theme is applied.
        // Shared component styles, including the resize handles, use an
        // explicit .light-theme selector for their light-mode overrides.
        if (preset.mode === 'dark') {
            document.body.classList.add('dark-theme');
            document.body.classList.remove('light-theme');
            return;
        }

        document.body.classList.remove('dark-theme');
        document.body.classList.add('light-theme');
    }

    private startSystemThemeSync(): void {
        if (!this.systemThemeMediaQuery || this.isSystemThemeSyncActive) {
            return;
        }

        const mediaQuery = this.systemThemeMediaQuery as LegacyMediaQueryList;

        if (mediaQuery.addEventListener) {
            mediaQuery.addEventListener(
                'change',
                this.systemThemeChangeHandler
            );
        } else {
            mediaQuery.addListener?.(this.systemThemeChangeHandler);
        }

        this.isSystemThemeSyncActive = true;
    }

    private stopSystemThemeSync(): void {
        if (!this.systemThemeMediaQuery || !this.isSystemThemeSyncActive) {
            return;
        }

        const mediaQuery = this.systemThemeMediaQuery as LegacyMediaQueryList;

        if (mediaQuery.removeEventListener) {
            mediaQuery.removeEventListener(
                'change',
                this.systemThemeChangeHandler
            );
        } else {
            mediaQuery.removeListener?.(this.systemThemeChangeHandler);
        }

        this.isSystemThemeSyncActive = false;
    }

    /**
     * Returns the value of the given key from the local storage
     * @param key key to get
     * @returns returns the value of the given key
     */
    getValueFromLocalStorage<T = unknown>(key: STORE_KEY): Observable<T> {
        return this.storage.get(key) as Observable<T>;
    }

    /**
     * Sets the given key/value pair in the local storage
     * @param key key to set
     * @param value value to set
     * @param withCallback if true, the callback will be called after the value is set
     */
    setValueToLocalStorage(
        key: STORE_KEY,
        value: unknown,
        withCallback = false
    ): Observable<unknown> | void {
        if (withCallback) {
            return this.storage.set(key, value);
        }

        this.storage.set(key, value).subscribe();
    }
}
