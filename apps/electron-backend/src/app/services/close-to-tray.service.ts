/**
 * Aurora keeps running in the notification area when its window is closed
 * (Hugo, 16 Nov 2026: « quand on fait la croix […] j'aimerais qu'il se ferme
 * pas complètement, mais qu'il reste en arrière-plan […] l'icône d'Aurora
 * […] dans la barre à droite de l'horloge »).
 *
 * Windows only, as the app: its notification area always shows its icons, so
 * a hidden window always leaves the user something to click.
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
 * held the one connection many subscriptions allow. Downloads live in this
 * process and carry on — that is the point of staying open.
 *
 * The same pause when the PC locks (Windows + L) or goes to sleep: whoever
 * was watching has left (idea 31). Nothing starts again by itself, and a film
 * sent to the TV goes on.
 */

import { app, Menu, powerMonitor, Tray } from 'electron';
import { readFileSync } from 'node:fs';
import { WINDOW_HIDDEN_TO_TRAY } from '@iptvnator/shared/interfaces/ipc-commands';
import { DEFAULT_APP_LANGUAGE } from '@iptvnator/shared/interfaces/language';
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

/** The slice of `Electron.PowerMonitor` this needs. */
export interface CloseToTrayPower {
    on(event: 'lock-screen', listener: () => void): unknown;
    on(event: 'suspend', listener: () => void): unknown;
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
        // Windows shuts down, restarts or logs off: the window closes for
        // real. Only the actual end counts, not the question before it
        // (`query-session-end`): the user can still cancel there, Electron
        // never says so, and the close button would then quit Aurora until
        // its next start. Electron answers that question with a yes by
        // itself, so Windows is not held back.
        win.on('session-end', () => {
            this.sessionEnding = true;
        });
    }

    /** The PC locks or goes to sleep: what plays waits there. */
    pauseWhenLocked(power: CloseToTrayPower): void {
        const pause = () => {
            if (this.window) this.pausePlayback(this.window);
        };
        power.on('lock-screen', pause);
        power.on('suspend', pause);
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
        if (wasQuit || this.sessionEnding || win.isDestroyed()) {
            return;
        }
        // No icon to come back through: hiding would strand the window.
        if (!this.tray) {
            return;
        }

        event.preventDefault();
        win.hide();
        this.pausePlayback(win);
    }

    private pausePlayback(win: CloseToTrayWindow): void {
        if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
            win.webContents.send(WINDOW_HIDDEN_TO_TRAY);
        }
    }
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
        createTray: () => new Tray(windowIconPath()),
        buildMenu: (items) =>
            Menu.buildFromTemplate(
                items as Electron.MenuItemConstructorOptions[]
            ),
        labels: auroraTrayLabels,
    });
    closeToTray.trackQuitLifecycle();
    closeToTray.pauseWhenLocked(powerMonitor);
    // BrowserWindow satisfies CloseToTrayWindow at runtime; the cast only
    // bridges Electron's per-event `on` overloads to the structural type.
    onMainWindowCreated((win) =>
        closeToTray.attachToWindow(win as unknown as CloseToTrayWindow)
    );
    return closeToTray;
}
