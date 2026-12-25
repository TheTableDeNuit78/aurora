import { DOCUMENT } from '@angular/common';
import {
    afterNextRender,
    computed,
    DestroyRef,
    ElementRef,
    inject,
    signal,
    type Signal,
} from '@angular/core';
import type { XtreamSerieEpisode } from '@iptvnator/shared/interfaces';
import type { EpisodeViewMode } from './episode-view-mode';

/** The sheet's head on a PC (`content-hero.component.scss`): no row stands over it. */
export const SHEET_HEAD_HEIGHT = 420;
/** From one row's top to the next (`episode-item.component.scss`): its still, 8 px on each side, its line. */
export const EPISODE_ROW_STEP = 101;
/** So few rows left are built with the others: they would not pay for a second pass. */
const FEW_ROWS = 2;

export interface SeasonFirstRows {
    /** The episodes whose rows are built: those the window can show, then all. */
    readonly built: Signal<readonly XtreamSerieEpisode[]>;
    /** The height of the rows that wait for the first image, in px; null: none. */
    readonly room: Signal<number | null>;
}

/**
 * 5-FICHES-EPISODES-SOUS-L-ECRAN-F4: a series' sheet builds the rows its
 * window can show, and the others right after its first image. Ready ahead, it
 * still took about 100 ms to draw once its address had changed, against 20 to
 * 45 for a film's (speed runs of 23 Dec 2026): the whole season was built
 * first, each row with its three tooltips and its menu, most of them under
 * the window.
 *
 * Only for a sheet that opens with its rows. Those that replace the waiting
 * ones come all at once, wherever the reader has scrolled meanwhile; so do a
 * season chosen later, a search, the grid, and a phone held upright, whose
 * rows have another height.
 */
export function createSeasonFirstRows(list: {
    readonly selectedSeasonEpisodes: Signal<readonly XtreamSerieEpisode[]>;
    readonly effectiveViewMode: Signal<EpisodeViewMode>;
    readonly phone: Signal<boolean>;
}): SeasonFirstRows {
    const view = inject(DOCUMENT).defaultView;
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const painted = signal(
        !view ||
            list.phone() ||
            (globalThis as { __rows?: string }).__rows === 'all'
    );
    const shown = Math.max(
        1,
        Math.ceil(
            ((view?.innerHeight ?? 0) - SHEET_HEAD_HEIGHT) / EPISODE_ROW_STEP
        )
    );

    const built = computed(() => {
        const all = list.selectedSeasonEpisodes();
        return painted() ||
            list.effectiveViewMode() === 'grid' ||
            all.length <= shown + FEW_ROWS
            ? all
            : all.slice(0, shown);
    });
    const waiting = computed(
        () => list.selectedSeasonEpisodes().length - built().length
    );

    if (view && !painted()) {
        let frame = 0;
        let timer = 0;
        /** The page may open further down, or its head be shorter than told. */
        const inSight = () => {
            const room = host.querySelector('.episodes-room');
            return !room || room.getBoundingClientRect().top < view.innerHeight;
        };
        afterNextRender(() => {
            if (!waiting()) {
                painted.set(true);
                return;
            }
            // The frame's own callback runs before it is drawn, with the page
            // in place: a row the window shows never misses an image. The
            // task after it runs once the image is drawn.
            frame = view.requestAnimationFrame(() => {
                if (inSight()) painted.set(true);
                else timer = view.setTimeout(() => painted.set(true));
            });
        });
        inject(DestroyRef).onDestroy(() => {
            view.cancelAnimationFrame(frame);
            view.clearTimeout(timer);
        });
    }

    return {
        built,
        room: computed(() => waiting() * EPISODE_ROW_STEP || null),
    };
}
