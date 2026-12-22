import { resolve } from 'node:path';
import {
    WINDOW_CLOSE_REQUESTED,
    WINDOW_HIDDEN_TO_TRAY,
} from '@iptvnator/shared/interfaces';
import { app } from 'electron';
import {
    auroraTrayLabels,
    bootstrapCloseToTray,
    CloseToTray,
    CloseToTrayIcon,
    closesToTray,
    preparedQuit,
    readTrayLabels,
    TrayMenuItem,
} from './close-to-tray.service';
import { WindowCloseGuard } from './window-close-guard.service';

jest.mock('electron', () => ({
    app: {
        on: jest.fn(),
        quit: jest.fn(),
        getLocale: jest.fn(() => 'fr'),
        isPackaged: false,
        // No web build there: the translations come from the sources.
        getAppPath: jest.fn(() =>
            require('node:path').resolve('missing-build/electron-backend')
        ),
    },
    ipcMain: { handle: jest.fn() },
    Menu: { buildFromTemplate: jest.fn((items) => items) },
    Tray: jest.fn(),
}));

type Listener = (...args: unknown[]) => void;

/** A window whose close() runs its listeners in order, like Electron. */
class FakeWindow {
    readonly listeners = new Map<string, Listener[]>();
    readonly sent: string[] = [];
    destroyed = false;
    visible = true;
    minimized = false;
    readonly webContents = {
        isDestroyed: () => this.destroyed,
        send: (channel: string) => this.sent.push(channel),
        on: jest.fn(),
    };
    on(event: string, listener: Listener) {
        this.listeners.set(event, [
            ...(this.listeners.get(event) ?? []),
            listener,
        ]);
        return this;
    }
    emit(event: string, ...args: unknown[]) {
        for (const listener of this.listeners.get(event) ?? [])
            listener(...args);
    }
    close() {
        if (this.destroyed) return;
        const event = {
            defaultPrevented: false,
            preventDefault() {
                this.defaultPrevented = true;
            },
        };
        this.emit('close', event);
        if (!event.defaultPrevented) {
            this.destroyed = true;
            this.visible = false;
            this.emit('closed');
        }
    }
    isDestroyed = () => this.destroyed;
    isVisible = () => this.visible;
    isMinimized = () => this.minimized;
    hide = jest.fn(() => {
        this.visible = false;
    });
    show = jest.fn(() => {
        this.visible = true;
    });
    restore = jest.fn(() => {
        this.minimized = false;
    });
    focus = jest.fn();
}

function setup(options: { trayFails?: boolean } = {}) {
    const win = new FakeWindow();
    const appListeners: Listener[] = [];
    // Like Electron: before-quit first, then the quit closes the window.
    const electronApp = {
        on: jest.fn((_event: 'before-quit', listener: Listener) =>
            appListeners.push(listener)
        ),
        quit: jest.fn(() => {
            appListeners.forEach((listener) => listener());
            win.close();
        }),
    };
    const tray: CloseToTrayIcon & { listeners: Record<string, Listener> } = {
        listeners: {},
        setToolTip: jest.fn(),
        setContextMenu: jest.fn(),
        on: jest.fn((event: string, listener: Listener) => {
            tray.listeners[event] = listener;
            return tray;
        }),
    };
    const createTray = jest.fn(() => {
        if (options.trayFails) {
            // What Electron 43 throws for an icon path it cannot read.
            throw new Error('Failed to load image from path');
        }
        return tray;
    });
    let menu: (TrayMenuItem | { type: 'separator' })[] = [];
    const closeToTray = new CloseToTray(electronApp, {
        createTray,
        buildMenu: (items) => {
            menu = items;
            return items;
        },
        labels: () => ({ open: 'Ouvrir Aurora', quit: 'Quitter Aurora' }),
    });
    closeToTray.trackQuitLifecycle();
    const item = (label: string) =>
        menu.find(
            (entry) => 'label' in entry && entry.label === label
        ) as TrayMenuItem;
    return { electronApp, tray, createTray, closeToTray, win, item };
}

describe('close to tray', () => {
    it('hides the window and pauses playback instead of closing', () => {
        const { closeToTray, win } = setup();
        closeToTray.attachToWindow(win as never);

        win.close();

        expect(win.destroyed).toBe(false);
        expect(win.hide).toHaveBeenCalledTimes(1);
        expect(win.sent).toEqual([WINDOW_HIDDEN_TO_TRAY]);
    });

    it('lets the window load and close like IPTVnator when the icon cannot load', () => {
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        try {
            const { closeToTray, win } = setup({ trayFails: true });

            expect(() =>
                closeToTray.attachToWindow(win as never)
            ).not.toThrow();
            win.close();

            expect(win.hide).not.toHaveBeenCalled();
            expect(win.destroyed).toBe(true);
            expect(win.sent).toEqual([]);
            expect(consoleError).toHaveBeenCalledWith(
                expect.stringContaining('No notification-area icon'),
                expect.any(Error)
            );
        } finally {
            consoleError.mockRestore();
        }
    });

    it('closes for real when the app quits', () => {
        const { electronApp, closeToTray, win } = setup();
        closeToTray.attachToWindow(win as never);

        electronApp.quit();

        expect(win.destroyed).toBe(true);
        expect(win.hide).not.toHaveBeenCalled();
    });

    it('offers Open and Quit next to the clock, and a double-click opens', () => {
        const { tray, closeToTray, win, item, electronApp } = setup();
        closeToTray.attachToWindow(win as never);
        win.close();

        expect(tray.setToolTip).toHaveBeenCalledWith('Aurora');
        item('Ouvrir Aurora').click();
        expect(win.show).toHaveBeenCalledTimes(1);
        expect(win.focus).toHaveBeenCalled();

        win.close();
        win.minimized = true;
        tray.listeners['double-click']();
        expect(win.restore).toHaveBeenCalled();
        expect(win.show).toHaveBeenCalledTimes(2);

        item('Quitter Aurora').click();
        expect(electronApp.quit).toHaveBeenCalledTimes(1);
        expect(win.destroyed).toBe(true);
    });

    it('keeps one icon when the window is rebuilt', () => {
        const { closeToTray, createTray } = setup();
        const first = new FakeWindow();
        closeToTray.attachToWindow(first as never);
        closeToTray.attachToWindow(new FakeWindow() as never);

        expect(createTray).toHaveBeenCalledTimes(1);
    });

    it('lets one close through for an update install, and only one', () => {
        const { closeToTray, win } = setup();
        closeToTray.attachToWindow(win as never);
        closeToTray.allowNextClose();
        closeToTray.revokeAllowedClose();
        win.close();
        expect(win.destroyed).toBe(false);

        closeToTray.allowNextClose();
        win.close();
        expect(win.destroyed).toBe(true);
    });

    it.each(['query-session-end', 'session-end'])(
        'never holds Windows back at %s',
        (event) => {
            const { closeToTray, win } = setup();
            closeToTray.attachToWindow(win as never);

            win.emit(event, {});
            win.close();

            expect(win.destroyed).toBe(true);
        }
    );

    describe('with the unsaved-settings guard before it', () => {
        function guarded() {
            const context = setup();
            const guard = new WindowCloseGuard(context.electronApp);
            guard.trackQuitLifecycle();
            // main.ts order: the guard is attached first.
            guard.attachToWindow(context.win as never);
            context.closeToTray.attachToWindow(context.win as never);
            guard.setGuardActive(true);
            return { ...context, guard };
        }

        it('leaves the close the guard intercepted alone', () => {
            const { win } = guarded();

            win.close();

            expect(win.sent).toEqual([WINDOW_CLOSE_REQUESTED]);
            expect(win.hide).not.toHaveBeenCalled();
        });

        it('hides once the user saved or discarded', () => {
            const { guard, win } = guarded();
            win.close();

            guard.confirmClose();

            expect(win.destroyed).toBe(false);
            expect(win.hide).toHaveBeenCalledTimes(1);
            expect(win.sent).toEqual([
                WINDOW_CLOSE_REQUESTED,
                WINDOW_HIDDEN_TO_TRAY,
            ]);
        });

        it('quits after an intercepted quit is confirmed', () => {
            const { guard, win, electronApp } = guarded();
            electronApp.quit();
            expect(win.destroyed).toBe(false);

            guard.confirmClose();

            expect(win.destroyed).toBe(true);
            expect(win.hide).not.toHaveBeenCalled();
        });

        it('lets an update install close past both, only once prepared', () => {
            const { guard, closeToTray, win } = guarded();
            // deferred-events.ts: the update service's prepareQuit pair.
            const install = preparedQuit([guard, closeToTray, null]);

            install.prepareQuit();
            install.cancelPreparedQuit();
            win.close();
            expect(win.sent).toEqual([WINDOW_CLOSE_REQUESTED]);
            expect(win.destroyed).toBe(false);
            guard.cancelClose();

            install.prepareQuit();
            win.close();
            expect(win.destroyed).toBe(true);
            expect(win.hide).not.toHaveBeenCalled();
        });

        it('hides the next close after the user stayed on a quit', () => {
            const { guard, win, electronApp } = guarded();
            electronApp.quit();
            guard.cancelClose();
            guard.setGuardActive(false);

            win.close();

            expect(win.destroyed).toBe(false);
            expect(win.hide).toHaveBeenCalledTimes(1);
        });
    });

    it('stays on Windows only', () => {
        expect(closesToTray('win32')).toBe(true);
        expect(closesToTray('linux')).toBe(false);
        expect(closesToTray('darwin')).toBe(false);
        const register = jest.fn();
        expect(bootstrapCloseToTray(register, 'linux')).toBeNull();
        expect(bootstrapCloseToTray(register, 'darwin')).toBeNull();
        expect(register).not.toHaveBeenCalled();
    });

    it('shows its menu in French even when Windows speaks English', () => {
        (app.getLocale as jest.Mock).mockReturnValue('en-US');
        expect(auroraTrayLabels()).toEqual({
            open: 'Ouvrir Aurora',
            quit: 'Quitter Aurora',
        });
        expect(app.getLocale).not.toHaveBeenCalled();
    });

    it('reads its menu in the language given, English otherwise', () => {
        const i18n = resolve(process.cwd(), 'apps/web/src/assets/i18n');
        expect(readTrayLabels(i18n, 'fr-FR')).toEqual({
            open: 'Ouvrir Aurora',
            quit: 'Quitter Aurora',
        });
        expect(readTrayLabels(i18n, 'en-US')).toEqual({
            open: 'Open Aurora',
            quit: 'Quit Aurora',
        });
        expect(readTrayLabels('/nowhere', 'fr')).toEqual({
            open: 'Open Aurora',
            quit: 'Quit Aurora',
        });
    });
});
