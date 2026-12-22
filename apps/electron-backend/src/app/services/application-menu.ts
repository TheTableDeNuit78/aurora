import {
    app,
    BrowserWindow,
    ipcMain,
    Menu,
    type MenuItemConstructorOptions,
} from 'electron';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    APP_MENU_ACTION,
    APP_MENU_OPEN,
    DEFAULT_APP_LANGUAGE,
    normalizeAppLanguage,
    type ElectronBridgeAppMenuAction,
} from '@iptvnator/shared/interfaces';
import { appTranslationDirectory } from './app-icon';

/*
 * No « Check for updates… » entry: Aurora has no automatic updates (Hugo,
 * 16 Nov 2026 at 23:35: « Et sup les maj auto aussi »).
 */

/**
 * Every label of the native menu. A role given no label is named by
 * Electron, in English only (window 5's probe, Electron 43.8.7): each role
 * carries one, and the two submenus Electron would fill itself (File, Window)
 * are written out, with the same roles.
 */
export interface MenuLabels {
    settings: string;
    file: string;
    exit: string;
    edit: string;
    undo: string;
    redo: string;
    cut: string;
    copy: string;
    paste: string;
    selectAll: string;
    view: string;
    toggleDevTools: string;
    resetZoom: string;
    zoomIn: string;
    zoomOut: string;
    toggleFullScreen: string;
    window: string;
    minimize: string;
    zoom: string;
    close: string;
    about: string;
    services: string;
    hide: string;
    hideOthers: string;
    unhide: string;
    quit: string;
    closeWindow: string;
    front: string;
}

/** Electron's own English names: the fallback of a missing translation. */
export const ENGLISH_MENU_LABELS: MenuLabels = {
    settings: 'Settings…',
    file: 'File',
    exit: 'Exit',
    edit: 'Edit',
    undo: 'Undo',
    redo: 'Redo',
    cut: 'Cut',
    copy: 'Copy',
    paste: 'Paste',
    selectAll: 'Select All',
    view: 'View',
    toggleDevTools: 'Toggle Developer Tools',
    resetZoom: 'Actual Size',
    zoomIn: 'Zoom In',
    zoomOut: 'Zoom Out',
    toggleFullScreen: 'Toggle Full Screen',
    window: 'Window',
    minimize: 'Minimize',
    zoom: 'Zoom',
    close: 'Close',
    about: 'About Aurora',
    services: 'Services',
    hide: 'Hide Aurora',
    hideOthers: 'Hide Others',
    unhide: 'Show All',
    quit: 'Quit Aurora',
    closeWindow: 'Close Window',
    front: 'Bring All to Front',
};

/** The `APP_MENU` key of each label (`selectAll` → `SELECT_ALL`). */
function translationKey(label: keyof MenuLabels): string {
    return label.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase();
}

/**
 * The translation file of an Aurora language, French if none (the language
 * Aurora opens in, choice C33 A). Aurora ships French and English only:
 * `fr-CA` reads `fr.json`, `en-GB` reads `en.json`, `de-DE` falls back to
 * `fr.json`.
 */
export function localeTranslationFile(
    directory: string,
    locale: string
): string {
    const language = normalizeAppLanguage(
        locale.replace('_', '-').split('-')[0]
    );
    return join(directory, `${language}.json`);
}

/**
 * The menu labels in a language. A missing file, or a key missing in it,
 * falls back to English label by label: the native menu stays usable.
 */
export function readMenuLabels(directory: string, locale: string): MenuLabels {
    const labels: MenuLabels = { ...ENGLISH_MENU_LABELS };
    try {
        const strings = JSON.parse(
            readFileSync(localeTranslationFile(directory, locale), 'utf8')
        );
        if (typeof strings.SETTINGS?.TITLE === 'string') {
            labels.settings = `${strings.SETTINGS.TITLE}…`;
        }
        for (const label of Object.keys(labels) as (keyof MenuLabels)[]) {
            const value = strings.APP_MENU?.[translationKey(label)];
            if (label !== 'settings' && typeof value === 'string' && value) {
                labels[label] = value;
            }
        }
    } catch {
        /* The native menu must remain usable if language assets are missing. */
    }
    return labels;
}

export function applicationMenuTemplate(
    platform: NodeJS.Platform,
    dispatch: (action: ElectronBridgeAppMenuAction) => void,
    labels: MenuLabels
): MenuItemConstructorOptions[] {
    const settings: MenuItemConstructorOptions = {
        id: 'app-settings',
        label: labels.settings,
        accelerator: 'CommandOrControl+,',
        click: () => dispatch('settings'),
    };
    const mac = platform === 'darwin';
    return [
        ...(mac
            ? [
                  {
                      label: 'Aurora',
                      submenu: [
                          { role: 'about', label: labels.about },
                          { type: 'separator' },
                          settings,
                          { type: 'separator' },
                          { role: 'services', label: labels.services },
                          { type: 'separator' },
                          { role: 'hide', label: labels.hide },
                          { role: 'hideOthers', label: labels.hideOthers },
                          { role: 'unhide', label: labels.unhide },
                          { type: 'separator' },
                          { role: 'quit', label: labels.quit },
                      ],
                  } as MenuItemConstructorOptions,
              ]
            : []),
        {
            role: 'fileMenu',
            label: labels.file,
            submenu: [
                mac
                    ? { role: 'close', label: labels.closeWindow }
                    : { role: 'quit', label: labels.exit },
            ],
        },
        {
            role: 'editMenu',
            label: labels.edit,
            submenu: [
                { role: 'undo', label: labels.undo },
                { role: 'redo', label: labels.redo },
                { type: 'separator' },
                { role: 'cut', label: labels.cut },
                { role: 'copy', label: labels.copy },
                { role: 'paste', label: labels.paste },
                { role: 'selectAll', label: labels.selectAll },
                ...(!mac
                    ? ([
                          { type: 'separator' },
                          settings,
                      ] as MenuItemConstructorOptions[])
                    : []),
            ],
        },
        {
            role: 'viewMenu',
            label: labels.view,
            // Reload roles install native Cmd/Ctrl+R accelerators, which
            // conflict with the workspace's Recent shortcut on Windows/Linux.
            submenu: [
                { role: 'toggleDevTools', label: labels.toggleDevTools },
                { type: 'separator' },
                { role: 'resetZoom', label: labels.resetZoom },
                { role: 'zoomIn', label: labels.zoomIn },
                { role: 'zoomOut', label: labels.zoomOut },
                { type: 'separator' },
                {
                    role: 'togglefullscreen',
                    label: labels.toggleFullScreen,
                    registerAccelerator: mac,
                },
            ],
        },
        // IPTVnator's Help menu held only « Check for updates… »: gone too.
        {
            role: 'windowMenu',
            label: labels.window,
            submenu: [
                { role: 'minimize', label: labels.minimize },
                { role: 'zoom', label: labels.zoom },
                ...((mac
                    ? [
                          { type: 'separator' },
                          { role: 'front', label: labels.front },
                      ]
                    : [
                          { role: 'close', label: labels.close },
                      ]) as MenuItemConstructorOptions[]),
            ],
        },
    ];
}

let pendingWindowAction: ElectronBridgeAppMenuAction | null = null;

/**
 * The menu speaks Aurora's language, not Windows' (`app.getLocale()`), and
 * Aurora's interface is French only (Hugo, 17 Nov 2026 at 01:25: « Si je peux
 * avoir que du français, moi je veux que du français »). The translations are
 * found by the notification area's path, which also holds when the working
 * directory is not the workspace root (the Electron E2E runner).
 */
export function installApplicationMenu(
    window: BrowserWindow,
    language: string = DEFAULT_APP_LANGUAGE
): void {
    const directory = appTranslationDirectory();
    let pending = pendingWindowAction;
    pendingWindowAction = null;
    const send = (action: ElectronBridgeAppMenuAction) => {
        if (window.isDestroyed()) return;
        window.show();
        window.focus();
        window.webContents.send(APP_MENU_ACTION, action);
    };
    window.webContents.on('did-finish-load', () => {
        if (pending) {
            const action = pending;
            pending = null;
            send(action);
        }
    });
    const template = applicationMenuTemplate(
        process.platform,
        (action) => {
            if (window.isDestroyed()) {
                pendingWindowAction = action;
                app.emit('activate');
                return;
            }
            if (
                !window.webContents.getURL() ||
                window.webContents.isLoadingMainFrame()
            )
                pending = action;
            else send(action);
        },
        readMenuLabels(directory, language)
    );
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// Frameless Windows/Linux windows do not display a native menu bar. Their
// caption menu button opens this same native menu without renderer payloads.
ipcMain.handle(APP_MENU_OPEN, (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (window && !window.isDestroyed()) {
        Menu.getApplicationMenu()?.popup({ window });
    }
});
