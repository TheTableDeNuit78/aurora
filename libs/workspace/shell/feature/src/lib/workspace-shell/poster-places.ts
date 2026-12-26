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
const KEPT_KEY = 'aurora-poster-places';

/** Another window lays the cards out in other places. */
const screenOf = ({ innerWidth, innerHeight, devicePixelRatio }: Window) =>
    `${innerWidth}x${innerHeight}x${devicePixelRatio}`;

/**
 * The columns of the list, on screen or not: in a low window, the showcase
 * leaves no card on it. A lower row is cut another way than the first one, so
 * each column is drawn twice, at both roundings of its height.
 */
function placesOf(doc: Document): PosterPlace[] {
    const cards = Array.from(doc.querySelectorAll(CARD))
        .slice(0, CARDS)
        .map((card) => card.getBoundingClientRect())
        .filter(({ width }) => width > 0);
    // By their left edge: a card under the mouse stands higher than its row.
    const columns = cards.filter(
        ({ left }, n) => cards.findIndex((card) => card.left === left) === n
    );
    const places: PosterPlace[] = [];
    ROUNDINGS.forEach((part, row) => {
        for (const { left, width, height } of columns) {
            const down = row * (Math.ceil(height) + ROWS_APART);
            places.push({ left, top: FIRST_ROW + down + part, width, height });
        }
    });
    return places;
}

/** A scroll moves the rows, and asks for nothing new: only a column does. */
const columnOf = ({ left, width }: PosterPlace) => `${left}+${width}`;

/** The places the list had last time, in a window like this one. */
function keptPlaces(win: Window): PosterPlace[] | null {
    try {
        const { screen, places } = JSON.parse(
            win.localStorage.getItem(KEPT_KEY) ?? '{}'
        );
        return screen === screenOf(win) && places.length ? places : null;
    } catch {
        return null;
    }
}

function keepPlaces(win: Window, places: readonly PosterPlace[]): void {
    try {
        const screen = screenOf(win);
        win.localStorage.setItem(KEPT_KEY, JSON.stringify({ screen, places }));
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
export async function keepPostersPainted(
    doc: Document,
    events: Observable<unknown>,
    zone: Pick<NgZone, 'runOutsideAngular'>,
    paint: typeof paintPostersAhead = paintPostersAhead
): Promise<void> {
    const win = doc.defaultView;
    if (!win) return;
    const kept = keptPlaces(win);
    const painted = new Set<string>();
    /** The first ones are drawn, with or without a place known. */
    let launched = false;
    let turn = 0;
    /** A look or a painting is on its way: the list must be still for it. */
    let busy = false;
    let looksLeft = LATE_LIST_LOOKS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let watched: Element | null = null;

    /** False once something moved: another look is on its way. */
    const paintAt = async (places: PosterPlace[] | null) => {
        const mine = turn;
        busy = true;
        await paint(doc, places ?? undefined, () => turn !== mine);
        if (turn !== mine) return false;
        busy = false;
        launched = true;
        for (const place of places ?? []) painted.add(columnOf(place));
        return true;
    };
    const look = async () => {
        busy = false;
        const grid = doc.querySelector(GRID);
        if (grid && grid !== watched) {
            size.disconnect();
            size.observe((watched = grid));
        }
        const places = placesOf(doc);
        if (places.length) {
            // A category of two films has fewer columns, and none of them new.
            if (places.every((place) => painted.has(columnOf(place)))) return;
            if (await paintAt(places)) keepPlaces(win, places);
            return;
        }
        // At the launch, and again when the wheel stopped them there.
        if (!launched && !(await paintAt(kept))) return;
        // Its categories are still read: no navigation says when it comes.
        if (!grid && looksLeft > 0) {
            looksLeft -= 1;
            rest();
        }
    };
    const rest = () => {
        turn += 1;
        busy = true;
        clearTimeout(timer);
        timer = setTimeout(() => void look(), POSTERS_STILL_MS);
    };
    // Its cards come, the window or the column changes its width.
    const size = new ResizeObserver(rest);
    const moved = () => {
        if (busy) rest();
    };
    events.subscribe((event) => {
        if (!(event instanceof NavigationEnd)) return;
        looksLeft = LATE_LIST_LOOKS;
        zone.runOutsideAngular(rest);
    });
    await zone.runOutsideAngular(() => {
        for (const move of ['wheel', 'scroll'])
            doc.addEventListener(move, moved, { capture: true, passive: true });
        return look();
    });
}
