import { countColumns } from './grid-window';

/**
 * How far past the scroller's edges Chromium gives a `content-visibility:
 * auto` card its real layout: one and a half screens (3 rows of large covers
 * at 860px high, 4 of small ones; read in the app on 20 Dec 2026).
 */
const REAL_LAYOUT_SCREENS = 1.5;

/**
 * Gives the rows above a card their real height, before its place is read
 * (3R-TAILLE-REGLAGES-RETOUR-UNE-RANGEE-TROP-BAS-F5).
 *
 * The cards off screen skip their layout and count for a guessed 300px
 * (`grid-list-aurora.scss`): on a page just made, every row is a guess. A
 * card scrolled to its place with those heights does not stay there: near
 * the screen now, the rows above take their real height and push it — 276px
 * down with large covers, 126px up with small ones. The browser's scroll
 * anchoring does not make up for it, the cards on screen being skipped too
 * when it looks for one to hold.
 *
 * So the rows the browser is about to lay out are laid out first: one
 * layout, some twenty to forty cards, the ones it would do at the next frame.
 * Two frames later they are its own again; it remembers their real height
 * (`contain-intrinsic-size: auto`), nothing moves. The rows further above
 * keep their guess until they come near, with the cards on screen laid out:
 * the scroll anchoring holds then.
 */
export function layOutRowsAbove(
    host: HTMLElement,
    grid: HTMLElement,
    card: HTMLElement
): void {
    const view = host.ownerDocument.defaultView;
    const list = grid.querySelectorAll<HTMLElement>(':scope > mat-card');
    const cards = Array.from(list);
    const index = cards.indexOf(card);
    if (!view || index < 0) return;
    const columns = countColumns(
        view.getComputedStyle(grid).gridTemplateColumns,
        list
    );
    const rowStart = index - (index % columns);
    const laidOut: HTMLElement[] = [];
    const layOut = (from: number, to: number) => {
        for (const each of cards.slice(from, to)) {
            each.style.contentVisibility = 'visible';
            laidOut.push(each);
        }
    };
    // Its own row first, whole: one card skipped there keeps the row's guess.
    layOut(rowStart, rowStart + columns);
    const height = card.getBoundingClientRect().height;
    if (height > 0) {
        const rows =
            Math.ceil((host.clientHeight * REAL_LAYOUT_SCREENS) / height) + 1;
        layOut(Math.max(0, rowStart - rows * columns), rowStart);
    }
    view.requestAnimationFrame(() =>
        view.requestAnimationFrame(() => {
            for (const each of laidOut) each.style.contentVisibility = '';
        })
    );
}
