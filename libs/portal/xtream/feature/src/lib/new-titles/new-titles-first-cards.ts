import { DOCUMENT } from '@angular/common';
import {
    computed,
    effect,
    ElementRef,
    inject,
    linkedSignal,
    type Signal,
} from '@angular/core';
import { afterTheImage } from '@iptvnator/ui/components';
import type { NewTitlesKind } from './new-titles-place';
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
    // On a phone (`xtream-new-titles-page-phone.scss`, `grid-list-phone.scss`).
    phoneSides: 2 * 16,
    phoneAbove: 8 + 30 + 24 + 18 + 13,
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
    const sides = phone ? sizes.phoneSides : sizes.sides;
    const above = phone ? sizes.phoneAbove : sizes.above;
    const columns = Math.floor((width - sides + gap) / (card + gap));
    const row = card * 1.5 + sizes.name + gap;
    const rows = scrolled
        ? Math.ceil(height / row) + 1
        : Math.ceil((height - above) / row);
    return Math.max(1, columns) * Math.max(1, rows);
}

/** Whole rows for the window, films first; what is already built stays. */
function onScreen(
    kept: NewTitlesCount,
    wanted: NewTitlesCount,
    cards: number
): NewTitlesCount {
    const movies = Math.max(kept.movies, Math.min(wanted.movies, cards));
    // Films missing: they fill the window alone, no room is left. Hidden:
    // those kept take none.
    const room = cards - Math.min(movies, wanted.movies);
    const series = Math.max(kept.series, Math.min(wanted.series, room));
    return { movies, series };
}

function oneLotMore(
    { movies, series }: NewTitlesCount,
    wanted: NewTitlesCount
): NewTitlesCount {
    return movies < wanted.movies
        ? { movies: Math.min(wanted.movies, movies + NEW_TITLES_LOT), series }
        : { movies, series: Math.min(wanted.series, series + NEW_TITLES_LOT) };
}

/**
 * 5-NOUVEAUTES-F7: the page builds the cards its window shows, then the others
 * a few at a time, each lot after an image and once the page is idle: a click
 * or the wheel never waits for more than one. It built up to 600 cards at once
 * (465 to 775 ms for 100 films, 22 Dec 2026), where Films builds 50. In the
 * end the page holds them all, as before.
 *
 * `movies` and `series` are whole; `kind` is the chosen chip. A kind it hides
 * keeps the cards it has, for the page to hide them, and gets no more: brought
 * back, they are all there. « Séries » took the films away, and « Tout » built
 * them again, in 58 to 106 ms (5-NOUVEAUTES-TOUT-CARTES-GARDEES-F7).
 *
 * `before`, on a Back to a page left scrolled down: how many cards come
 * before the title that was at the top. The first ones go down to there, or
 * the page would be too short to be given its place.
 */
export function newTitlesFirstCards(
    movies: Titles,
    series: Titles,
    kind: Signal<NewTitlesKind>,
    before: number | null = null
): NewTitlesFirstCards {
    const host: HTMLElement = inject(ElementRef).nativeElement;
    const document = inject(DOCUMENT);
    const view = document.defaultView;
    // The TV's grid keeps a window of rows of its own (`grid-window.ts`): all
    // of a kind at once, and a hidden one leaves the page.
    const tv = document.documentElement.classList.contains('tv-shell');

    const windowCards = (scrolled: boolean): number => {
        if (!view) return Infinity;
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

    /** All those of the kinds the chip shows. */
    const all = computed<NewTitlesCount>(() => ({
        movies: kind() === 'series' ? 0 : movies().length,
        series: kind() === 'movies' ? 0 : series().length,
    }));
    const built = linkedSignal<NewTitlesCount, NewTitlesCount>({
        source: all,
        computation: (wanted, previous) => {
            if (tv) return wanted;
            // Of a hidden kind too, never more than its titles.
            const kept = {
                movies: Math.min(previous?.value.movies ?? 0, movies().length),
                series: Math.min(previous?.value.series ?? 0, series().length),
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
        if (now.movies >= wanted.movies && now.series >= wanted.series) return;
        onCleanup(
            afterTheImage(view, () => built.set(oneLotMore(now, wanted)))
        );
    });

    // Each count apart: the same one, and its grid has nothing to read again.
    const movieCount = computed(() => built().movies);
    const seriesCount = computed(() => built().series);
    return {
        movies: computed(() => movies().slice(0, movieCount())),
        series: computed(() => series().slice(0, seriesCount())),
    };
}
