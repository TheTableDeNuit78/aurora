import { DOCUMENT } from '@angular/common';
import {
    afterNextRender,
    ChangeDetectorRef,
    computed,
    effect,
    ElementRef,
    inject,
    Injector,
    linkedSignal,
    type Signal,
    untracked,
} from '@angular/core';
import type { XtreamSerieEpisode } from '@iptvnator/shared/interfaces';
import type { EpisodeMetaState } from './episode-meta-state.util';
import type { EpisodeViewMode } from './episode-view-mode';

/** The sheet's head on a PC (`content-hero.component.scss`): no row stands over it. */
export const SHEET_HEAD_HEIGHT = 420;
/** From one row's top to the next (`episode-item.component.scss`): its still, 8 px on each side, its line. */
export const EPISODE_ROW_STEP = 101;
/**
 * A phone held upright: the head, then the series' buttons, the search and the
 * seasons, without a summary nor credits (`content-hero.phone.scss`,
 * `season-container.component.scss`).
 */
export const PHONE_HEAD_HEIGHT = 600;
/** Its shortest row: the still and the 24 px to the next (`episode-item.phone.scss`). */
export const PHONE_ROW_STEP = 96;
/** The same with its plot: 8 px, then two lines of 13 px × 1.45. */
export const PHONE_PLOT_ROW_STEP = 142;
/** So few rows left are built with the others: they would not pay for a second pass. */
const FEW_ROWS = 2;
/** The rows an image may cost once the sheet shows. */
const ROWS_AN_IMAGE = 12;

export interface SeasonFirstRows {
    /** The episodes whose rows are built: those the window can show, then all. */
    readonly built: Signal<readonly XtreamSerieEpisode[]>;
    /** The height of the rows still to build, in px; null: none. */
    readonly room: Signal<number | null>;
    /** Builds this episode's row at once, with those a window around it shows. */
    readonly reach: (episodeId: number | null) => void;
}

/**
 * 5-FICHES-EPISODES-SOUS-L-ECRAN-F4: a series' sheet builds the rows its
 * window can show, and the others right after its first image. Ready ahead, it
 * still took about 100 ms to draw once its address had changed, against 20 to
 * 45 for a film's (speed runs of 23 Dec 2026): the whole season was built
 * first, each row with its three tooltips and its menu, most of them under
 * the window.
 *
 * 5-FICHE-SERIE-LIGNES-D-ATTENTE-TOUTES-F6: the waiting rows of a sheet never
 * opened before too, one per episode until TMDB answers. The others are never
 * built, but those the window comes to show. All of them at the first move,
 * those of 300 episodes held the picture of an episode resumed from a card's
 * menu back by 130 to 150 ms: its player moves the page as it opens (30 Dec
 * 2026).
 *
 * 5-FICHE-SERIE-LONGUE-SAISON-D-UN-BLOC-F6: the others come a few an image.
 * Built at once, those of a season of 300 episodes froze the sheet for a
 * quarter of a second, just as it showed. They always come under those
 * already there: nothing moves. A season chosen later starts with as many rows
 * as the one before it had.
 *
 * 5-ACCUEIL-REPRENDRE-UN-EPISODE-AU-MENU-233MS-F4: resumed from a card's menu,
 * an episode opens its sheet and its player together. The others then wait for
 * its first picture: coming meanwhile, those of 300 episodes held it back by
 * 60 to 140 ms (GitHub run 52205837147). A row the window comes to show is
 * still built at once.
 *
 * 5-TEL-OUVRIR-FICHE-LENT-F5: a phone held upright too, with its own heights.
 * Its first screen shows a row or two, and the whole season came with them.
 *
 * All at once: a search and the grid.
 */
export function createSeasonFirstRows(list: {
    readonly selectedSeasonEpisodes: Signal<readonly XtreamSerieEpisode[]>;
    readonly effectiveViewMode: Signal<EpisodeViewMode>;
    readonly metaState: Signal<EpisodeMetaState>;
    readonly phone: Signal<boolean>;
    readonly pictureAwaited: Signal<boolean>;
}): SeasonFirstRows {
    const view = inject(DOCUMENT).defaultView;
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const page = inject(ChangeDetectorRef);
    const windowHeight = view?.innerHeight ?? 0;
    const [head, step] = list.phone()
        ? [PHONE_HEAD_HEIGHT, PHONE_ROW_STEP]
        : [SHEET_HEAD_HEIGHT, EPISODE_ROW_STEP];
    const shown = view
        ? Math.max(1, Math.ceil((windowHeight - head) / step))
        : Number.POSITIVE_INFINITY;
    /**
     * The least a row takes, so that none the window shows is missed, and what
     * it usually takes, for the place of those still to build.
     */
    const heights = computed<readonly [least: number, usual: number]>(() =>
        list.phone()
            ? [PHONE_ROW_STEP, PHONE_PLOT_ROW_STEP]
            : [EPISODE_ROW_STEP, EPISODE_ROW_STEP]
    );
    const waitingRows = computed(() => list.metaState() === 'loading');
    /** The rows the page may hold: over again once the real ones replace the waiting ones. */
    const count = linkedSignal<boolean, number>({
        source: waitingRows,
        computation: () => shown,
    });

    const built = computed(() => {
        const all = list.selectedSeasonEpisodes();
        return list.effectiveViewMode() === 'grid' ||
            all.length <= count() + FEW_ROWS
            ? all
            : all.slice(0, count());
    });
    const build = (rows: number) => count.update((now) => Math.max(now, rows));
    /**
     * In the page before anything else runs. Left to the next render, a frame's
     * own callback would see its rows an image late.
     */
    const buildNow = (rows: number) => {
        build(rows);
        page.detectChanges();
    };

    if (view && shown < Number.POSITIVE_INFINITY) {
        const injector = inject(Injector);
        /** The page may open further down, or its head be shorter than told. */
        const missing = () => {
            const room = host.querySelector('.episodes-room');
            const seen = room
                ? view.innerHeight - room.getBoundingClientRect().top
                : 0;
            return Math.ceil(seen / heights()[0]);
        };
        effect((onCleanup) => {
            const all = list.selectedSeasonEpisodes().length;
            const rows = built().length;
            const waiting = waitingRows();
            const held = waiting || list.pictureAwaited();
            if (rows === all) {
                count.set(Math.max(shown, all));
                return;
            }
            let frame = 0;
            let timer = 0;
            const drawn = untracked(() =>
                afterNextRender(
                    () => {
                        // The frame's own callback runs before it is drawn,
                        // with the page in place: a row the window shows never
                        // misses an image. The task after it runs once the
                        // image is drawn.
                        frame = view.requestAnimationFrame(() => {
                            const more = missing();
                            if (more > 0) {
                                buildNow(rows + more);
                            } else if (!held) {
                                timer = view.setTimeout(() =>
                                    build(rows + ROWS_AN_IMAGE)
                                );
                            }
                        });
                    },
                    { injector }
                )
            );
            // No later pass brings the rows a move comes to show.
            const buildShown = () => {
                const more = missing();
                if (more > 0) {
                    buildNow(built().length + Math.max(more, ROWS_AN_IMAGE));
                }
            };
            const moves = held ? ['scroll', 'resize'] : [];
            for (const move of moves) {
                view.addEventListener(move, buildShown, {
                    capture: true,
                    passive: true,
                });
            }
            onCleanup(() => {
                drawn.destroy();
                view.cancelAnimationFrame(frame);
                view.clearTimeout(timer);
                for (const move of moves) {
                    view.removeEventListener(move, buildShown, {
                        capture: true,
                    });
                }
            });
        });
    }

    return {
        built,
        room: computed(
            () =>
                (list.selectedSeasonEpisodes().length - built().length) *
                    heights()[1] || null
        ),
        reach: (episodeId) => {
            const row = list
                .selectedSeasonEpisodes()
                .findIndex(({ id }) => Number(id) === episodeId);
            if (row >= 0) {
                buildNow(row + 1 + Math.ceil(windowHeight / heights()[0]));
            }
        },
    };
}
