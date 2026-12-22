import type { MenuItemConstructorOptions } from 'electron';
import { app, BrowserWindow, ipcMain, Menu } from 'electron';
import { APP_MENU_ACTION } from '@iptvnator/shared/interfaces';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
    applicationMenuTemplate,
    ENGLISH_MENU_LABELS,
    installApplicationMenu,
    readMenuLabels,
} from './application-menu';

jest.mock('electron', () => ({
    app: {
        isPackaged: false,
        getLocale: jest.fn(() => 'en'),
        // appTranslationDirectory() looks for a web build next to the app
        // path first: none here, so the sources (a stale dist/apps/web would
        // hold yesterday's translations).
        getAppPath: jest.fn(() =>
            require('node:path').resolve('missing-build/electron-backend')
        ),
        emit: jest.fn(),
    },
    BrowserWindow: { fromWebContents: jest.fn() },
    ipcMain: { handle: jest.fn() },
    Menu: {
        buildFromTemplate: jest.fn((template) => template),
        setApplicationMenu: jest.fn(),
        getApplicationMenu: jest.fn(),
    },
}));

describe('application menu', () => {
    const labels = ENGLISH_MENU_LABELS;
    it.each(['darwin', 'win32', 'linux'] as const)(
        'offers settings and standard roles on %s',
        (platform) => {
            const dispatch = jest.fn();
            const template = applicationMenuTemplate(
                platform,
                dispatch,
                labels
            );
            const children = template.flatMap((item) =>
                Array.isArray(item.submenu)
                    ? (item.submenu as MenuItemConstructorOptions[])
                    : []
            );
            const settings = children.find(
                (item) => item.id === 'app-settings'
            )!;
            expect(settings.accelerator).toBe('CommandOrControl+,');
            (settings.click as () => void)();
            expect(dispatch.mock.calls).toEqual([['settings']]);
            // Aurora has no automatic updates (Hugo #434): no « Check for
            // updates… » entry, and no Help menu that held only it.
            expect(
                children.some((item) => item.id === 'app-check-for-updates')
            ).toBe(false);
            expect(template.some((item) => item.role === 'help')).toBe(false);
            expect(template.map((item) => item.role)).toEqual(
                expect.arrayContaining([
                    'fileMenu',
                    'editMenu',
                    'viewMenu',
                    'windowMenu',
                ])
            );
            expect(template[0].label === 'Aurora').toBe(platform === 'darwin');
        }
    );

    it.each(['darwin', 'win32', 'linux'] as const)(
        'keeps native reload accelerators off the Recent shortcut on %s',
        (platform) => {
            const view = applicationMenuTemplate(
                platform,
                jest.fn(),
                labels
            ).find((item) => item.role === 'viewMenu');
            const items = view?.submenu as MenuItemConstructorOptions[];
            expect(Array.isArray(items)).toBe(true);
            expect(
                items.some(
                    (item) =>
                        item.role === 'reload' || item.role === 'forceReload'
                )
            ).toBe(false);
            expect(items.some((item) => item.role === 'toggleDevTools')).toBe(
                true
            );
        }
    );

    it.each(['win32', 'linux'] as const)(
        'leaves F11 registration to the guarded renderer on %s',
        (platform) => {
            const view = applicationMenuTemplate(
                platform,
                jest.fn(),
                labels
            ).find((item) => item.role === 'viewMenu');
            const fullscreen = (
                view?.submenu as MenuItemConstructorOptions[]
            ).find((item) => item.role === 'togglefullscreen');
            expect(fullscreen?.registerAccelerator).toBe(false);
        }
    );

    it('loads translated labels and safely falls back when assets are missing', () => {
        const directory = resolve('apps/web/src/assets/i18n');
        // « Réglages » since the settings redesign (c6bf7d2e3, 20 nov. 2026):
        // the menu reads SETTINGS.TITLE from fr.json.
        expect(readMenuLabels(directory, 'fr-FR').settings).toBe('Réglages…');
        expect(readMenuLabels(directory, 'fr_CA')).toMatchObject({
            settings: 'Réglages…',
            file: 'Fichier',
            edit: 'Édition',
            undo: 'Annuler',
        });
        // en.json holds Electron's own English names.
        expect(readMenuLabels(directory, 'en-GB')).toEqual(ENGLISH_MENU_LABELS);
        // Aurora no longer ships German, Chinese…: French, the language it
        // opens in (choice C33 A).
        const french = readMenuLabels(directory, 'fr-FR');
        expect(readMenuLabels(directory, 'de-DE')).toEqual(french);
        expect(readMenuLabels(directory, 'zh-TW')).toEqual(french);
        expect(readMenuLabels('/missing/translations', '../bad')).toEqual(
            labels
        );
    });

    it('queues a click until the preload has loaded and ignores a destroyed window', () => {
        let loaded!: () => void;
        let destroyed = false;
        const send = jest.fn();
        const window = {
            isDestroyed: () => destroyed,
            show: jest.fn(),
            focus: jest.fn(),
            webContents: {
                getURL: () => '',
                isLoadingMainFrame: () => true,
                send,
                on: jest.fn((_event, callback) => {
                    loaded = callback;
                }),
            },
        };
        installApplicationMenu(window as unknown as Electron.BrowserWindow);
        const template = (Menu.buildFromTemplate as jest.Mock).mock.calls.at(
            -1
        )[0] as MenuItemConstructorOptions[];
        const settings = template
            .flatMap((item) =>
                Array.isArray(item.submenu)
                    ? (item.submenu as MenuItemConstructorOptions[])
                    : []
            )
            .find((item) => item.id === 'app-settings')!;
        (settings.click as () => void)();
        expect(send).not.toHaveBeenCalled();
        loaded();
        expect(send).toHaveBeenCalledWith(APP_MENU_ACTION, 'settings');
        destroyed = true;
        (settings.click as () => void)();
        expect(send).toHaveBeenCalledTimes(1);
        expect(app.emit).toHaveBeenCalledWith('activate');
        destroyed = false;
        installApplicationMenu(window as unknown as Electron.BrowserWindow);
        loaded();
        expect(send).toHaveBeenCalledTimes(2);
        expect(send).toHaveBeenLastCalledWith(APP_MENU_ACTION, 'settings');
        expect(Menu.setApplicationMenu).toHaveBeenCalled();
        // Aurora's language (French only), not Windows' (`getLocale` is 'en').
        expect(app.getLocale).not.toHaveBeenCalled();
        expect(template.map((item) => item.label)).toEqual(
            expect.arrayContaining([
                'Fichier',
                'Édition',
                'Affichage',
                'Fenêtre',
            ])
        );
        expect(settings.label).toBe('Réglages…');
    });

    /** Every entry of a template, submenus included. */
    function allItems(
        items: MenuItemConstructorOptions[]
    ): MenuItemConstructorOptions[] {
        return items.flatMap((item) => [
            item,
            ...(Array.isArray(item.submenu)
                ? allItems(item.submenu as MenuItemConstructorOptions[])
                : []),
        ]);
    }

    it.each(['darwin', 'win32', 'linux'] as const)(
        "names every role in French on %s, none with Electron's English name",
        (platform) => {
            const french = readMenuLabels(
                resolve('apps/web/src/assets/i18n'),
                'fr'
            );
            // « Services » is the same word in French (macOS only).
            const english = new Set(
                Object.values(ENGLISH_MENU_LABELS).filter(
                    (label) => label !== 'Services'
                )
            );
            const roles = allItems(
                applicationMenuTemplate(platform, jest.fn(), french)
            ).filter((item) => item.role);
            expect(roles.length).toBeGreaterThan(15);
            for (const item of roles) {
                expect([item.role, item.label]).toEqual([
                    item.role,
                    expect.stringMatching(/\S/),
                ]);
                expect([item.role, english.has(item.label!)]).toEqual([
                    item.role,
                    false,
                ]);
            }
        }
    );

    it('writes out on Windows the File and Window submenus Electron would fill', () => {
        const template = applicationMenuTemplate('win32', jest.fn(), labels);
        const submenuRoles = (role: string) =>
            (
                template.find((item) => item.role === role)
                    ?.submenu as MenuItemConstructorOptions[]
            ).map((item) => item.role);
        expect(submenuRoles('fileMenu')).toEqual(['quit']);
        expect(submenuRoles('windowMenu')).toEqual([
            'minimize',
            'zoom',
            'close',
        ]);
    });

    it('falls back to English label by label in a half-filled file', () => {
        const directory = mkdtempSync(join(tmpdir(), 'menu-labels-'));
        try {
            writeFileSync(
                join(directory, 'fr.json'),
                JSON.stringify({ APP_MENU: { FILE: 'Fichier', UNDO: 3 } })
            );
            expect(readMenuLabels(directory, 'fr')).toEqual({
                ...ENGLISH_MENU_LABELS,
                file: 'Fichier',
            });
        } finally {
            rmSync(directory, { recursive: true, force: true });
        }
    });

    it('has one APP_MENU key per label, the same in French and English', () => {
        const keys = (language: string) =>
            Object.keys(
                JSON.parse(
                    readFileSync(
                        resolve(`apps/web/src/assets/i18n/${language}.json`),
                        'utf8'
                    )
                ).APP_MENU
            ).sort();
        expect(keys('fr')).toEqual(keys('en'));
        expect(keys('fr')).toHaveLength(
            Object.keys(ENGLISH_MENU_LABELS).length - 1
        );
    });
});

it('opens the fixed native menu only for a live sender window', () => {
    const popup = jest.fn();
    (Menu.getApplicationMenu as jest.Mock).mockReturnValue({ popup });
    const handler = (ipcMain.handle as jest.Mock).mock.calls.find(
        ([channel]) => channel === 'APP:MENU_OPEN'
    )[1];
    const window = { isDestroyed: () => false };
    (BrowserWindow.fromWebContents as jest.Mock).mockReturnValue(window);
    const sender = {};
    handler({ sender });
    expect(BrowserWindow.fromWebContents).toHaveBeenCalledWith(sender);
    expect(popup).toHaveBeenCalledWith({ window });
    (BrowserWindow.fromWebContents as jest.Mock).mockReturnValue(null);
    handler({ sender });
    (BrowserWindow.fromWebContents as jest.Mock).mockReturnValue({
        isDestroyed: () => true,
    });
    handler({ sender });
    expect(popup).toHaveBeenCalledTimes(1);
});
