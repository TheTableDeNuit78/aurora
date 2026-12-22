/**
 * Aurora keeps running in the notification area when its window is closed
 * (Hugo, 16 Nov 2026: « quand on fait la croix […] j'aimerais qu'il se ferme
 * pas complètement, mais qu'il reste en arrière-plan […] l'icône d'Aurora
 * […] dans la barre à droite de l'horloge »).
 *
 * Windows only: that is where the notification area always shows its icons.
 * A GNOME session without the AppIndicator extension draws none, and a hidden
 * window there would leave the user nothing to click; macOS already keeps the
 * app in the Dock when its window closes (`onWindowAllClosed`).
 *
 * The listener is attached after {@link WindowCloseGuard}'s, so the
 * unsaved-settings dialog keeps the first word: a close it intercepted
 * (`defaultPrevented`, Electron 43) is left alone, and the close it replays
 * once the user saved or discarded comes back here to be hidden like any
 * other. A quit — the tray's Quit, the app menu, an update install, the end
 * of the Windows session — closes for real.
 *
 * Hiding pauses playback rather than stopping it (the window comes back to
 * the same moment), as the old Aurora did after Hugo found a film still
 * playing behind a hidden window (D243): the sound went on, and the stream
 * held the one connection many subscriptions allow. Recordings and downloads
 * live in this process and carry on — that is the point of staying open.
 */

import { app, Menu, Tray } from 'electron';
import { readFileSync } from 'node:fs';
import {
    DEFAULT_APP_LANGUAGE,
    WINDOW_HIDDEN_TO_TRAY,
} from '@iptvnator/shared/interfaces';
import { appTranslationDirectory, windowIconPath } from './app-icon';
import { localeTranslationFile } from './application-menu';
import { focusExistingWindow } from './single-instance';

/** The slice of `Electron.App` this needs — injectable for tests. */
export interface CloseToTrayApp {
    on(event: 'before-quit', listener: () => void): unknown;
    quit(): void;
}

/** The slice of `Electron.BrowserWindow` this needs. */
export interface CloseToTrayWindow {
    isDestroyed(): boolean;
    isMinimized(): boolean;
    isVisible(): boolean;
    restore(): void;
    show(): void;
    hide(): void;
    focus(): void;
    on(event: string, listener: (...args: unknown[]) => void): unknown;
    webContents: {
        isDestroyed(): boolean;
        send(channel: string): void;
    };
}

/** The slice of `Electron.Tray` this needs. */
export interface CloseToTrayIcon {
    setToolTip(toolTip: string): void;
    setContextMenu(menu: unknown): void;
    on(event: 'double-click', listener: () => void): unknown;
}

export interface TrayMenuItem {
    label: string;
    click: () => void;
}

export interface CloseToTrayDeps {
    createTray(): CloseToTrayIcon;
    buildMenu(items: (TrayMenuItem | { type: 'separator' })[]): unknown;
    labels(): TrayLabels;
}

export interface TrayLabels {
    open: string;
    quit: string;
}

const ENGLISH_LABELS: TrayLabels = { open: 'Open Aurora', quit: 'Quit Aurora' };

export function closesToTray(platform: NodeJS.Platform): boolean {
    return platform === 'win32';
}

/** The tray menu in Aurora's language, like the application menu. */
export function readTrayLabels(directory: string, locale: string): TrayLabels {
    try {
        const strings = JSON.parse(
            readFileSync(localeTranslationFile(directory, locale), 'utf8')
        );
        if (
            typeof strings.TRAY?.OPEN === 'string' &&
            typeof strings.TRAY?.QUIT === 'string'
        ) {
            return { open: strings.TRAY.OPEN, quit: strings.TRAY.QUIT };
        }
    } catch {
        // A missing or unreadable file falls back to English below.
    }
    return ENGLISH_LABELS;
}

/**
 * The tray menu Aurora shows: its interface is French only (Hugo, 17 Nov 2026
 * at 01:25: « moi je veux que du français »), so is this menu, whatever
 * Windows' language.
 */
export function auroraTrayLabels(): TrayLabels {
    return readTrayLabels(appTranslationDirectory(), DEFAULT_APP_LANGUAGE);
}

export class CloseToTray {
    private quitInProgress = false;
    private sessionEnding = false;
    private bypassClose = false;
    private window: CloseToTrayWindow | null = null;
    private tray: CloseToTrayIcon | null = null;

    constructor(
        private readonly electronApp: CloseToTrayApp,
        private readonly deps: CloseToTrayDeps
    ) {}

    /** `before-quit` comes before the quit closes the window. */
    trackQuitLifecycle(): void {
        this.electronApp.on('before-quit', () => {
            this.quitInProgress = true;
        });
    }

    /** One close goes through, for an update install (as the close guard). */
    allowNextClose(): void {
        this.bypassClose = true;
    }

    /** The prepared install never started: the next close hides again. */
    revokeAllowedClose(): void {
        this.bypassClose = false;
    }

    attachToWindow(win: CloseToTrayWindow): void {
        this.window = win;
        this.ensureTray();
        win.on('close', (event) =>
            this.handleClose(
                event as { preventDefault(): void; defaultPrevented?: boolean },
                win
            )
        );
        win.on('closed', () => {
            if (this.window === win) {
                this.window = null;
            }
        });
        // Windows asks every top-level window before it shuts down, restarts
        // or logs off; a hidden window that refused would hold the session.
        const endSession = () => {
            this.sessionEnding = true;
        };
        win.on('query-session-end', endSession);
        win.on('session-end', endSession);
    }

    /** Tray double-click and « Open Aurora ». */
    showWindow(): void {
        focusExistingWindow(this.window);
    }

    private ensureTray(): void {
        if (this.tray) {
            return;
        }
        let tray: CloseToTrayIcon;
        try {
            tray = this.deps.createTray();
        } catch (error) {
            // Electron throws when the icon cannot be loaded. Without an icon
            // there is nothing to click to bring a hidden window back, so the
            // close button keeps closing, as in IPTVnator — and the window
            // still loads: this runs while it is being created.
            console.error(
                '[CloseToTray] No notification-area icon; the close button will close the window.',
                error
            );
            return;
        }
        const labels = this.deps.labels();
        tray.setToolTip('Aurora');
        tray.setContextMenu(
            this.deps.buildMenu([
                { label: labels.open, click: () => this.showWindow() },
                { type: 'separator' },
                { label: labels.quit, click: () => this.electronApp.quit() },
            ])
        );
        tray.on('double-click', () => this.showWindow());
        this.tray = tray;
    }

    private handleClose(
        event: { preventDefault(): void; defaultPrevented?: boolean },
        win: CloseToTrayWindow
    ): void {
        // Consumed per close attempt, as in the close guard: a quit the
        // settings dialog stopped must not turn the next close into a quit.
        const wasQuit = this.quitInProgress;
        this.quitInProgress = false;

        if (event.defaultPrevented) {
            return;
        }
        if (this.bypassClose) {
            this.bypassClose = false;
            return;
        }
        if (wasQuit || this.sessionEnding || win.isDestroyed()) {
            return;
        }
        // No icon to come back through: hiding would strand the window.
        if (!this.tray) {
            return;
        }

        event.preventDefault();
        win.hide();
        if (!win.webContents.isDestroyed()) {
            win.webContents.send(WINDOW_HIDDEN_TO_TRAY);
        }
    }
}

/** A close interceptor an update install has to get past. */
export interface CloseBypass {
    allowNextClose(): void;
    revokeAllowedClose(): void;
}

/**
 * The update service's `prepareQuit` / `cancelPreparedQuit`: quitAndInstall()
 * closes the windows itself, so every interceptor on that close lets it
 * through — or the install would stop at the unsaved-settings dialog, or only
 * hide the window in the notification area. Absent ones (the tray outside
 * Windows) are skipped.
 */
export function preparedQuit(
    bypasses: readonly (CloseBypass | null | undefined)[]
): { prepareQuit(): void; cancelPreparedQuit(): void } {
    return {
        prepareQuit: () => bypasses.forEach((b) => b?.allowNextClose()),
        cancelPreparedQuit: () =>
            bypasses.forEach((b) => b?.revokeAllowedClose()),
    };
}

/**
 * Creates the tray behaviour on Windows; elsewhere returns null and the
 * close button keeps IPTVnator's behaviour. The main-window hook is passed in
 * (instead of importing `App`), as for the close guard.
 */
export function bootstrapCloseToTray(
    onMainWindowCreated: (
        listener: (win: Electron.BrowserWindow) => void
    ) => void,
    platform: NodeJS.Platform = process.platform
): CloseToTray | null {
    if (!closesToTray(platform)) {
        return null;
    }
    const closeToTray = new CloseToTray(app, {
        createTray: () => new Tray(windowIconPath() ?? ''),
        buildMenu: (items) =>
            Menu.buildFromTemplate(
                items as Electron.MenuItemConstructorOptions[]
            ),
        labels: auroraTrayLabels,
    });
    closeToTray.trackQuitLifecycle();
    // BrowserWindow satisfies CloseToTrayWindow at runtime; the cast only
    // bridges Electron's per-event `on` overloads to the structural type.
    onMainWindowCreated((win) =>
        closeToTray.attachToWindow(win as unknown as CloseToTrayWindow)
    );
    return closeToTray;
}
