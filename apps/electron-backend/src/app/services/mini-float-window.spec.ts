import {
    MINI_FLOAT_HEIGHT,
    MINI_FLOAT_POINTER_MS,
    MINI_FLOAT_WIDTH,
    WM_NCMOUSEMOVE,
    attachMiniFloat,
    miniFloatBounds,
    miniFloatOpenResponse,
    miniFloatShape,
    miniFloatWindowOptions,
    resetMiniFloatPlace,
    setMiniFloatOnTop,
} from './mini-float-window';

/** A 1920 × 1080 screen whose taskbar takes 48 px at the bottom. */
const SCREEN = { x: 0, y: 0, width: 1920, height: 1032 };
const LEFT_SCREEN = { x: -1280, y: 0, width: 1280, height: 984 };
const screens = { home: SCREEN, areas: [SCREEN, LEFT_SCREEN] };

function fakeOwner() {
    const contents = new Map<string, (...args: unknown[]) => void>();
    const own = new Map<string, () => void>();
    const desk = {
        keepWidth: jest.fn(),
        pointer: jest.fn(() => ({ x: 0, y: 0 })),
    };
    const send = jest.fn();
    const owner = {
        webContents: {
            isDestroyed: () => false,
            send,
            on: (event: string, listener: (...args: unknown[]) => void) =>
                contents.set(event, listener),
        },
        on: (event: string, listener: () => void) => own.set(event, listener),
    };
    attachMiniFloat(owner as never, desk);
    /** What `attachMiniFloat` listens to, or the essay falls. */
    const listener = <T>(found: T | undefined, name: string): T => {
        if (!found) {
            throw new Error(`no ${name} listener`);
        }
        return found;
    };
    return {
        desk,
        send,
        sender: owner.webContents,
        create: (child: unknown, frameName = 'aurora-mini-float') =>
            listener(contents.get('did-create-window'), 'did-create-window')(
                child,
                { frameName }
            ),
        navigate: (isMainFrame: boolean, isSameDocument: boolean) =>
            listener(
                contents.get('did-start-navigation'),
                'did-start-navigation'
            )({ isMainFrame, isSameDocument }),
        closeAurora: () => listener(own.get('closed'), 'closed')(),
    };
}

function fakeFloat(bounds = { x: 1496, y: 692, width: 400, height: 316 }) {
    const listeners = new Map<string, ((...args: unknown[]) => void)[]>();
    const emit = (event: string, ...args: unknown[]) =>
        (listeners.get(event) ?? []).forEach((listener) => listener(...args));
    const hooks = new Map<number, () => void>();
    let onTop = true;
    let destroyed = false;
    const float = {
        bounds,
        isDestroyed: () => destroyed,
        showInactive: jest.fn(),
        setAlwaysOnTop: jest.fn((flag: boolean) => {
            onTop = flag;
        }),
        isAlwaysOnTop: () => onTop,
        getBounds: () => float.bounds,
        setBounds: jest.fn((next: typeof bounds) => {
            float.bounds = next;
        }),
        setAspectRatio: jest.fn(),
        hookWindowMessage: (message: number, callback: () => void) =>
            hooks.set(message, callback),
        close: jest.fn(() => {
            destroyed = true;
            emit('closed');
        }),
        on: (event: string, listener: () => void) =>
            listeners.set(event, [...(listeners.get(event) ?? []), listener]),
        emit,
        /** The mouse moves where the window is dragged by. */
        mouseMoves: () => hooks.get(WM_NCMOUSEMOVE)?.(),
    };
    return float;
}

describe('the mini out of the app (4b-1 b, mini.html frame 2)', () => {
    beforeEach(() => resetMiniFloatPlace());

    it('sits at the bottom right of Aurora’s screen, 24 px from the edges', () => {
        expect(miniFloatBounds(screens)).toEqual({
            x: 1920 - 400 - 24,
            y: 1032 - 316 - 24,
            width: MINI_FLOAT_WIDTH,
            height: MINI_FLOAT_HEIGHT,
        });
        // Aurora on the left screen: there.
        expect(
            miniFloatBounds({ home: LEFT_SCREEN, areas: screens.areas })
        ).toEqual({
            x: -1280 + 1280 - 424,
            y: 984 - 340,
            width: 400,
            height: 316,
        });
    });

    it('goes back where it was left this session, if that lies whole on a screen', () => {
        expect(
            miniFloatBounds(screens, {
                x: -900,
                y: 40,
                width: 410,
                height: 320,
            })
        ).toEqual({ x: -900, y: 40, width: 400, height: 316 });
        // Half off every screen (a screen unplugged): the corner again.
        expect(
            miniFloatBounds(screens, {
                x: 1700,
                y: 40,
                width: 400,
                height: 316,
            })
        ).toEqual(miniFloatBounds(screens, null));
    });

    // Idea 2 (« tu tires un coin du petit lecteur pour l'agrandir, et il
    // garde sa taille »).
    it.each([
        ['the width it was given, its height following', 640, 640, 449],
        ['never wider than its screen holds', 5000, 1608, 984],
        ['never under the mock-up', 120, 400, 316],
    ])('opens at %s', (_, asked, width, height) => {
        expect(miniFloatBounds({ ...screens, width: asked })).toEqual({
            x: 1920 - width - 24,
            y: 1032 - height - 24,
            width,
            height,
        });
    });

    it('goes back where it was left at the width it was given, if it still fits there', () => {
        const left = { x: 40, y: 60, width: 400, height: 316 };
        expect(miniFloatBounds({ ...screens, width: 640 }, left)).toEqual({
            x: 40,
            y: 60,
            width: 640,
            height: 449,
        });
        // Its bottom would leave the screen: the corner again.
        expect(
            miniFloatBounds({ ...screens, width: 640 }, { ...left, y: 700 })
        ).toEqual(miniFloatBounds({ ...screens, width: 640 }, null));
    });

    // Windows counts 8 px it does not draw on the left, the right and the
    // bottom of the rectangle it asks about.
    it.each([
        ['right', { x: 992, y: 500, width: 616, height: 324 }, 600, 427],
        ['left', { x: 792, y: 500, width: 616, height: 324 }, 600, 427],
        ['top-left', { x: 792, y: 400, width: 616, height: 424 }, 600, 427],
        ['bottom', { x: 992, y: 500, width: 416, height: 524 }, 762, 516],
        ['bottom-right', { x: 992, y: 500, width: 700, height: 524 }, 762, 516],
        ['right', { x: 992, y: 500, width: 216, height: 324 }, 400, 316],
        ['top', { x: 992, y: 700, width: 416, height: 124 }, 400, 316],
    ])(
        'pulled by its %s edge, holds the shape that shows the picture whole',
        (edge, next, width, height) => {
            const now = { x: 1000, y: 500, width: 400, height: 316 };
            expect(miniFloatShape(now, next, edge)).toBeCloseTo(
                (width + 16) / (height + 8),
                10
            );
        }
    );

    it('follows the pull step by step, then keeps its exact size for the next time', () => {
        const aurora = fakeOwner();
        const float = fakeFloat({ x: 1000, y: 500, width: 400, height: 316 });
        aurora.create(float);
        float.emit(
            'will-resize',
            {},
            { x: 992, y: 500, width: 616, height: 324 },
            { edge: 'right' }
        );
        expect(float.setAspectRatio).toHaveBeenCalledTimes(1);
        expect(float.setAspectRatio).toHaveBeenCalledWith(616 / 435);
        expect(aurora.desk.keepWidth).not.toHaveBeenCalled();

        // Let go: Windows rounded one pixel away.
        float.bounds = { x: 100, y: 200, width: 640, height: 450 };
        float.emit('resized');
        const exact = { x: 100, y: 200, width: 640, height: 449 };
        expect(float.setBounds.mock.calls).toEqual([[exact]]);
        expect(aurora.desk.keepWidth.mock.calls).toEqual([[640]]);
        expect(miniFloatBounds({ ...screens, width: 640 })).toEqual(exact);

        // Exact already: nothing to put right.
        float.emit('resized');
        expect(float.setBounds).toHaveBeenCalledTimes(1);
    });

    it('tells Aurora’s page when the mouse is over it, and when it leaves', () => {
        jest.useFakeTimers();
        try {
            const aurora = fakeOwner();
            const float = fakeFloat({
                x: 100,
                y: 100,
                width: 400,
                height: 316,
            });
            aurora.create(float);
            const mouse = (x: number, y: number) =>
                aurora.desk.pointer.mockReturnValue({ x, y });
            const told = () => aurora.send.mock.calls;

            // On a border Windows does not draw: not over it.
            mouse(96, 200);
            float.mouseMoves();
            expect(told()).toEqual([]);

            mouse(300, 200);
            float.mouseMoves();
            float.mouseMoves();
            expect(told()).toEqual([['WINDOW:MINI_FLOAT_POINTER', true]]);
            jest.advanceTimersByTime(MINI_FLOAT_POINTER_MS * 5);
            expect(told()).toHaveLength(1);

            mouse(900, 200);
            jest.advanceTimersByTime(MINI_FLOAT_POINTER_MS);
            expect(told().slice(1)).toEqual([
                ['WINDOW:MINI_FLOAT_POINTER', false],
            ]);
            // Elsewhere, nothing runs; closed under the mouse, neither.
            expect(jest.getTimerCount()).toBe(0);
            mouse(300, 200);
            float.mouseMoves();
            expect(jest.getTimerCount()).toBe(1);
            float.close();
            expect(jest.getTimerCount()).toBe(0);
        } finally {
            jest.useRealTimers();
        }
    });

    it('is a frameless window over the others, out of the taskbar, shown later', () => {
        const options = miniFloatWindowOptions({
            x: 1,
            y: 2,
            width: 400,
            height: 316,
        });
        expect(options).toEqual(
            expect.objectContaining({
                x: 1,
                y: 2,
                width: 400,
                height: 316,
                frame: false,
                alwaysOnTop: true,
                skipTaskbar: true,
                resizable: true,
                minWidth: 400,
                minHeight: 316,
                minimizable: false,
                maximizable: false,
                fullscreenable: false,
                show: false,
                backgroundColor: '#131318',
            })
        );
        // Its frames draw the picture while Aurora is reduced.
        expect(options.webPreferences).toEqual({ backgroundThrottling: false });
    });

    it('lets through its own window only — that name and about:blank', () => {
        const at = () => screens;
        expect(
            miniFloatOpenResponse(
                { url: 'about:blank', frameName: 'aurora-mini-float' },
                at
            )
        ).toEqual({
            action: 'allow',
            overrideBrowserWindowOptions: expect.objectContaining({
                x: 1496,
                y: 692,
                frame: false,
            }),
        });
        // A page under its name, or about:blank under another: as before.
        expect(
            miniFloatOpenResponse(
                { url: 'https://example.com/', frameName: 'aurora-mini-float' },
                at
            )
        ).toBeNull();
        expect(
            miniFloatOpenResponse({ url: 'about:blank', frameName: '' }, at)
        ).toBeNull();
        expect(
            miniFloatOpenResponse(
                { url: 'https://example.com/', frameName: '_blank' },
                at
            )
        ).toBeNull();
    });

    it('shows without taking the focus, keeps its place when moved, and its pin', () => {
        const aurora = fakeOwner();
        const float = fakeFloat();
        aurora.create(float);
        expect(float.showInactive).toHaveBeenCalledTimes(1);

        float.bounds = { x: 100, y: 200, width: 400, height: 316 };
        float.emit('moved');
        expect(miniFloatBounds(screens)).toEqual({
            x: 100,
            y: 200,
            width: 400,
            height: 316,
        });

        expect(setMiniFloatOnTop(aurora.sender, false)).toBe(false);
        expect(setMiniFloatOnTop(aurora.sender, true)).toBe(true);
        // Closed: nothing left to pin.
        float.close();
        expect(setMiniFloatOnTop(aurora.sender, true)).toBe(false);
        expect(float.setAlwaysOnTop).toHaveBeenCalledTimes(2);
    });

    it('leaves the other windows Aurora opens alone', () => {
        const aurora = fakeOwner();
        const other = fakeFloat();
        aurora.create(other, 'something-else');
        expect(other.showInactive).not.toHaveBeenCalled();
        expect(setMiniFloatOnTop(aurora.sender, true)).toBe(false);
    });

    it('closes with Aurora, with a reload of its page, and when another replaces it', () => {
        const aurora = fakeOwner();
        const first = fakeFloat();
        aurora.create(first);
        const second = fakeFloat();
        aurora.create(second);
        expect(first.close).toHaveBeenCalledTimes(1);
        expect(second.close).not.toHaveBeenCalled();

        // The router's own moves (same document) and a frame inside: kept.
        aurora.navigate(true, true);
        aurora.navigate(false, false);
        expect(second.close).not.toHaveBeenCalled();
        // A reload: the page that drew it is gone.
        aurora.navigate(true, false);
        expect(second.close).toHaveBeenCalledTimes(1);

        const third = fakeFloat();
        aurora.create(third);
        aurora.closeAurora();
        expect(third.close).toHaveBeenCalledTimes(1);
        // Twice: nothing more.
        aurora.closeAurora();
        expect(third.close).toHaveBeenCalledTimes(1);
    });
});
