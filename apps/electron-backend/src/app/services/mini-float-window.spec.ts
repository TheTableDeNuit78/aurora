import {
    MINI_FLOAT_HEIGHT,
    MINI_FLOAT_WIDTH,
    attachMiniFloat,
    miniFloatBounds,
    miniFloatOpenResponse,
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
    const owner = {
        webContents: {
            on: (event: string, listener: (...args: unknown[]) => void) =>
                contents.set(event, listener),
        },
        on: (event: string, listener: () => void) => own.set(event, listener),
    };
    attachMiniFloat(owner as never);
    /** What `attachMiniFloat` listens to, or the essay falls. */
    const listener = <T>(found: T | undefined, name: string): T => {
        if (!found) {
            throw new Error(`no ${name} listener`);
        }
        return found;
    };
    return {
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
    const listeners = new Map<string, () => void>();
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
        close: jest.fn(() => {
            destroyed = true;
            listeners.get('closed')?.();
        }),
        on: (event: string, listener: () => void) =>
            listeners.set(event, listener),
        emit: (event: string) => listeners.get(event)?.(),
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
                resizable: false,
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
