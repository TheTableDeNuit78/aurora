/**
 * 4b-1 b — the PC's mini out of the app (`notes/maquettes-validees/mini.html`,
 * frame 2: « quand on réduit Aurora ou qu'on passe à une autre fenêtre, le
 * mini sort de l'app et flotte au-dessus de Windows »).
 *
 * The renderer opens it with `window.open('about:blank',
 * MINI_FLOAT_FRAME_NAME)` and draws it itself: Aurora's `<video>` goes on
 * playing, hidden, and is copied into the little window's canvas at each of
 * its frames — nothing reloads the stream (a provider grants one connection;
 * the probe of 16 Dec 2026 saw the same second in both windows,
 * `notes/fenetre-5-travail/4b-1/PLAN.md`). Electron 43 has no Document
 * Picture-in-Picture (electron/electron#39633), and the video's own PiP has
 * none of the mockup's buttons.
 *
 * The main process lets that one window through (that name and about:blank,
 * nothing else), places it at the bottom right of Aurora's screen, shows it
 * without taking the focus from the application the user went to, keeps its
 * place for the rest of the session (no data kept: mini.html:159), holds its
 * pin, and closes it with Aurora.
 *
 * Idea 2 (Hugo, 22 Dec 2026: « tu tires un coin du petit lecteur pour
 * l'agrandir, et il garde sa taille »): its edges pull it bigger, the picture
 * alone growing, whole; the width is kept for the next times.
 */
import {
    MINI_FLOAT_CHROME,
    MINI_FLOAT_FRAME_NAME,
    MINI_FLOAT_HEIGHT,
    MINI_FLOAT_WIDTH,
    WINDOW_MINI_FLOAT_POINTER,
} from '@iptvnator/shared/interfaces/ipc-commands';
import type {
    BrowserWindowConstructorOptions,
    Rectangle,
    WindowOpenHandlerResponse,
} from 'electron';

/** The size the renderer draws (`ipc-commands.ts`, one source). */
export { MINI_FLOAT_HEIGHT, MINI_FLOAT_WIDTH };
/** mini.html:154 — 24 px from the right edge and above the taskbar. */
export const MINI_FLOAT_MARGIN = 24;
/** mini.html:172 — the picture's own shape, inside the border: 398 × 220. */
const PICTURE_SHAPE =
    (MINI_FLOAT_HEIGHT - MINI_FLOAT_CHROME) / (MINI_FLOAT_WIDTH - 2);
/** The edges whose pull sets the width, the height following (Chromium's). */
const WIDTH_EDGES = new Set(['left', 'right', 'top-left', 'bottom-left']);
/** Windows' message: the mouse moves where the window is dragged by. */
export const WM_NCMOUSEMOVE = 0x00a0;
/** While the mouse is over it, whether it still is, this often. */
export const MINI_FLOAT_POINTER_MS = 200;

/** What the open handler is asked (Electron's `HandlerDetails`, narrowed). */
export interface MiniFloatOpenDetails {
    readonly url: string;
    readonly frameName: string;
}

/** Where the little window may go: Aurora's screen, and every screen. */
export interface MiniFloatScreens {
    /** The work area (without the taskbar) of the screen Aurora is on. */
    readonly home: Rectangle;
    readonly areas: readonly Rectangle[];
    /** The width the user gave it, if ever. */
    readonly width?: number;
}

/** What Aurora does for it: its width kept, the mouse's place on the screens. */
export interface MiniFloatDesk {
    keepWidth(width: number): void;
    pointer(): { readonly x: number; readonly y: number };
}

/** The little window, as far as this module touches it. */
export interface MiniFloatWindow {
    isDestroyed(): boolean;
    showInactive(): void;
    setAlwaysOnTop(flag: boolean): void;
    isAlwaysOnTop(): boolean;
    getBounds(): Rectangle;
    setBounds(bounds: Rectangle): void;
    setAspectRatio(ratio: number): void;
    close(): void;
    /** On Windows only. */
    hookWindowMessage?(message: number, callback: () => void): void;
    on(event: 'moved', listener: () => void): unknown;
    on(event: 'resized', listener: () => void): unknown;
    on(event: 'closed', listener: () => void): unknown;
    on(
        event: 'will-resize',
        listener: (
            event: unknown,
            next: Rectangle,
            details: { edge: string }
        ) => void
    ): unknown;
}

/** Aurora's window, as far as this module touches it. */
export interface MiniFloatOwner {
    readonly webContents: {
        isDestroyed(): boolean;
        send(channel: string, over: boolean): void;
        on(
            event: 'did-create-window',
            listener: (
                child: MiniFloatWindow,
                details: { frameName: string }
            ) => void
        ): unknown;
        on(
            event: 'did-start-navigation',
            listener: (details: {
                isMainFrame: boolean;
                isSameDocument: boolean;
            }) => void
        ): unknown;
    };
    on(event: 'closed', listener: () => void): unknown;
}

/** The little window of each Aurora window (its WebContents). */
const floats = new WeakMap<object, MiniFloatWindow>();
/** Where the user last left it, this session (mini.html:159: no data kept). */
let kept: Rectangle | null = null;

function inside(rect: Rectangle, area: Rectangle): boolean {
    return (
        rect.x >= area.x &&
        rect.y >= area.y &&
        rect.x + rect.width <= area.x + area.width &&
        rect.y + rect.height <= area.y + area.height
    );
}

/** The height that shows the picture whole, for this width; and back. */
function heightFor(width: number): number {
    return Math.round((width - 2) * PICTURE_SHAPE) + MINI_FLOAT_CHROME;
}
function widthFor(height: number): number {
    return Math.round((height - MINI_FLOAT_CHROME) / PICTURE_SHAPE) + 2;
}

/**
 * Its size on this screen: the width the user gave it, never under the
 * mock-up's nor over what the screen holds, 24 px from its edges.
 */
export function miniFloatSize(
    width: number | undefined,
    area: Rectangle
): { width: number; height: number } {
    const widest = Math.min(
        area.width - 2 * MINI_FLOAT_MARGIN,
        widthFor(area.height - 2 * MINI_FLOAT_MARGIN)
    );
    const asked = Number.isFinite(width) ? Number(width) : MINI_FLOAT_WIDTH;
    const fitted = Math.max(
        MINI_FLOAT_WIDTH,
        Math.round(Math.min(asked, widest))
    );
    return { width: fitted, height: heightFor(fitted) };
}

/**
 * Its place: where the user left it if that still lies whole on a screen,
 * otherwise the bottom right of Aurora's screen, 24 px from the edges.
 */
export function miniFloatBounds(
    screens: MiniFloatScreens,
    last: Rectangle | null = kept
): Rectangle {
    if (last) {
        for (const area of screens.areas) {
            const size = miniFloatSize(screens.width, area);
            const rect = { x: last.x, y: last.y, ...size };
            if (inside(rect, area)) {
                return rect;
            }
        }
    }
    const { home } = screens;
    const size = miniFloatSize(screens.width, home);
    return {
        x: Math.round(home.x + home.width - size.width - MINI_FLOAT_MARGIN),
        y: Math.round(home.y + home.height - size.height - MINI_FLOAT_MARGIN),
        ...size,
    };
}

/**
 * The shape Windows must hold at this step of a pull (`will-resize`): the
 * picture keeps its own while the top and the row keep their height, so no
 * one shape does for every size. `next` counts the borders Windows does not
 * draw (left, right, bottom), `now` does not: the side that stays gives them.
 */
export function miniFloatShape(
    now: Rectangle,
    next: Rectangle,
    edge: string
): number {
    const border = Math.max(
        0,
        edge.endsWith('left')
            ? next.x + next.width - now.x - now.width
            : now.x - next.x
    );
    let width = Math.max(MINI_FLOAT_WIDTH, next.width - 2 * border);
    let height = heightFor(width);
    if (!WIDTH_EDGES.has(edge)) {
        height = Math.max(MINI_FLOAT_HEIGHT, next.height - border);
        width = widthFor(height);
    }
    return (width + 2 * border) / (height + border);
}

/**
 * The little window: no frame (the renderer draws its top: « Aurora », the
 * pin, ✕), over the other windows, out of the taskbar (the mockup's taskbar
 * shows Aurora alone), never under the mock-up's size, never maximised, hidden
 * until placed — then shown without the focus (`attachMiniFloat`). Its frames
 * go on while Aurora is reduced (`backgroundThrottling: false`): they draw the
 * picture.
 * Windows 11 rounds its corners and draws its shadow (`roundedCorners`).
 */
export function miniFloatWindowOptions(
    bounds: Rectangle
): BrowserWindowConstructorOptions {
    return {
        ...bounds,
        frame: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        resizable: true,
        minWidth: MINI_FLOAT_WIDTH,
        minHeight: MINI_FLOAT_HEIGHT,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        show: false,
        title: 'Aurora',
        backgroundColor: '#131318',
        webPreferences: { backgroundThrottling: false },
    };
}

/**
 * Aurora's `window.open` handler, first: the mini's own window (its name AND
 * about:blank, never a page) is allowed; anything else → null, handled as
 * before (denied, a link to the browser).
 */
export function miniFloatOpenResponse(
    details: MiniFloatOpenDetails,
    screens: () => MiniFloatScreens
): WindowOpenHandlerResponse | null {
    if (
        details.frameName !== MINI_FLOAT_FRAME_NAME ||
        details.url !== 'about:blank'
    ) {
        return null;
    }
    return {
        action: 'allow',
        overrideBrowserWindowOptions: miniFloatWindowOptions(
            miniFloatBounds(screens())
        ),
    };
}

/**
 * Pulled by an edge: the picture whole at each step, then the exact size once
 * let go (Windows rounds each step), its width kept for the next times.
 */
function followSize(child: MiniFloatWindow, desk: MiniFloatDesk): void {
    child.on('will-resize', (_event, next, { edge }) =>
        child.setAspectRatio(miniFloatShape(child.getBounds(), next, edge))
    );
    child.on('resized', () => {
        if (child.isDestroyed()) {
            return;
        }
        const now = child.getBounds();
        kept = { ...now, height: heightFor(now.width) };
        if (kept.height !== now.height) {
            child.setBounds(kept);
        }
        desk.keepWidth(kept.width);
    });
}

/**
 * Tells Aurora's page when the mouse is over the little window, for the
 * buttons on its picture. Its own page never sees it there: the picture is
 * what the window is dragged by, and Windows keeps that mouse for itself.
 * Nothing runs while the mouse is elsewhere.
 */
function followPointer(
    contents: MiniFloatOwner['webContents'],
    child: MiniFloatWindow,
    desk: MiniFloatDesk
): void {
    let watch: ReturnType<typeof setInterval> | null = null;
    // Windows also sends its message from the borders it does not draw.
    const over = (): boolean =>
        !child.isDestroyed() &&
        inside({ ...desk.pointer(), width: 1, height: 1 }, child.getBounds());
    const stop = (): void => {
        if (watch) {
            clearInterval(watch);
            watch = null;
        }
    };
    child.hookWindowMessage?.(WM_NCMOUSEMOVE, () => {
        if (watch || !over()) {
            return;
        }
        contents.send(WINDOW_MINI_FLOAT_POINTER, true);
        watch = setInterval(() => {
            if (over()) {
                return;
            }
            stop();
            if (!contents.isDestroyed()) {
                contents.send(WINDOW_MINI_FLOAT_POINTER, false);
            }
        }, MINI_FLOAT_POINTER_MS);
    });
    child.on('closed', stop);
}

/**
 * Follows the little windows Aurora opens: shown without the focus (the
 * application the user went to keeps it), its place kept when moved and its
 * width when resized, closed with Aurora and with a reload of its page (the
 * renderer that drew it is gone).
 */
export function attachMiniFloat(
    owner: MiniFloatOwner,
    desk: MiniFloatDesk
): void {
    const contents = owner.webContents;
    const closeFloat = (): void => {
        const float = floats.get(contents);
        floats.delete(contents);
        if (float && !float.isDestroyed()) {
            float.close();
        }
    };
    contents.on('did-create-window', (child, details) => {
        if (details.frameName !== MINI_FLOAT_FRAME_NAME) {
            return;
        }
        const before = floats.get(contents);
        if (before && before !== child && !before.isDestroyed()) {
            before.close();
        }
        floats.set(contents, child);
        child.on('moved', () => {
            if (!child.isDestroyed()) {
                kept = child.getBounds();
            }
        });
        child.on('closed', () => {
            if (floats.get(contents) === child) {
                floats.delete(contents);
            }
        });
        followSize(child, desk);
        followPointer(contents, child, desk);
        child.showInactive();
    });
    contents.on('did-start-navigation', (details) => {
        if (details.isMainFrame && !details.isSameDocument) {
            closeFloat();
        }
    });
    owner.on('closed', closeFloat);
}

/**
 * The pin (mini.html:171, « Toujours au-dessus »): the little window of the
 * sender kept over the other windows, or let go behind them. Answers the
 * state it is in; `false` without one.
 */
export function setMiniFloatOnTop(sender: object, onTop: boolean): boolean {
    const float = floats.get(sender);
    if (!float || float.isDestroyed()) {
        return false;
    }
    float.setAlwaysOnTop(onTop);
    return float.isAlwaysOnTop();
}

/** For the tests: forget the place kept this session. */
export function resetMiniFloatPlace(): void {
    kept = null;
}
