/**
 * T-TEL-MINI-LECTEUR — where the phone's mini-player sits and how big it is
 * (`notes/maquettes-validees` mini-lecteur: 212 px upright, 240 px turned,
 * 12 px from the right edge and from the top of the bottom bar). Always
 * inside the screen; kept in localStorage between two films.
 */
export interface MiniPlayerBox {
    readonly x: number;
    readonly y: number;
    readonly width: number;
}

export interface MiniViewport {
    readonly width: number;
    readonly height: number;
    /** Top of the app's bottom bar; the screen's bottom when there is none. */
    readonly barTop: number;
}

export const MINI_PLAYER_STORAGE_KEY = 'aurora:mini-lecteur';
export const MINI_PLAYER_MIN_WIDTH = 160;
const GAP = 12;
const UPRIGHT_WIDTH = 212;
const TURNED_WIDTH = 240;

/** The picture stays 16/9 at every size. */
export function miniHeight(width: number): number {
    return (width * 9) / 16;
}

function within(value: number, low: number, high: number): number {
    return Math.min(Math.max(low, high), Math.max(low, value));
}

function turned(viewport: MiniViewport): boolean {
    return viewport.width > viewport.height;
}

/** Upright: the whole width. Turned: nearly the whole screen. */
export function maxMiniWidth(viewport: MiniViewport): number {
    const max = turned(viewport)
        ? Math.min(
              viewport.width - 2 * GAP,
              ((viewport.height - 2 * GAP) * 16) / 9
          )
        : viewport.width;
    return Math.max(0, max);
}

export function clampMiniWidth(width: number, viewport: MiniViewport): number {
    const max = maxMiniWidth(viewport);
    return within(width, Math.min(MINI_PLAYER_MIN_WIDTH, max), max);
}

/** The box put back inside the screen: never a pixel out of it. */
export function clampMiniBox(
    box: MiniPlayerBox,
    viewport: MiniViewport
): MiniPlayerBox {
    const width = clampMiniWidth(box.width, viewport);
    return {
        x: within(box.x, 0, viewport.width - width),
        y: within(box.y, 0, viewport.height - miniHeight(width)),
        width,
    };
}

/** Bottom right, 12 px above the bottom bar. */
export function defaultMiniBox(viewport: MiniViewport): MiniPlayerBox {
    const width = turned(viewport) ? TURNED_WIDTH : UPRIGHT_WIDTH;
    return clampMiniBox(
        {
            x: viewport.width - GAP - width,
            y: viewport.barTop - GAP - miniHeight(width),
            width,
        },
        viewport
    );
}

/** The grip, bottom right: the top left corner stays where it is. */
export function resizeMiniBox(
    start: MiniPlayerBox,
    dx: number,
    dy: number,
    viewport: MiniViewport
): MiniPlayerBox {
    const byHeight = (dy * 16) / 9;
    const grow = Math.abs(dx) >= Math.abs(byHeight) ? dx : byHeight;
    return clampMiniBox(
        { x: start.x, y: start.y, width: start.width + grow },
        viewport
    );
}

/** Two fingers: the box grows or shrinks around its middle. */
export function scaleMiniBox(
    start: MiniPlayerBox,
    factor: number,
    viewport: MiniViewport
): MiniPlayerBox {
    const width = clampMiniWidth(start.width * factor, viewport);
    const middleX = start.x + start.width / 2;
    const middleY = start.y + miniHeight(start.width) / 2;
    return clampMiniBox(
        {
            x: middleX - width / 2,
            y: middleY - miniHeight(width) / 2,
            width,
        },
        viewport
    );
}

function finite(value: unknown): value is number {
    return typeof value === 'number' && isFinite(value);
}

/** The kept box, or null when there is none or it cannot be read. */
export function readMiniBox(storage: Storage | null): MiniPlayerBox | null {
    try {
        const raw = storage?.getItem(MINI_PLAYER_STORAGE_KEY);
        const kept = raw ? (JSON.parse(raw) as Partial<MiniPlayerBox>) : null;
        return kept &&
            finite(kept.x) &&
            finite(kept.y) &&
            finite(kept.width) &&
            kept.width > 0
            ? { x: kept.x, y: kept.y, width: kept.width }
            : null;
    } catch {
        return null;
    }
}

export function saveMiniBox(storage: Storage | null, box: MiniPlayerBox): void {
    try {
        storage?.setItem(
            MINI_PLAYER_STORAGE_KEY,
            JSON.stringify({
                x: Math.round(box.x),
                y: Math.round(box.y),
                width: Math.round(box.width),
            })
        );
    } catch {
        // Full or refused: the box lives until the app closes.
    }
}

/** Null where the browser refuses it. */
export function readMiniStorage(doc: Document): Storage | null {
    try {
        return doc.defaultView?.localStorage ?? null;
    } catch {
        return null;
    }
}

/** Where it belongs on this screen: its kept place, else bottom right. */
export function placedMiniBox(doc: Document): MiniPlayerBox {
    const viewport = readMiniViewport(doc);
    const box = readMiniBox(readMiniStorage(doc)) ?? defaultMiniBox(viewport);
    return clampMiniBox(box, viewport);
}

/** The screen as the mini sees it, with the top of the app's bottom bar. */
export function readMiniViewport(doc: Document): MiniViewport {
    const view = doc.defaultView;
    const width = view?.innerWidth ?? doc.documentElement.clientWidth;
    const height = view?.innerHeight ?? doc.documentElement.clientHeight;
    const bar = doc
        .querySelector('app-workspace-shell-bottom-bar')
        ?.getBoundingClientRect();
    const barTop = bar && bar.height > 0 && bar.top > 0 ? bar.top : height;
    return { width, height, barTop: Math.min(barTop, height) };
}
