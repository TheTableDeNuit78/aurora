import {
    afterRenderEffect,
    computed,
    DestroyRef,
    DOCUMENT,
    ElementRef,
    inject,
    Signal,
} from '@angular/core';
import { GridRest, MeasuredCards } from './grid-held-rows';
import { isTouchPage } from './grid-near-rows';
import { gridCards, isGridWindowingEnabled } from './grid-window';

/**
 * 5-MOLETTE-NOUVEAUTES-GRILLE-ENTIERE-F3: a page that scrolls by itself and
 * keeps every card in its grid (« Nouveautés », up to 600). A card never seen
 * counted for a guessed height; each one the wheel reached had another, and
 * the browser laid the whole grid out again: 189 ms of pictures lost down
 * 1 000 px, 57 once every card had been seen (25 Dec 2026).
 *
 * So each card is laid out once while the page rests, as the rows of Films
 * are ({@link MeasuredCards}), then skipped off the screen at its own height.
 * True while the grid does so, for its sheet. Never where the page is not told
 * it rests (Safari): the cards would all stay laid out. Nor by touch, not
 * measured there, nor in the TV shell, whose grid keeps a window of rows.
 */
export function measureGridCards(
    items: Signal<readonly object[]>,
    asked: Signal<boolean>
): Signal<boolean> {
    const host: HTMLElement = inject(ElementRef).nativeElement;
    const page = inject(DOCUMENT);
    const view = page.defaultView;
    const able =
        typeof view?.requestIdleCallback === 'function' &&
        !isTouchPage(page) &&
        !isGridWindowingEnabled(page);
    const on = computed(() => able && asked());

    const measured = new MeasuredCards();
    const cards = () =>
        gridCards(host.querySelector(':scope > .grid-list__grid'));
    let titles: readonly object[] = [];
    /** Drawn, or shown again, since the last frame told of the cards. */
    let drawn = false;
    const rest: GridRest = new GridRest(
        view,
        () => {
            drawn = false;
            measured.show(cards(), titles);
        },
        () => {
            measured.keep();
            // A lot of cards came between that frame and this quiet moment.
            if (drawn) rest.ask();
        }
    );
    const due = () => {
        drawn = true;
        rest.ask();
    };
    let sized: ResizeObserver | null = null;
    inject(DestroyRef).onDestroy(() => {
        rest.stop();
        sized?.disconnect();
    });

    afterRenderEffect({
        read: () => {
            if (!on()) return;
            titles = items();
            measured.renew(cards(), titles);
            due();
            // Hidden by its page before that frame (« Séries » pressed), a
            // card had no size to remember, and would stay laid out: measured
            // once the grid has a size again.
            if (sized) return;
            sized = new ResizeObserver(due);
            sized.observe(host);
        },
    });
    return on;
}
