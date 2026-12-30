import { resolve } from 'node:path';
import {
    WINDOW_CLOSE_REQUESTED,
    WINDOW_HIDDEN_TO_TRAY,
} from '@iptvnator/shared/interfaces';
import { app, nativeImage, powerMonitor, screen, Tray } from 'electron';
import type { IconProgress } from '../events/database/download-icon-progress';
import {
    bootstrapCloseToTray,
    CloseToTray,
    CloseToTrayIcon,
    closesToTray,
    showDownloadsNearClock,
    TrayMenuItem,
} from './close-to-tray.service';
import { holdQuitUntilSettled } from './quit-hold';
import { auroraTrayLabels, readTrayLabels } from './tray-labels';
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
    nativeImage: { createFromPath: jest.fn(), createFromBitmap: jest.fn() },
    powerMonitor: { on: jest.fn() },
    screen: { getPrimaryDisplay: jest.fn(() => ({ scaleFactor: 1 })) },
    Tray: jest.fn(() => ({
        setImage: jest.fn(),
        setToolTip: jest.fn(),
        setContextMenu: jest.fn(),
        on: jest.fn(),
        destroy: jest.fn(),
    })),
}));

type Listener = (...args: unknown[]) => void;

const ENGLISH = {
    open: 'Open Aurora',
    quit: 'Quit Aurora',
    downloading: 'Downloading: {{percent}}%',
    downloadStarting: 'Downloading…',
    downloadPaused: 'Download paused: {{percent}}%',
    downloadFailed: 'A download failed',
};
const FRENCH = {
    open: 'Ouvrir Aurora',
    quit: 'Quitter Aurora',
    downloading: 'Téléchargement\u00a0: {{percent}}\u00a0%',
    downloadStarting: 'Téléchargement en cours…',
    downloadPaused: 'Téléchargement en pause\u00a0: {{percent}}\u00a0%',
    downloadFailed: 'Un téléchargement a raté',
};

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
        setImage: jest.fn(),
        setToolTip: jest.fn(),
        setContextMenu: jest.fn(),
        on: jest.fn((event: string, listener: Listener) => {
            tray.listeners[event] = listener;
            return tray;
        }),
        destroy: jest.fn(),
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
        picture: () => 'aurora.ico',
        buildMenu: (items) => {
            menu = items;
            return items;
        },
        labels: () => FRENCH,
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
        // Hidden, not closed: the icon is the way back.
        expect(tray.destroy).not.toHaveBeenCalled();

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
        expect(tray.destroy).toHaveBeenCalledTimes(1);
    });

    it('keeps one icon when the window is rebuilt', () => {
        const { closeToTray, createTray, tray } = setup();
        const first = new FakeWindow();
        closeToTray.attachToWindow(first as never);
        closeToTray.attachToWindow(new FakeWindow() as never);
        // The end of the window before takes nothing from the live one.
        first.emit('closed');

        expect(createTray).toHaveBeenCalledTimes(1);
        expect(tray.destroy).not.toHaveBeenCalled();
    });

    it('never holds Windows back when the session ends', () => {
        const { closeToTray, win } = setup();
        closeToTray.attachToWindow(win as never);
        const preventDefault = jest.fn();

        win.emit('query-session-end', { preventDefault });
        win.emit('session-end', {});
        win.close();

        expect(preventDefault).not.toHaveBeenCalled();
        expect(win.destroyed).toBe(true);
    });

    // 3R-ICONE-FIN-SESSION-ANNULEE-CROIX-QUITTE-F5: Windows asks, the user
    // cancels the shutdown, and Electron says nothing of it.
    it('still hides after a shutdown Windows asked for was cancelled', () => {
        const { closeToTray, win } = setup();
        closeToTray.attachToWindow(win as never);

        win.emit('query-session-end', { preventDefault: jest.fn() });
        win.close();

        expect(win.destroyed).toBe(false);
        expect(win.hide).toHaveBeenCalledTimes(1);
        expect(win.sent).toEqual([WINDOW_HIDDEN_TO_TRAY]);
    });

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

    // 3R-FERMETURE-INTERROMPUE-2E-SANS-ATTENTE-F5: « Quitter », held for the
    // film's last second, then Aurora opened again before it ended.
    describe('with a held quit dropped by Aurora opened again', () => {
        /**
         * Electron's quit: 'before-quit', then each window closes — one that
         * refuses cancels it —, then 'will-quit', and the process ends unless
         * that event was prevented.
         */
        function reopenedDuringAQuit() {
            // `never`: the guard, the tray and the held quit each type
            // their own listener.
            type AppListener = (event: never) => void;
            const listeners = new Map<string, AppListener[]>();
            const windows = new Set<FakeWindow>();
            const created: ((win: FakeWindow) => void)[] = [];
            const state = { ended: false };
            const emit = (name: string, event?: unknown) =>
                (listeners.get(name) ?? []).forEach((listener) =>
                    listener(event as never)
                );
            const electronApp = {
                on: (name: string, listener: AppListener) =>
                    listeners.set(name, [
                        ...(listeners.get(name) ?? []),
                        listener,
                    ]),
                quit: jest.fn(() => {
                    emit('before-quit');
                    for (const win of [...windows]) {
                        win.close();
                        if (!win.destroyed) return;
                    }
                    let prevented = false;
                    emit('will-quit', {
                        preventDefault: () => {
                            prevented = true;
                        },
                    });
                    state.ended = !prevented;
                }),
            };
            const open = () => {
                const win = new FakeWindow();
                win.on('closed', () => windows.delete(win));
                windows.add(win);
                created.forEach((listener) => listener(win));
                return win;
            };
            let lastSecond!: () => void;
            const beforeQuit = jest.fn(
                () => new Promise<void>((done) => (lastSecond = done))
            );
            const tearDown = jest.fn();
            // What stands near the clock: each icon's last text.
            const icons = new Map<CloseToTrayIcon, string>();
            const createTray = () => {
                const tray: CloseToTrayIcon = {
                    setImage: jest.fn(),
                    setToolTip: (text) => void icons.set(tray, text),
                    setContextMenu: jest.fn(),
                    on: jest.fn(),
                    destroy: () => void icons.delete(tray),
                };
                return tray;
            };
            const nearClock = () => [...icons.values()];

            // main.ts order: the guard, the tray, then the held quit.
            const guard = new WindowCloseGuard(electronApp);
            guard.trackQuitLifecycle();
            created.push((win) => guard.attachToWindow(win as never));
            const closeToTray = new CloseToTray(electronApp, {
                createTray,
                picture: () => 'aurora.ico',
                buildMenu: (items) => items,
                labels: () => FRENCH,
            });
            closeToTray.trackQuitLifecycle();
            created.push((win) => closeToTray.attachToWindow(win as never));
            holdQuitUntilSettled(electronApp, {
                beforeQuit,
                tearDown,
                onWindowCreated: (listener) => created.push(() => listener()),
            });

            const first = open();
            closeToTray.showDownloads({ value: 0.5, mode: 'paused' });
            electronApp.quit();
            const duringTheWait = nearClock();
            const reopened = open();
            return {
                nearClock,
                duringTheWait,
                electronApp,
                guard,
                first,
                reopened,
                state,
                tearDown,
                beforeQuit,
                endWait: async () => {
                    lastSecond();
                    // The wait's reaction, then the task the quit starts in.
                    for (let task = 0; task < 2; task++)
                        await new Promise<void>((done) => setImmediate(done));
                },
            };
        }

        it('keeps the reopened window, and its close button hides it', async () => {
            const { first, reopened, state, tearDown, endWait } =
                reopenedDuringAQuit();
            expect(first.destroyed).toBe(true);

            await endWait();
            expect(reopened.destroyed).toBe(false);
            expect(tearDown).not.toHaveBeenCalled();

            reopened.close();

            expect(reopened.destroyed).toBe(false);
            expect(reopened.hide).toHaveBeenCalledTimes(1);
            expect(reopened.sent).toEqual([WINDOW_HIDDEN_TO_TRAY]);
            expect(state.ended).toBe(false);
        });

        // Hugo, 29 Dec 2026, #3212: « il ferme la page mais pas completement
        // l'app ducoup je dois refaire clique droit ferme aurora ».
        it('takes its icon away with the window, and brings it back with the next', async () => {
            const { electronApp, nearClock, duringTheWait, state, endWait } =
                reopenedDuringAQuit();

            expect(duringTheWait).toEqual([]);
            // The download still paused, said by the new icon too.
            expect(nearClock()).toEqual([
                'Aurora — Téléchargement en pause\u00a0: 50\u00a0%',
            ]);

            await endWait();
            electronApp.quit();
            expect(state.ended).toBe(false);
            expect(nearClock()).toEqual([]);
        });

        it('still asks about unsaved settings, as a close and not a quit', async () => {
            const { electronApp, guard, reopened, endWait } =
                reopenedDuringAQuit();
            await endWait();
            guard.setGuardActive(true);

            reopened.close();
            expect(reopened.sent).toEqual([WINDOW_CLOSE_REQUESTED]);
            guard.confirmClose();

            expect(electronApp.quit).toHaveBeenCalledTimes(1);
            expect(reopened.destroyed).toBe(false);
            expect(reopened.hide).toHaveBeenCalledTimes(1);
        });

        it('waits again for the last second at its next quit', async () => {
            const {
                electronApp,
                reopened,
                state,
                tearDown,
                beforeQuit,
                endWait,
            } = reopenedDuringAQuit();
            await endWait();

            electronApp.quit();

            expect(reopened.destroyed).toBe(true);
            expect(beforeQuit).toHaveBeenCalledTimes(2);
            expect(tearDown).not.toHaveBeenCalled();
            expect(state.ended).toBe(false);

            await endWait();
            expect(tearDown).toHaveBeenCalledTimes(1);
            expect(state.ended).toBe(true);
        });
    });

    // Idea 31: « Le film se met en pause quand tu verrouilles le PC ».
    it('pauses playback when the PC locks or goes to sleep, the window left as it is', () => {
        const heard: Record<string, Listener> = {};
        (powerMonitor.on as jest.Mock).mockImplementation(
            (event: string, listener: Listener) => {
                heard[event] = listener;
            }
        );
        const win = new FakeWindow();
        const created: ((win: never) => void)[] = [];
        bootstrapCloseToTray((listener) => created.push(listener), 'win32');

        // No window yet: nothing to pause.
        heard['lock-screen']();
        created.forEach((listener) => listener(win as never));
        expect(win.sent).toEqual([]);

        heard['lock-screen']();
        expect(win.sent).toEqual([WINDOW_HIDDEN_TO_TRAY]);
        heard['suspend']();
        expect(win.sent).toEqual([
            WINDOW_HIDDEN_TO_TRAY,
            WINDOW_HIDDEN_TO_TRAY,
        ]);
        expect(win.hide).not.toHaveBeenCalled();

        // Back at the PC: the film waits, it does not start by itself.
        expect(Object.keys(heard).sort()).toEqual(['lock-screen', 'suspend']);

        win.destroyed = true;
        heard['lock-screen']();
        expect(win.sent).toHaveLength(2);
    });

    // Hugo, 25 Dec 2026, #2950: « quand un film se dl ou est en pause le logo
    // fait rien », near the clock.
    describe('with downloads', () => {
        const GREEN = '5ec522ff';
        const YELLOW = '15ccfaff';
        const RED = '4444efff';
        const LOGO = '01020304';

        /** The icon near the clock of a started Aurora, screen at `scale`. */
        function nearClock(scale: number) {
            jest.mocked(screen.getPrimaryDisplay).mockReturnValue({
                scaleFactor: scale,
            } as never);
            const picture = (size: number) => ({
                isEmpty: () => false,
                resize: ({ width }: { width: number }) => picture(width),
                toBitmap: () => Buffer.from(LOGO.repeat(size * size), 'hex'),
            });
            jest.mocked(nativeImage.createFromPath).mockImplementation(
                (file) =>
                    picture(Number(/icon-(\d+)\.png$/.exec(file)?.[1])) as never
            );
            jest.mocked(nativeImage.createFromBitmap).mockImplementation(
                (pixels, size) => ({ pixels, ...size }) as never
            );
            jest.mocked(Tray).mockClear();
            const created: ((win: never) => void)[] = [];
            bootstrapCloseToTray((listener) => created.push(listener), 'win32');
            created.forEach((listener) => listener(new FakeWindow() as never));
            const tray = jest.mocked(Tray).mock.results[0].value;
            return {
                plain: jest.mocked(Tray).mock.calls[0][0],
                /** Its text, and its rows: runs of a same colour. */
                shows: (downloads: IconProgress | null) => {
                    showDownloadsNearClock(downloads);
                    const text = tray.setToolTip.mock.lastCall[0];
                    const image = tray.setImage.mock.lastCall[0];
                    if (typeof image === 'string') return { text, image };
                    const pixels: string[] =
                        image.pixels.toString('hex').match(/.{8}/g) ?? [];
                    const rows = Array.from({ length: image.height }, (_, y) =>
                        pixels.slice(y * image.width, (y + 1) * image.width)
                    );
                    return { text, rows };
                },
            };
        }

        it('fills a bar under the logo, yellow when paused and red when one failed', () => {
            const { plain, shows } = nearClock(1);

            const { text, rows = [] } = shows({ value: 0.5, mode: 'normal' });
            expect(text).toBe('Aurora — Téléchargement\u00a0: 50\u00a0%');
            expect(rows).toHaveLength(16);
            // The logo is whole above, then a dark line, then the bar.
            expect(new Set(rows.slice(0, 12).flat())).toEqual(new Set([LOGO]));
            expect(new Set(rows[12])).toEqual(new Set(['141414ff']));
            for (const row of rows.slice(13)) {
                expect(row.slice(0, 8)).toEqual(Array(8).fill(GREEN));
                expect(row.slice(8)).toEqual(Array(8).fill('21450cff'));
            }

            // Just begun: a first column, and the text tells the truth.
            const begun = shows({ value: 0.01, mode: 'normal' });
            expect(begun.text).toBe('Aurora — Téléchargement\u00a0: 1\u00a0%');
            expect(begun.rows?.[15].slice(0, 2)).toEqual([GREEN, '21450cff']);

            const paused = shows({ value: 0.5, mode: 'paused' });
            expect(paused.text).toBe(
                'Aurora — Téléchargement en pause\u00a0: 50\u00a0%'
            );
            expect(paused.rows?.[15].slice(7, 9)).toEqual([YELLOW, '074758ff']);

            const failed = shows({ value: 1, mode: 'error' });
            expect(failed.text).toBe('Aurora — Un téléchargement a raté');
            expect(failed.rows?.[15]).toEqual(Array(16).fill(RED));

            expect(shows({ value: 1, mode: 'indeterminate' }).text).toBe(
                'Aurora — Téléchargement en cours…'
            );
            expect(shows(null)).toEqual({ text: 'Aurora', image: plain });
        });

        it('is drawn at the size Windows shows it on a bigger screen', () => {
            const { shows } = nearClock(1.5);

            const { rows = [] } = shows({ value: 1, mode: 'normal' });

            expect(nativeImage.createFromPath).toHaveBeenLastCalledWith(
                expect.stringMatching(/icon-32\.png$/)
            );
            expect(rows).toHaveLength(24);
            expect(rows.filter((row) => row[0] === GREEN)).toHaveLength(5);
            expect(rows[23]).toEqual(Array(24).fill(GREEN));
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
        expect(auroraTrayLabels()).toEqual(FRENCH);
        expect(app.getLocale).not.toHaveBeenCalled();
    });

    it('reads its menu in the language given, English otherwise', () => {
        const i18n = resolve(process.cwd(), 'apps/web/src/assets/i18n');
        expect(readTrayLabels(i18n, 'fr-FR')).toEqual(FRENCH);
        expect(readTrayLabels(i18n, 'en-US')).toEqual(ENGLISH);
        expect(readTrayLabels('/nowhere', 'fr')).toEqual(ENGLISH);
    });
});
