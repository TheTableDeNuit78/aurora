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
 */
import {
    MINI_FLOAT_FRAME_NAME,
    MINI_FLOAT_HEIGHT,
    MINI_FLOAT_WIDTH,
} from '@iptvnator/shared/interfaces';
import type {
    BrowserWindowConstructorOptions,
    Rectangle,
    WindowOpenHandlerResponse,
} from 'electron';

/** The size the renderer draws (`ipc-commands.ts`, one source). */
export { MINI_FLOAT_HEIGHT, MINI_FLOAT_WIDTH };
/** mini.html:154 — 24 px from the right edge and above the taskbar. */
export const MINI_FLOAT_MARGIN = 24;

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
}

/** The little window, as far as this module touches it. */
export interface MiniFloatWindow {
    isDestroyed(): boolean;
    showInactive(): void;
    setAlwaysOnTop(flag: boolean): void;
    isAlwaysOnTop(): boolean;
    getBounds(): Rectangle;
    close(): void;
    on(event: 'moved', listener: () => void): unknown;
    on(event: 'closed', listener: () => void): unknown;
}

/** Aurora's window, as far as this module touches it. */
export interface MiniFloatOwner {
    readonly webContents: {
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

/**
 * Its place: where the user left it if that still lies whole on a screen,
 * otherwise the bottom right of Aurora's screen, 24 px from the edges.
 */
export function miniFloatBounds(
    screens: MiniFloatScreens,
    last: Rectangle | null = kept
): Rectangle {
    const size = { width: MINI_FLOAT_WIDTH, height: MINI_FLOAT_HEIGHT };
    if (last) {
        const rect = { x: last.x, y: last.y, ...size };
        if (screens.areas.some((area) => inside(rect, area))) {
            return rect;
        }
    }
    const { home } = screens;
    return {
        x: Math.round(
            home.x + home.width - MINI_FLOAT_WIDTH - MINI_FLOAT_MARGIN
        ),
        y: Math.round(
            home.y + home.height - MINI_FLOAT_HEIGHT - MINI_FLOAT_MARGIN
        ),
        ...size,
    };
}

/**
 * The little window: no frame (the renderer draws its top: « Aurora », the
 * pin, ✕), over the other windows, out of the taskbar (the mockup's taskbar
 * shows Aurora alone), neither resized nor maximised, hidden until placed —
 * then shown without the focus (`attachMiniFloat`). Its frames go on while
 * Aurora is reduced (`backgroundThrottling: false`): they draw the picture.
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
        resizable: false,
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
 * Follows the little windows Aurora opens: shown without the focus (the
 * application the user went to keeps it), its place kept when moved, closed
 * with Aurora and with a reload of its page (the renderer that drew it is
 * gone).
 */
export function attachMiniFloat(owner: MiniFloatOwner): void {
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
