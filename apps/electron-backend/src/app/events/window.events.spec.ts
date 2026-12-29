import { FULLSCREEN_TRANSITION_TIMEOUT_MS } from '../services/native-fullscreen-transitions';

const mockHandlers = new Map<
    string,
    (event: unknown, ...args: unknown[]) => unknown
>();
const mockFromWebContents = jest.fn();

const mockStoreSet = jest.fn();
const mockApplyNativeThemeMode = jest.fn();

jest.mock('../services/store.service', () => ({
    NATIVE_THEME_MODE: 'NATIVE_THEME_MODE',
    store: { set: (...args: unknown[]) => mockStoreSet(...args) },
}));

jest.mock('../services/native-title-bar', () => ({
    applyNativeThemeMode: (mode: unknown) => mockApplyNativeThemeMode(mode),
    normalizeNativeThemeMode: (mode: unknown) =>
        mode === 'light' || mode === 'system' ? mode : 'dark',
}));

jest.mock('electron', () => ({
    ipcMain: {
        handle: jest.fn(
            (
                channel: string,
                handler: (event: unknown, ...args: unknown[]) => unknown
            ) => {
                mockHandlers.set(channel, handler);
            }
        ),
        on: jest.fn(
            (
                channel: string,
                handler: (event: unknown, ...args: unknown[]) => unknown
            ) => {
                mockHandlers.set(channel, handler);
            }
        ),
    },
    BrowserWindow: {
        fromWebContents: (...args: unknown[]) => mockFromWebContents(...args),
    },
}));

function createFakeWindow(
    initial: {
        maximized?: boolean;
        fullScreen?: boolean;
        /**
         * Windows/Linux flip isFullScreen() inside setFullScreen(); macOS
         * animates and reports the old value until the transition lands,
         * which the test then signals through `emit`.
         */
        asyncFullScreen?: boolean;
    } = {}
) {
    const state = {
        maximized: initial.maximized ?? false,
        fullScreen: initial.fullScreen ?? false,
    };
    const listeners = new Map<string, Set<() => void>>();

    return {
        state,
        isDestroyed: jest.fn(() => false),
        isMaximized: jest.fn(() => state.maximized),
        isFullScreen: jest.fn(() => state.fullScreen),
        minimize: jest.fn(),
        maximize: jest.fn(() => {
            state.maximized = true;
        }),
        unmaximize: jest.fn(() => {
            state.maximized = false;
        }),
        setFullScreen: jest.fn((fullScreen: boolean) => {
            if (!initial.asyncFullScreen) {
                state.fullScreen = fullScreen;
            }
        }),
        on: jest.fn((event: string, listener: () => void) => {
            listeners.set(
                event,
                (listeners.get(event) ?? new Set()).add(listener)
            );
        }),
        off: jest.fn((event: string, listener: () => void) => {
            listeners.get(event)?.delete(listener);
        }),
        emit(event: string): void {
            for (const listener of [...(listeners.get(event) ?? [])]) {
                listener();
            }
        },
        close: jest.fn(),
    };
}

const fakeEvent = { sender: {} };

/** The handler of `channel` (4b-1 b's essays), or the essay falls. */
function handlerOf(channel: string) {
    const handler = mockHandlers.get(channel);
    if (!handler) {
        throw new Error(`no handler for ${channel}`);
    }
    return handler;
}

describe('WindowEvents', () => {
    beforeAll(async () => {
        await import('./window.events');
    });

    beforeEach(() => {
        mockFromWebContents.mockReset();
    });

    // Windows draws the window's buttons (C50 A) and the PC app is built for
    // it alone (C571 A): no channel minimizes, maximizes or closes the window.
    it('answers the window channels the app uses, and no other', () => {
        expect([...mockHandlers.keys()].sort()).toEqual([
            'WINDOW:FOCUS_APP',
            'WINDOW:MINI_FLOAT_ON_TOP',
            'WINDOW:PHOTOGRAPH_PICTURE',
            'WINDOW:SET_NATIVE_THEME',
            'WINDOW:TOGGLE_FULLSCREEN',
        ]);
    });

    // 4b-1 b — « Ouvrir Aurora » of the mini out of the app.
    it('brings a reduced sender window back to the front', () => {
        const win = {
            ...createFakeWindow(),
            isMinimized: jest.fn(() => true),
            isVisible: jest.fn(() => true),
            restore: jest.fn(),
            show: jest.fn(),
            focus: jest.fn(),
        };
        mockFromWebContents.mockReturnValue(win);

        const focusApp = handlerOf('WINDOW:FOCUS_APP');
        focusApp(fakeEvent);

        expect(win.restore).toHaveBeenCalledTimes(1);
        expect(win.show).not.toHaveBeenCalled();
        expect(win.focus).toHaveBeenCalledTimes(1);

        // A window already gone: nothing.
        mockFromWebContents.mockReturnValue(null);
        expect(() => focusApp(fakeEvent)).not.toThrow();
    });

    // 4b-1 b — the pin of the mini out of the app: the sender's own little
    // window only, never another's.
    it('pins and unpins the sender’s little window, and only it', async () => {
        const { attachMiniFloat } =
            await import('../services/mini-float-window');
        const handlers = new Map<string, (...args: unknown[]) => void>();
        const sender = {
            on: (event: string, listener: (...args: unknown[]) => void) =>
                handlers.set(event, listener),
        };
        attachMiniFloat(
            {
                webContents: sender,
                on: jest.fn(),
            } as never,
            { keepWidth: jest.fn(), pointer: () => ({ x: 0, y: 0 }) }
        );
        let onTop = true;
        const float = {
            isDestroyed: () => false,
            showInactive: jest.fn(),
            setAlwaysOnTop: jest.fn((flag: boolean) => {
                onTop = flag;
            }),
            isAlwaysOnTop: () => onTop,
            getBounds: () => ({ x: 0, y: 0, width: 400, height: 316 }),
            close: jest.fn(),
            on: jest.fn(),
        };
        const created = handlers.get('did-create-window');
        expect(created).toBeDefined();
        created?.(float, { frameName: 'aurora-mini-float' });

        const pin = handlerOf('WINDOW:MINI_FLOAT_ON_TOP');
        expect(pin({ sender }, false)).toBe(false);
        expect(pin({ sender }, true)).toBe(true);
        // Anything but true lets it go behind.
        expect(pin({ sender }, 'yes')).toBe(false);
        expect(float.setAlwaysOnTop.mock.calls).toEqual([
            [false],
            [true],
            [false],
        ]);
        // Another window has no little window: nothing moves.
        expect(pin({ sender: {} }, true)).toBe(false);
        expect(float.setAlwaysOnTop).toHaveBeenCalledTimes(3);
    });

    // Idea 3 (Hugo, 22 Dec 2026 at 17:40): the player measures the black bars
    // of a film it may show but not read, on a photo of the calling page.
    describe('the photo of a film’s picture (idea 3)', () => {
        const photographed = (
            window: { width: number; height: number },
            bytes?: number
        ) => {
            const resize = jest.fn(
                (size: { width: number; height: number }) => ({
                    toBitmap: () =>
                        Buffer.alloc(bytes ?? size.width * size.height * 4),
                })
            );
            const crop = jest.fn(() => ({ resize }));
            const capturePage = jest
                .fn()
                .mockResolvedValue({ getSize: () => window, crop });
            return { sender: { capturePage }, capturePage, crop, resize };
        };
        const PLACE = { left: 0, top: 0.05, right: 1, bottom: 0.95 };

        it('is the place asked in the page that asks, no wider than 960', async () => {
            const page = photographed({ width: 1920, height: 1200 });
            const still = await handlerOf('WINDOW:PHOTOGRAPH_PICTURE')(
                { sender: page.sender },
                PLACE
            );
            expect(page.crop.mock.calls).toEqual([
                [{ x: 0, y: 60, width: 1920, height: 1080 }],
            ]);
            expect(page.resize.mock.calls).toEqual([
                [{ width: 960, height: 540 }],
            ]);
            expect(still).toMatchObject({ width: 960, height: 540 });
            expect((still as { data: Buffer }).data).toHaveLength(
                960 * 540 * 4
            );

            // A small window: as it is, never enlarged.
            const small = photographed({ width: 800, height: 500 });
            expect(
                await handlerOf('WINDOW:PHOTOGRAPH_PICTURE')(
                    { sender: small.sender },
                    PLACE
                )
            ).toMatchObject({ width: 800, height: 450 });
        });

        it.each([
            ['nothing', undefined],
            ['words', { ...PLACE, left: '0' }],
            ['no number', { ...PLACE, top: NaN }],
            ['out of the window', { ...PLACE, right: 1.5 }],
            ['upside down', { ...PLACE, top: 0.95, bottom: 0.05 }],
            ['no width', { ...PLACE, left: 1 }],
        ])('photographs no such place: %s', async (_name, place) => {
            const page = photographed({ width: 1920, height: 1200 });
            expect(
                await handlerOf('WINDOW:PHOTOGRAPH_PICTURE')(
                    { sender: page.sender },
                    place
                )
            ).toBeNull();
            expect(page.capturePage).not.toHaveBeenCalled();
        });

        it('has none of a window without a picture, nor of half a photo', async () => {
            for (const page of [
                photographed({ width: 0, height: 0 }),
                photographed({ width: 1920, height: 1200 }, 12),
            ]) {
                expect(
                    await handlerOf('WINDOW:PHOTOGRAPH_PICTURE')(
                        { sender: page.sender },
                        PLACE
                    )
                ).toBeNull();
            }
        });
    });

    // Hugo's choice C50 A (17 Nov 2026 at 17:40): Windows' own title bar
    // follows the theme, and keeps it for the next start.
    it('gives the theme mode to Windows’ title bar and keeps it, nowhere else', () => {
        mockStoreSet.mockReset();
        mockApplyNativeThemeMode.mockReset().mockReturnValue(true);

        mockHandlers.get('WINDOW:SET_NATIVE_THEME')!(fakeEvent, 'light');
        mockHandlers.get('WINDOW:SET_NATIVE_THEME')!(fakeEvent, 'bogus');

        expect(mockApplyNativeThemeMode.mock.calls).toEqual([
            ['light'],
            ['bogus'],
        ]);
        expect(mockStoreSet.mock.calls).toEqual([
            ['NATIVE_THEME_MODE', 'light'],
            ['NATIVE_THEME_MODE', 'dark'],
        ]);

        // macOS and Linux: nothing applied, nothing kept.
        mockStoreSet.mockReset();
        mockApplyNativeThemeMode.mockReturnValue(false);
        mockHandlers.get('WINDOW:SET_NATIVE_THEME')!(fakeEvent, 'light');
        expect(mockStoreSet).not.toHaveBeenCalled();
    });

    it('enters fullscreen from a windowed state and reports the requested state', () => {
        const win = createFakeWindow({ maximized: true, fullScreen: false });
        mockFromWebContents.mockReturnValue(win);

        const result = mockHandlers.get('WINDOW:TOGGLE_FULLSCREEN')!(fakeEvent);

        expect(win.setFullScreen).toHaveBeenCalledWith(true);
        expect(result).toEqual({ isMaximized: true, isFullScreen: true });
    });

    it('leaves fullscreen and reports the requested state', () => {
        const win = createFakeWindow({ fullScreen: true });
        mockFromWebContents.mockReturnValue(win);

        const result = mockHandlers.get('WINDOW:TOGGLE_FULLSCREEN')!(fakeEvent);

        expect(win.setFullScreen).toHaveBeenCalledWith(false);
        expect(result).toEqual({ isMaximized: false, isFullScreen: false });
    });

    it('keeps toggle parity when a second press arrives before the transition lands', () => {
        const win = createFakeWindow({ asyncFullScreen: true });
        mockFromWebContents.mockReturnValue(win);
        const toggle = mockHandlers.get('WINDOW:TOGGLE_FULLSCREEN')!;

        toggle(fakeEvent);
        // Still animating: the window reports the old state.
        expect(win.isFullScreen()).toBe(false);

        const second = toggle(fakeEvent);

        // Decided against the pending target, not the stale getter.
        expect(win.setFullScreen.mock.calls).toEqual([[true], [false]]);
        expect(second).toEqual({ isMaximized: false, isFullScreen: false });

        // The first transition lands on the other state: the exit is still
        // queued on the platform, so the record stays and nothing is
        // re-issued — the tracker never requests on its own.
        win.state.fullScreen = true;
        win.emit('enter-full-screen');
        expect(win.setFullScreen).toHaveBeenCalledTimes(2);

        win.state.fullScreen = false;
        win.emit('leave-full-screen');

        // Back to deciding from the tracked state.
        toggle(fakeEvent);
        expect(win.setFullScreen).toHaveBeenLastCalledWith(true);
    });

    it('stops tracking once the transition reports the requested state', () => {
        const win = createFakeWindow({ asyncFullScreen: true });
        mockFromWebContents.mockReturnValue(win);
        const toggle = mockHandlers.get('WINDOW:TOGGLE_FULLSCREEN')!;

        toggle(fakeEvent);
        win.state.fullScreen = true;
        win.emit('enter-full-screen');
        // Reported the requested state: nothing re-issued.
        expect(win.setFullScreen).toHaveBeenCalledTimes(1);

        toggle(fakeEvent);
        expect(win.setFullScreen).toHaveBeenLastCalledWith(false);
    });

    it('settles against the state the event conveys, not a stale getter, so a press before the getter updates is the exit', () => {
        const win = createFakeWindow({ asyncFullScreen: true });
        mockFromWebContents.mockReturnValue(win);
        const toggle = mockHandlers.get('WINDOW:TOGGLE_FULLSCREEN')!;

        toggle(fakeEvent);
        // Windows: the enter event fires while isFullScreen() still reports
        // the pre-transition false. Read the getter here and the landed
        // enter would not match the requested enter, leaving the record in
        // place to misdirect the next press.
        expect(win.isFullScreen()).toBe(false);
        win.emit('enter-full-screen');
        expect(win.isFullScreen()).toBe(false);

        toggle(fakeEvent);
        expect(win.setFullScreen.mock.calls).toEqual([[true], [false]]);
    });

    it('follows fullscreen changes the app did not request', () => {
        const win = createFakeWindow({ asyncFullScreen: true });
        mockFromWebContents.mockReturnValue(win);
        const toggle = mockHandlers.get('WINDOW:TOGGLE_FULLSCREEN')!;

        // Green button / Ctrl+Cmd+F: only the event tells the tracker.
        toggle(fakeEvent);
        win.state.fullScreen = true;
        win.emit('enter-full-screen');
        win.emit('leave-full-screen');

        toggle(fakeEvent);
        expect(win.setFullScreen).toHaveBeenLastCalledWith(true);
    });

    it('leaves no debt behind when a platform coalesces a burst into one event', () => {
        const win = createFakeWindow({ asyncFullScreen: true });
        mockFromWebContents.mockReturnValue(win);
        const toggle = mockHandlers.get('WINDOW:TOGGLE_FULLSCREEN')!;

        toggle(fakeEvent);
        toggle(fakeEvent);
        toggle(fakeEvent);
        expect(win.setFullScreen.mock.calls).toEqual([[true], [false], [true]]);

        // A single enter is all the platform reports for the whole burst.
        // It lands on the final target, so the record is done — events
        // cannot say which request they belong to, and counting them would
        // leave phantom debt that reverses the user's next action.
        win.emit('enter-full-screen');
        expect(win.setFullScreen).toHaveBeenCalledTimes(3);

        // Green button right after: an unrelated action, honoured as is.
        win.emit('leave-full-screen');
        expect(win.setFullScreen).toHaveBeenCalledTimes(3);

        toggle(fakeEvent);
        expect(win.setFullScreen).toHaveBeenLastCalledWith(true);
    });

    it('self-heals through the timeout if a platform ever drops a queued request', () => {
        const win = createFakeWindow({ asyncFullScreen: true });
        mockFromWebContents.mockReturnValue(win);
        const toggle = mockHandlers.get('WINDOW:TOGGLE_FULLSCREEN')!;
        const now = jest.spyOn(Date, 'now');

        try {
            now.mockReturnValue(1_000);
            toggle(fakeEvent);
            toggle(fakeEvent);
            win.emit('enter-full-screen');
            // The queued exit never happens and nothing is re-issued …
            expect(win.setFullScreen).toHaveBeenCalledTimes(2);

            // … so once the record expires, the event-fed state governs and
            // the next press is the exit the user still wants.
            now.mockReturnValue(1_000 + FULLSCREEN_TRANSITION_TIMEOUT_MS + 1);
            toggle(fakeEvent);
            expect(win.setFullScreen).toHaveBeenLastCalledWith(false);
        } finally {
            now.mockRestore();
        }
    });

    it('honours a native action opposite to a pending target instead of reversing it', () => {
        const win = createFakeWindow({ asyncFullScreen: true });
        mockFromWebContents.mockReturnValue(win);
        const toggle = mockHandlers.get('WINDOW:TOGGLE_FULLSCREEN')!;

        toggle(fakeEvent);
        toggle(fakeEvent);
        expect(win.setFullScreen.mock.calls).toEqual([[true], [false]]);

        // Whatever produced this enter — the first press's transition or
        // the user's own green button — the tracker must not answer it
        // with a request of its own.
        win.emit('enter-full-screen');
        expect(win.setFullScreen).toHaveBeenCalledTimes(2);

        // The exit lands: the record is done, later native actions are
        // simply followed.
        win.emit('leave-full-screen');
        win.emit('enter-full-screen');
        expect(win.setFullScreen).toHaveBeenCalledTimes(2);

        toggle(fakeEvent);
        expect(win.setFullScreen).toHaveBeenLastCalledWith(false);
    });

    it('forgets a request that never reports back after the transition timeout', () => {
        const win = createFakeWindow({ asyncFullScreen: true });
        mockFromWebContents.mockReturnValue(win);
        const toggle = mockHandlers.get('WINDOW:TOGGLE_FULLSCREEN')!;
        const now = jest.spyOn(Date, 'now');

        try {
            now.mockReturnValue(1_000);
            toggle(fakeEvent);
            expect(win.setFullScreen).toHaveBeenLastCalledWith(true);

            // No event ever arrived: the window really is still windowed,
            // so the stale target must not flip this press into an exit.
            now.mockReturnValue(1_000 + FULLSCREEN_TRANSITION_TIMEOUT_MS + 1);
            toggle(fakeEvent);
            expect(win.setFullScreen).toHaveBeenLastCalledWith(true);
        } finally {
            now.mockRestore();
        }
    });

    it('does not revive an expired target when its transition event arrives late', () => {
        const win = createFakeWindow({ asyncFullScreen: true });
        mockFromWebContents.mockReturnValue(win);
        const toggle = mockHandlers.get('WINDOW:TOGGLE_FULLSCREEN')!;
        const now = jest.spyOn(Date, 'now');

        try {
            now.mockReturnValue(1_000);
            toggle(fakeEvent);
            toggle(fakeEvent);
            expect(win.setFullScreen.mock.calls).toEqual([[true], [false]]);

            // The enter lands long after the timeout, on the other state
            // than the expired "windowed" target. Re-issuing it here would
            // resurrect intent the user has long moved past.
            now.mockReturnValue(1_000 + FULLSCREEN_TRANSITION_TIMEOUT_MS + 1);
            win.state.fullScreen = true;
            win.emit('enter-full-screen');
            expect(win.setFullScreen).toHaveBeenCalledTimes(2);

            // The next press is decided from the live state.
            toggle(fakeEvent);
            expect(win.setFullScreen).toHaveBeenLastCalledWith(false);
        } finally {
            now.mockRestore();
        }
    });

    it('keeps deciding against the latest intent through a burst whose events lag behind', () => {
        const win = createFakeWindow({ asyncFullScreen: true });
        mockFromWebContents.mockReturnValue(win);
        const toggle = mockHandlers.get('WINDOW:TOGGLE_FULLSCREEN')!;

        toggle(fakeEvent);
        toggle(fakeEvent);
        // The first enter lands while the exit is still queued.
        win.state.fullScreen = true;
        win.emit('enter-full-screen');

        // A press now is decided against the still-pending exit, so the
        // window is asked back into fullscreen — the user's third intent.
        toggle(fakeEvent);
        expect(win.setFullScreen.mock.calls).toEqual([[true], [false], [true]]);

        // The queued exit lands: not the latest target, record kept.
        win.state.fullScreen = false;
        win.emit('leave-full-screen');
        expect(win.setFullScreen).toHaveBeenCalledTimes(3);

        // The third request lands: record cleared, the next press exits.
        win.state.fullScreen = true;
        win.emit('enter-full-screen');
        toggle(fakeEvent);
        expect(win.setFullScreen).toHaveBeenLastCalledWith(false);
    });

    it('is a safe no-op when the sender has no window', () => {
        mockFromWebContents.mockReturnValue(null);

        expect(
            mockHandlers.get('WINDOW:TOGGLE_FULLSCREEN')!(fakeEvent)
        ).toEqual({
            isMaximized: false,
            isFullScreen: false,
        });
    });

    it('treats a destroyed window like a missing window', () => {
        const win = createFakeWindow();
        win.isDestroyed.mockReturnValue(true);
        mockFromWebContents.mockReturnValue(win);

        mockHandlers.get('WINDOW:TOGGLE_FULLSCREEN')!(fakeEvent);

        expect(win.setFullScreen).not.toHaveBeenCalled();
    });
});
