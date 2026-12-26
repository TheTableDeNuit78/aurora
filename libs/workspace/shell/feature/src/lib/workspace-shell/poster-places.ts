import type { NgZone } from '@angular/core';
import { NavigationEnd } from '@angular/router';
import type { Observable } from 'rxjs';
import { paintPostersAhead, type PosterPlace } from './poster-paint-ahead';

/**
 * Films and Series (`grid-list-aurora.scss`), in the shell: the list drawn
 * ahead (`rehearseGrid`) is beside it, and has other columns.
 */
const GRID =
    'app-workspace-shell app-grid-list.grid-list--aurora > .grid-list__grid';
const CARD = `${GRID} .card-thumbnail-container`;
/** More than a row, in the widest window. */
const CARDS = 24;
/** Where the first row is drawn, in px: on screen in the lowest window. */
const FIRST_ROW = 40;
/** Between the two rows drawn. */
const ROWS_APART = 20;
/** Just under half a pixel, and half: a card is a pixel taller at the first. */
const ROUNDINGS = [31 / 64, 1 / 2];
/** Nothing is painted while the list moves: this long without a move first. */
export const POSTERS_STILL_MS = 300;
/** A list may come well after its page: looked for this many times, 9 s. */
export const LATE_LIST_LOOKS = 30;
const KEPT_KEY = 'aurora-poster-columns';

/** The cards of a column: a scroll only moves them up and down. */
type Column = Omit<PosterPlace, 'top'>;

/**
 * The columns of the list, on screen or not: in a low window, the showcase
 * leaves no card on it. `fullRow`: every column of this width is there.
 */
function listIn(doc: Document): { columns: Column[]; fullRow: boolean } {
    const cards = Array.from(doc.querySelectorAll(CARD))
        .slice(0, CARDS)
        .map((card) => card.getBoundingClientRect())
        .filter(({ width }) => width > 0);
    const columns = cards
        // By its left edge: a card under the mouse stands higher than its row.
        .filter(
            ({ left }, n) => cards.findIndex((card) => card.left === left) === n
        )
        .map(({ left, width, height }) => ({ left, width, height }));
    return { columns, fullRow: cards.length > columns.length };
}

/**
 * Where its posters are drawn. A lower row is cut another way than the first
 * one: each column is there twice, at both roundings of its height.
 */
function placesOf(columns: readonly Column[]): PosterPlace[] {
    const places: PosterPlace[] = [];
    ROUNDINGS.forEach((part, row) => {
        for (const column of columns) {
            const down = row * (Math.ceil(column.height) + ROWS_APART);
            places.push({ ...column, top: FIRST_ROW + down + part });
        }
    });
    return places;
}

const nameOf = ({ left, width }: Column) => `${left}+${width}`;

const sizeOf = (grid: Element) => {
    const { width, height } = grid.getBoundingClientRect();
    return `${width}x${height}`;
};

/** Another window lays the cards out in other columns. */
const screenOf = ({ innerWidth, innerHeight, devicePixelRatio }: Window) =>
    `${innerWidth}x${innerHeight}x${devicePixelRatio}`;

/** The columns the list had last time, in a window like this one. */
function keptColumns(win: Window): Column[] | null {
    try {
        const { screen, columns } = JSON.parse(
            win.localStorage.getItem(KEPT_KEY) ?? '{}'
        );
        return screen === screenOf(win) && columns.length ? columns : null;
    } catch {
        return null;
    }
}

function keepColumns(win: Window, columns: readonly Column[]): void {
    try {
        const screen = screenOf(win);
        win.localStorage.setItem(KEPT_KEY, JSON.stringify({ screen, columns }));
    } catch {
        // The next launch paints them once Films is open.
    }
}

/**
 * 5-MOLETTE-FILMS-1RE-DESCENTE-CARTE-F8: a card of Films is 158.2 px wide in
 * his window, never a whole number. Its poster is cut to the pixel, not the
 * same way in each column, and each way is a drawing program of its own. So
 * they are painted where the real cards are: at the first rest after a launch,
 * where they were last time; then, Films or Series open and still, where they
 * are now, when their columns are new (another window, the column dragged).
 *
 * All of it outside Angular: each turn of the wheel is heard, and would check
 * the whole page again.
 */
export function keepPostersPainted(
    doc: Document,
    events: Observable<unknown>,
    zone: Pick<NgZone, 'runOutsideAngular'>,
    paint: typeof paintPostersAhead = paintPostersAhead
): void {
    const win = doc.defaultView;
    if (!win) return;
    const kept = keptColumns(win);
    const painted = new Set<string>();
    /** The first ones are drawn, with or without a column known. */
    let launched = false;
    let turn = 0;
    /** A look or a painting is on its way: the list must be still for it. */
    let busy = false;
    let looksLeft = LATE_LIST_LOOKS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let watched: Element | null = null;
    let itsSize = '';

    const rest = () => {
        turn += 1;
        busy = true;
        clearTimeout(timer);
        timer = setTimeout(() => void look(), POSTERS_STILL_MS);
    };
    // Its cards come, the window or the column changes its width. It always
    // tells once at first: the size already read there is no news.
    const size = new ResizeObserver(() => {
        const now = watched ? sizeOf(watched) : itsSize;
        if (now === itsSize) return;
        itsSize = now;
        rest();
    });
    const watch = (grid: Element | null) => {
        if (grid === watched) return;
        size.disconnect();
        watched = grid;
        if (!grid) return;
        itsSize = sizeOf(grid);
        size.observe(grid);
    };
    /** False once something moved: another look is on its way. */
    const paintAt = async (columns: readonly Column[] | null) => {
        const mine = turn;
        const places = columns ? placesOf(columns) : undefined;
        busy = true;
        await paint(doc, places, () => turn !== mine);
        if (turn !== mine) return false;
        busy = false;
        launched = true;
        for (const column of columns ?? []) painted.add(nameOf(column));
        return true;
    };
    const look = async () => {
        busy = false;
        watch(doc.querySelector(GRID));
        const { columns, fullRow } = listIn(doc);
        // Drawn before or not: the column dragged may be back. Never those of
        // a category of two films, which has fewer.
        if (fullRow) keepColumns(win, columns);
        if (columns.length) {
            const known = columns.every((column) =>
                painted.has(nameOf(column))
            );
            if (!known) await paintAt(columns);
            return;
        }
        // At the launch, and again when the wheel stopped them there.
        if (!launched && !(await paintAt(kept))) return;
        // Its categories are still read: no navigation says when it comes.
        if (looksLeft > 0) {
            looksLeft -= 1;
            rest();
        }
    };
    const moved = () => {
        if (busy) rest();
    };
    events.subscribe((event) => {
        if (!(event instanceof NavigationEnd)) return;
        looksLeft = LATE_LIST_LOOKS;
        zone.runOutsideAngular(rest);
    });
    zone.runOutsideAngular(() => {
        for (const move of ['wheel', 'scroll'])
            doc.addEventListener(move, moved, { capture: true, passive: true });
        // The wheel may be turning already: still first, there too.
        rest();
    });
}
