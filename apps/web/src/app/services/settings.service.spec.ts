import {
    HttpClientTestingModule,
    HttpTestingController,
} from '@angular/common/http/testing';
import { inject, TestBed } from '@angular/core/testing';
import { StorageMap } from '@ngx-pwa/local-storage';
import { of } from 'rxjs';
import { STORE_KEY, Theme } from '@iptvnator/shared/interfaces';
import { SettingsService } from './settings.service';

describe('Service: Settings', () => {
    let systemThemeListeners: Array<(event: MediaQueryListEvent) => void>;

    beforeEach(() => {
        systemThemeListeners = [];
        Object.defineProperty(window, 'matchMedia', {
            writable: true,
            value: jest.fn().mockImplementation(() => ({
                matches: true,
                addEventListener: jest.fn(
                    (
                        _event: 'change',
                        listener: (event: MediaQueryListEvent) => void
                    ) => {
                        systemThemeListeners.push(listener);
                    }
                ),
                removeEventListener: jest.fn(
                    (
                        _event: 'change',
                        listener: (event: MediaQueryListEvent) => void
                    ) => {
                        systemThemeListeners = systemThemeListeners.filter(
                            (registeredListener) =>
                                registeredListener !== listener
                        );
                    }
                ),
                addListener: jest.fn(),
                removeListener: jest.fn(),
            })),
        });

        TestBed.configureTestingModule({
            providers: [SettingsService],
            imports: [HttpClientTestingModule],
        });
    });

    it('should create a service instance', inject(
        [SettingsService],
        (service: SettingsService) => {
            expect(service).toBeTruthy();
        }
    ));

    // Hugo's choice C50 A (17 Nov 2026 at 17:40): Windows' own title bar,
    // dark like the old Aurora's, follows the theme — Aurora's dark, whatever
    // was asked, since Aurora is the only theme (C99 A, 20 Nov 2026).
    it('tells the main process Aurora’s dark mode for the title bar', () => {
        const testWindow = window as unknown as {
            electron?: Record<string, unknown>;
        };
        const original = testWindow.electron;
        const setNativeThemeMode = jest.fn(() => Promise.resolve());
        testWindow.electron = { setNativeThemeMode };
        try {
            const service = TestBed.inject(SettingsService);
            service.changeTheme(Theme.AuroraTheme);
            service.changeTheme(Theme.LightTheme);
            service.changeTheme(Theme.CreamTheme);
            service.changeTheme(Theme.SystemTheme);
            service.changeTheme('UNKNOWN_THEME' as Theme);
            expect(setNativeThemeMode.mock.calls).toEqual([
                ['dark'],
                ['dark'],
                ['dark'],
                ['dark'],
                ['dark'],
            ]);

            // The web app and an older main process: nothing to tell.
            testWindow.electron = undefined;
            expect(() => service.changeTheme(Theme.DarkTheme)).not.toThrow();
        } finally {
            testWindow.electron = original;
        }
    });

    // IPTVnator asked api.github.com for its latest release to say « new
    // version available »; Aurora has no updates (Hugo #434) and shows no
    // app version (17 Nov 2026 at 03:51).
    it('asks no release server for a newer version', () => {
        const service = TestBed.inject(SettingsService);
        const api = service as unknown as Record<string, unknown>;

        expect(api['getAppVersion']).toBeUndefined();
        expect(api['isVersionOutdated']).toBeUndefined();
        service.changeTheme(Theme.DarkTheme);
        service.setValueToLocalStorage(STORE_KEY.Version, '0.25.0');
        TestBed.inject(HttpTestingController).verify();
    });

    it('should set key/value pair', inject(
        [SettingsService, StorageMap],
        (service: SettingsService, storage: StorageMap) => {
            const version = '2.1.0';
            jest.spyOn(storage, 'set').mockReturnValue(of(undefined));
            service.setValueToLocalStorage(STORE_KEY.Version, version);
            expect(storage.set).toHaveBeenCalledWith(
                STORE_KEY.Version,
                version
            );
        }
    ));

    it('should get value from the local storage', inject(
        [SettingsService],
        (service: SettingsService) => {
            const version = '2.1.0';
            service.setValueToLocalStorage(STORE_KEY.Version, version);
            service
                .getValueFromLocalStorage(STORE_KEY.Version)
                .subscribe((value) => {
                    expect(value).toBe(version);
                });
        }
    ));

    describe('Test theme switch', () => {
        let spyOnAdd: jest.SpyInstance<void, [...tokens: string[]]>;
        let spyOnRemove: jest.SpyInstance<void, [...tokens: string[]]>;
        beforeEach(() => {
            document.body.classList.remove('dark-theme', 'light-theme');
            delete document.body.dataset['appTheme'];
            spyOnAdd = jest.spyOn(document.body.classList, 'add');
            spyOnRemove = jest.spyOn(document.body.classList, 'remove');
        });

        afterEach(() => {
            jest.clearAllMocks();
            document.body.classList.remove('dark-theme', 'light-theme');
            delete document.body.dataset['appTheme'];
        });

        // C99 A (Hugo, 20 Nov 2026 at 20:49: « c99 A »): Aurora alone —
        // every saved or asked theme puts Aurora, with its dark class.
        it.each(Object.values(Theme))(
            'applies Aurora when %s is asked',
            (theme) => {
                const service = TestBed.inject(SettingsService);
                service.changeTheme(theme);
                expect(document.body.dataset['appTheme']).toBe('aurora');
                expect(document.body.classList.contains('dark-theme')).toBe(
                    true
                );
                expect(document.body.classList.contains('light-theme')).toBe(
                    false
                );
            }
        );

        it('writes no preset for the next start any more (early-theme.ts reads none)', () => {
            const setItem = jest.spyOn(Storage.prototype, 'setItem');
            const service = TestBed.inject(SettingsService);
            service.changeTheme(Theme.LightTheme);
            service.changeTheme(Theme.AuroraTheme);
            expect(setItem).not.toHaveBeenCalled();
            expect(localStorage.getItem('aurora:theme-preset')).toBeNull();
            setItem.mockRestore();
        });

        it('normalizes an unknown theme to the default Aurora preset', () => {
            const service = TestBed.inject(SettingsService);
            service.changeTheme('UNKNOWN_THEME' as Theme);
            expect(document.body.dataset['appTheme']).toBe('aurora');
            expect(document.body.classList.contains('dark-theme')).toBe(true);
            expect(systemThemeListeners).toHaveLength(0);
        });

        it('no longer follows Windows when System was saved', () => {
            const service = TestBed.inject(SettingsService);
            service.changeTheme(Theme.SystemTheme);
            expect(document.body.dataset['appTheme']).toBe('aurora');
            expect(systemThemeListeners).toHaveLength(0);
        });

        it('should switch to the dark theme', inject(
            [SettingsService],
            (service: SettingsService) => {
                service.changeTheme(Theme.DarkTheme);
                expect(spyOnAdd).toHaveBeenCalledWith('dark-theme');
                expect(spyOnRemove).toHaveBeenCalledWith('light-theme');
                expect(document.body.classList.contains('dark-theme')).toBe(
                    true
                );
                expect(document.body.classList.contains('light-theme')).toBe(
                    false
                );
            }
        ));

        it('keeps Aurora when the light theme is asked', inject(
            [SettingsService],
            (service: SettingsService) => {
                service.changeTheme(Theme.DarkTheme);
                service.changeTheme(Theme.LightTheme);
                expect(spyOnAdd).not.toHaveBeenCalledWith('light-theme');
                expect(document.body.classList.contains('light-theme')).toBe(
                    false
                );
                expect(document.body.classList.contains('dark-theme')).toBe(
                    true
                );
                expect(document.body.dataset['appTheme']).toBe('aurora');
            }
        ));
    });
});
