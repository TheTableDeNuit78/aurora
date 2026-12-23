import { DOCUMENT } from '@angular/common';
import {
    afterNextRender,
    computed,
    effect,
    inject,
    Injector,
    linkedSignal,
    type ElementRef,
    type Signal,
} from '@angular/core';
import { afterTheImage } from '@iptvnator/ui/components';

/** The least from one row's top to the next (`_episode-row.scss`): 8 px, its still, 8 px, its line. */
export const EPISODE_ROW_STEP = 80;
/** The rows one step adds on each side, each step after an image of its own. */
const LOT = 24;

interface EpisodeRow {
    readonly id: number;
    readonly isPlaying: boolean;
}

type ScrollBox = Signal<ElementRef<HTMLElement> | undefined>;

export interface EpisodeRowsNearPlaying<T> {
    /** The episodes whose rows are built: those in sight first, then all. */
    readonly built: Signal<readonly T[]>;
    /** The height of the rows still to build above them, in px; null: none. */
    readonly above: Signal<number | null>;
    /** The same below them. */
    readonly below: Signal<number | null>;
}

/**
 * 5-EPISODE-SUIVANTS-SOUS-L-ECRAN-F7: the player's two lists of episodes open
 * on the one that plays. They build the rows seen around it, and the others a
 * few at a time, each lot after an image and once the page is idle. The whole
 * season was built before the first image of the episode just launched, most of
 * it out of sight.
 *
 * `tallest` is the most of the list the window can show, in px. A list no row
 * of which plays has no place to open on: it is built at once, as before.
 * `list` is the scroll box of rows that can be taller than the room kept for
 * them: those in sight are held where they are.
 */
export function episodeRowsNearPlaying<T extends EpisodeRow>(
    episodes: Signal<readonly T[]>,
    tallest: (windowHeight: number) => number,
    list?: ScrollBox
): EpisodeRowsNearPlaying<T> {
    const holdInPlace = list && holdsInPlace(list);
    const document = inject(DOCUMENT);
    const view = document.defaultView;
    // The TV shell draws them all, as before.
    const whole =
        !view || document.documentElement.classList.contains('tv-shell');
    const height = whole ? Infinity : tallest(view.innerHeight);
    /** The rows a list left at its top shows. */
    const fit = Math.ceil(height / EPISODE_ROW_STEP);
    /** The rows seen on each side of the one the list is centred on. */
    const side = Math.ceil(height / EPISODE_ROW_STEP / 2 - 0.5);

    // Told apart by what places the rows: a progress update, which makes the
    // episodes anew, moves nothing.
    const place = computed(
        () => {
            const all = episodes();
            return {
                season: all[0]?.id,
                count: all.length,
                playing: all.findIndex((episode) => episode.isPlaying),
            };
        },
        {
            equal: (a, b) =>
                a.season === b.season &&
                a.count === b.count &&
                a.playing === b.playing,
        }
    );

    const range = linkedSignal<
        ReturnType<typeof place>,
        { from: number; to: number }
    >({
        source: place,
        computation: ({ season, count, playing }, previous) => {
            if (whole || playing < 0) return { from: 0, to: count };
            // A list already scrolled stays where it is when the row is in
            // sight there: anywhere in it, not only at its centre.
            const reach = previous ? fit : side;
            // A row in sight from the top leaves the list at its top.
            const first = playing < fit ? 0 : playing - reach;
            const from = Math.max(0, Math.min(first, count - fit));
            const to = Math.min(count, Math.max(fit, playing + reach + 1));
            // The same season keeps the rows it has.
            return previous?.source.season === season
                ? {
                      from: Math.min(from, previous.value.from),
                      to: Math.min(count, Math.max(to, previous.value.to)),
                  }
                : { from, to };
        },
    });

    effect((onCleanup) => {
        const { from, to } = range();
        const { count } = place();
        if (!view || (from === 0 && to >= count)) return;
        onCleanup(
            afterTheImage(view, () => {
                if (from > 0) holdInPlace?.();
                range.set({
                    from: Math.max(0, from - LOT),
                    to: Math.min(count, to + LOT),
                });
            })
        );
    });

    return {
        built: computed(() => {
            const all = episodes();
            const { from, to } = range();
            return from === 0 && to >= all.length ? all : all.slice(from, to);
        }),
        above: computed(() => range().from * EPISODE_ROW_STEP || null),
        below: computed(
            () => (place().count - range().to) * EPISODE_ROW_STEP || null
        ),
    };
}

/**
 * What to call right before rows are added above those in sight: once they are
 * there, and before the image, the list is scrolled by what they pushed. Left
 * to the browser (`overflow-anchor`), the rows jumped by 705 px in Chrome: the
 * list turns it off, or both would move it.
 */
function holdsInPlace(list: ScrollBox): () => void {
    const injector = inject(Injector);
    let held: { row: Element; top: number; scrollTop: number } | undefined;

    return () => {
        const box = list()?.nativeElement;
        if (!box) return;
        const topOf = (row: Element): number =>
            row.getBoundingClientRect().top - box.getBoundingClientRect().top;

        // The same row at the same place until the list is scrolled: what the
        // pixel rounds off for one lot is not added to the next one's.
        if (!held?.row.isConnected || held.scrollTop !== box.scrollTop) {
            const rows = Array.from(box.querySelectorAll('[data-episode-id]'));
            const row =
                rows.find((one) => topOf(one) + one.clientHeight > 0) ??
                rows[rows.length - 1];
            if (!row) return;
            held = { row, top: topOf(row), scrollTop: box.scrollTop };
        }

        const now = held;
        afterNextRender(
            {
                earlyRead: () =>
                    now.row.isConnected ? topOf(now.row) - now.top : 0,
                write: (pushed) => {
                    box.scrollTop += pushed;
                    now.scrollTop = box.scrollTop;
                },
            },
            { injector }
        );
    };
}
