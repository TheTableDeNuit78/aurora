const mockNativeTheme = { themeSource: 'system' as string };

jest.mock('electron', () => ({ nativeTheme: mockNativeTheme }));

import { MACOS_TRAFFIC_LIGHTS_POSITION } from '@iptvnator/shared/interfaces';
import {
    applyNativeThemeMode,
    hideNativeMenuBar,
    normalizeNativeThemeMode,
    platformTitleBarOptions,
    usesNativeTitleBar,
} from './native-title-bar';

// Hugo's choice C50 A (17 Nov 2026 at 17:40): Windows' own title bar, dark,
// as the old Aurora's window; macOS and Linux keep IPTVnator's.
describe('native title bar', () => {
    beforeEach(() => {
        mockNativeTheme.themeSource = 'system';
    });

    it('lets Windows draw its own title bar and buttons', () => {
        expect(usesNativeTitleBar('win32')).toBe(true);
        expect(platformTitleBarOptions('win32')).toEqual({});
    });

    it('keeps IPTVnator’s hidden bar on Linux and the traffic lights on macOS', () => {
        expect(usesNativeTitleBar('linux')).toBe(false);
        expect(platformTitleBarOptions('linux')).toEqual({
            titleBarStyle: 'hidden',
        });
        expect(usesNativeTitleBar('darwin')).toBe(false);
        expect(platformTitleBarOptions('darwin')).toEqual({
            titleBarStyle: 'hidden',
            titleBarOverlay: true,
            trafficLightPosition: { ...MACOS_TRAFFIC_LIGHTS_POSITION },
        });
    });

    it('reads a missing or unknown theme as Aurora’s dark one', () => {
        expect(normalizeNativeThemeMode('light')).toBe('light');
        expect(normalizeNativeThemeMode('system')).toBe('system');
        expect(normalizeNativeThemeMode('dark')).toBe('dark');
        for (const value of [undefined, null, '', 'LIGHT_THEME', 3]) {
            expect(normalizeNativeThemeMode(value)).toBe('dark');
        }
    });

    // Hugo, 17 Nov 2026 at 20:23: no « Fichier Édition Affichage Fenêtre »
    // bar under the title bar, as the old Aurora (`hideMenuBar: true`).
    it('hides the menu bar on Windows only, without Alt bringing it back', () => {
        const window = {
            setAutoHideMenuBar: jest.fn(),
            setMenuBarVisibility: jest.fn(),
        };
        expect(hideNativeMenuBar(window, 'win32')).toBe(true);
        expect(window.setAutoHideMenuBar).toHaveBeenCalledWith(false);
        expect(window.setMenuBarVisibility).toHaveBeenCalledWith(false);

        window.setAutoHideMenuBar.mockClear();
        window.setMenuBarVisibility.mockClear();
        expect(hideNativeMenuBar(window, 'linux')).toBe(false);
        expect(hideNativeMenuBar(window, 'darwin')).toBe(false);
        expect(window.setAutoHideMenuBar).not.toHaveBeenCalled();
        expect(window.setMenuBarVisibility).not.toHaveBeenCalled();
    });

    it('colours the bar like the app on Windows only', () => {
        expect(applyNativeThemeMode('light', 'win32')).toBe(true);
        expect(mockNativeTheme.themeSource).toBe('light');
        expect(applyNativeThemeMode(undefined, 'win32')).toBe(true);
        expect(mockNativeTheme.themeSource).toBe('dark');

        mockNativeTheme.themeSource = 'system';
        expect(applyNativeThemeMode('dark', 'linux')).toBe(false);
        expect(applyNativeThemeMode('dark', 'darwin')).toBe(false);
        expect(mockNativeTheme.themeSource).toBe('system');
    });
});
