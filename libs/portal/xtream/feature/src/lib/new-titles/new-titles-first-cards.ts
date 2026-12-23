import { DOCUMENT } from '@angular/common';
import {
    computed,
    effect,
    ElementRef,
    inject,
    linkedSignal,
    type Signal,
} from '@angular/core';
import type { XtreamNewTitleCard } from './xtream-new-titles-load';

type Titles = Signal<readonly XtreamNewTitleCard[]>;

/** How many cards of each kind; 0: neither its title nor its grid. */
interface NewTitlesCount {
    readonly movies: number;
    readonly series: number;
}

export interface NewTitlesFirstCards {
    /** The films to build now: those the window shows, then all of them. */
    readonly movies: Signal<XtreamNewTitleCard[]>;
    /** The series to build now; none before the last film is there. */
    readonly series: Signal<XtreamNewTitleCard[]>;
}

/** The cards one step adds, each step after an image of its own. */
export const NEW_TITLES_LOT = 8;

/**
 * What the sheets give the page and its cards, at the least: a size too small
 * only builds a few cards more. The spec reads them in the sheets.
 */
export const NEW_TITLES_SIZES = {
    /** The page's sides, both. */
    sides: 2 * 40,
    /** The page's title, then the row's, one line of each. */
    above: 20 + 28 + 24 + 18 + 13,
    cover: 172,
    gap: 16,
    /** Under a poster (2/3): 6px, and one line of its name. */
    name: 6 + 17,
    phoneCover: 104,
    phoneGap: 10,
} as const;
/** Under it a window can wear the phone's sizes (`grid-list-phone.scss`). */
const PHONE_BELOW = 700;

/**
 * How many cards a page `width` wide shows in `height`, at the most: whole
 * rows. A page not laid out yet cannot tell: all of them. `scrolled`: its
 * titles are past, and one more row is cut at the top.
 */
export function newTitlesOnScreen(
    width: number,
    height: number,
    cover: number,
    scrolled = false
): number {
    if (!(width > 0) || !(height > 0)) return Infinity;
    const sizes = NEW_TITLES_SIZES;
    const phone = width < PHONE_BELOW;
    let card = cover > 0 ? cover : sizes.cover;
    if (phone) card = Math.min(card, sizes.phoneCover);
    const gap = phone ? sizes.phoneGap : sizes.gap;
    const columns = Math.floor((width - sizes.sides + gap) / (card + gap));
    const row = card * 1.5 + sizes.name + gap;
    const rows = scrolled
        ? Math.ceil(height / row) + 1
        : Math.ceil((height - sizes.above) / row);
    return Math.max(1, columns) * Math.max(1, rows);
}

/** Whole rows for the window, films first; what is already built stays. */
function onScreen(
    kept: NewTitlesCount,
    all: NewTitlesCount,
    cards: number
): NewTitlesCount {
    const movies = Math.max(kept.movies, Math.min(all.movies, cards));
    // Films missing: they fill the window alone, no room is left.
    const series = Math.max(kept.series, Math.min(all.series, cards - movies));
    return { movies, series };
}

function oneLotMore(
    { movies, series }: NewTitlesCount,
    all: NewTitlesCount
): NewTitlesCount {
    return movies < all.movies
        ? { movies: Math.min(all.movies, movies + NEW_TITLES_LOT), series }
        : { movies, series: Math.min(all.series, series + NEW_TITLES_LOT) };
}

/**
 * Runs `run` once the image under way is drawn and the page is idle: a frame's
 * own callback runs before it is drawn, the task after it once it is.
 */
function afterTheImage(view: Window, run: () => void): () => void {
    let timer = 0;
    let idle = 0;
    const frame = view.requestAnimationFrame(() => {
        timer = view.setTimeout(() => {
            // Safari has none.
            if (typeof view.requestIdleCallback === 'function') {
                idle = view.requestIdleCallback(run, { timeout: 200 });
            } else run();
        });
    });
    return () => {
        view.cancelAnimationFrame(frame);
        view.clearTimeout(timer);
        if (idle) view.cancelIdleCallback(idle);
    };
}

/**
 * 5-NOUVEAUTES-F7: the page builds the cards its window shows, then the others
 * a few at a time, each lot after an image and once the page is idle: a click
 * or the wheel never waits for more than one. It built up to 600 cards at once
 * (465 to 775 ms for 100 films, 22 Dec 2026), where Films builds 50. In the
 * end the page holds them all, as before.
 *
 * `movies` and `series` are those of the chosen chip, whole; none: hidden. A
 * chip that leaves a kind on the page leaves its cards; one that brings it
 * back starts it again from the window's.
 *
 * `before`, on a Back to a page left scrolled down: how many cards come
 * before the title that was at the top. The first ones go down to there, or
 * the page would be too short to be given its place.
 */
export function newTitlesFirstCards(
    movies: Titles,
    series: Titles,
    before: number | null = null
): NewTitlesFirstCards {
    const host: HTMLElement = inject(ElementRef).nativeElement;
    const document = inject(DOCUMENT);
    const view = document.defaultView;

    const windowCards = (scrolled: boolean): number => {
        // The TV's grid keeps a window of rows of its own (`grid-window.ts`).
        const tv = document.documentElement.classList.contains('tv-shell');
        if (!view || tv) return Infinity;
        return newTitlesOnScreen(
            host.clientWidth,
            view.innerHeight - host.getBoundingClientRect().top,
            parseFloat(
                view
                    .getComputedStyle(host)
                    .getPropertyValue('--cover-rail-width')
            ),
            scrolled
        );
    };

    const all = computed<NewTitlesCount>(() => ({
        movies: movies().length,
        series: series().length,
    }));
    const built = linkedSignal<NewTitlesCount, NewTitlesCount>({
        source: all,
        computation: (wanted, previous) => {
            const kept = {
                movies: Math.min(previous?.value.movies ?? 0, wanted.movies),
                series: Math.min(previous?.value.series ?? 0, wanted.series),
            };
            if (wanted.movies + wanted.series === 0) return kept;
            const drawn = previous?.value;
            const first = !drawn || drawn.movies + drawn.series === 0;
            const cards =
                first && before !== null
                    ? before + windowCards(true)
                    : windowCards(false);
            return onScreen(kept, wanted, cards);
        },
    });
    effect((onCleanup) => {
        const now = built();
        const wanted = all();
        if (!view) return;
        if (now.movies === wanted.movies && now.series === wanted.series)
            return;
        onCleanup(
            afterTheImage(view, () => built.set(oneLotMore(now, wanted)))
        );
    });

    return {
        movies: computed(() => movies().slice(0, built().movies)),
        series: computed(() => series().slice(0, built().series)),
    };
}
