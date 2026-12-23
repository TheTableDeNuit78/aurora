import { DOCUMENT } from '@angular/common';
import {
    afterNextRender,
    computed,
    DestroyRef,
    ElementRef,
    inject,
    Injectable,
    signal,
    type Signal,
} from '@angular/core';
import { SettingsStore } from '@iptvnator/services';
import type { CoverSize } from '@iptvnator/shared/interfaces';
import { WorkspaceScrollMemoryService } from '@iptvnator/workspace/shell/util';
import type {
    DashboardRailCard,
    DashboardRailLayout,
} from './dashboard-rail.component';

/** What a row tells of itself (`DashboardRailComponent`). */
export interface DashboardRailShown {
    readonly items: Signal<readonly DashboardRailCard[]>;
    readonly layout: Signal<DashboardRailLayout>;
    readonly resume: Signal<boolean>;
    readonly testId: Signal<string | null>;
    readonly reserveMetaLine: Signal<boolean>;
    readonly canScrollLeft: Signal<boolean>;
}

export interface DashboardRailFirstCards {
    /** The cards to build now: those the window can show, then all of them. */
    readonly built: Signal<readonly DashboardRailCard[]>;
    /** The width of the cards that wait for the first image; null: none. */
    readonly room: Signal<string | null>;
    /**
     * The line under a title kept even when empty: as the row asks, and while
     * a waiting card has one, or the row would grow once that card is built.
     */
    readonly metaLine: Signal<boolean>;
}

/** Under it a window can wear the phone's tokens (`$phone-media`). */
const PHONE_BELOW = 700;
/**
 * From one card's start to the next, at the least, gap included: a step too
 * short only builds a card more. `_dashboard-rail-geometry.scss` sets them;
 * the spec reads it.
 */
export const DASHBOARD_RAIL_STEPS = {
    gap: 18,
    channel: 224 + 18,
    phoneCover: 112 + 12,
    phoneChannel: 152 + 12,
    phoneResume: 252 + 12,
} as const;
/** `--cover-rail-width` of each cover size (`_cover-size.scss`). */
export const DASHBOARD_RAIL_COVERS: Readonly<Record<CoverSize, number>> = {
    xsmall: 112,
    small: 140,
    medium: 172,
    large: 220,
};

/**
 * How many cards of a row a window `width` wide shows, at the most: those to
 * build first. « Reprendre » on a PC builds them all: its titles take one
 * line or two with no room kept, so one that waits could grow the row, and
 * move all that is under it, once built. A phone writes them on one line.
 */
export function dashboardRailShownCards(
    width: number,
    layout: DashboardRailLayout,
    resume: boolean,
    size: CoverSize = 'medium'
): number {
    const steps = DASHBOARD_RAIL_STEPS;
    const phone = width < PHONE_BELOW;
    if (resume && !phone) return Infinity;
    let step = (DASHBOARD_RAIL_COVERS[size] * 132) / 172 + steps.gap;
    if (layout === 'channel') step = phone ? steps.phoneChannel : steps.channel;
    else if (resume) step = steps.phoneResume;
    else if (phone) step = Math.min(step, steps.phoneCover);
    return Math.ceil(width / step);
}

/** Where the rows stood, kept from one launch to the next. */
export const DASHBOARD_RAIL_PLACES_STORAGE_KEY =
    'workspace-dashboard-rail-places-v1';
/** Kept once the page has settled, never while its rows still come in. */
const KEEP_PLACES_AFTER_MS = 1000;

/**
 * What the rows share: the window's size, read once and at each resize (a
 * phone's browser lays the page out to answer `innerWidth`: never in the
 * middle of the page's first render), the rows left scrolled sideways, and
 * where each row stood in its page at the last visit.
 */
@Injectable({ providedIn: 'root' })
export class DashboardRailWindow {
    readonly view = inject(DOCUMENT).defaultView;
    readonly leftScrolled = new Set<string>();
    width = this.view?.innerWidth ?? 0;
    private height = this.view?.innerHeight ?? 0;
    private readonly scrollMemory = inject(WorkspaceScrollMemoryService);
    /** From the page's top to each row's, in CSS pixels, by `testId`. */
    private readonly tops = keptPlaces();
    private keeping = 0;
    private readonly rows = new Map<
        Element,
        { readonly page: Element; readonly id: () => string | null }
    >();
    private observer?: IntersectionObserver;

    constructor() {
        const view = this.view;
        if (!view) return;
        const read = () => {
            this.width = view.innerWidth;
            this.height = view.innerHeight;
        };
        view.addEventListener('resize', read, { passive: true });
        inject(DestroyRef).onDestroy(() => {
            view.removeEventListener('resize', read);
            view.clearTimeout(this.keeping);
            this.observer?.disconnect();
        });
    }

    /**
     * Notes where a row stands once the browser has laid it out, then each
     * time it enters or leaves the window: nothing is read during a render.
     */
    watch(row: Element, id: () => string | null): () => void {
        const page = row.closest('.rails-page');
        if (!page || typeof IntersectionObserver === 'undefined')
            return () => undefined;
        this.observer ??= new IntersectionObserver((entries) =>
            this.note(entries)
        );
        this.rows.set(row, { page, id });
        this.observer.observe(row);
        return () => {
            this.rows.delete(row);
            this.observer?.unobserve(row);
        };
    }

    /**
     * Whether the window will open above this row: its place at the last
     * visit, or at the last launch, against the page's opening place, a
     * Back's included. A row never seen laid out counts as shown.
     */
    opensAbove(id: string | null): boolean {
        const top = id === null ? undefined : this.tops.get(id);
        return (
            top !== undefined &&
            top >= this.scrollMemory.openingTop() + this.height
        );
    }

    private note(entries: readonly IntersectionObserverEntry[]): void {
        for (const { target, boundingClientRect } of entries) {
            const row = this.rows.get(target);
            const id = row?.id();
            if (!row || !id) continue;
            this.tops.set(
                id,
                Math.round(
                    boundingClientRect.top -
                        row.page.getBoundingClientRect().top
                )
            );
        }
        const view = this.view;
        if (!view) return;
        view.clearTimeout(this.keeping);
        this.keeping = view.setTimeout(
            () => keepPlaces(this.tops),
            KEEP_PLACES_AFTER_MS
        );
    }
}

function keptPlaces(): Map<string, number> {
    try {
        return new Map<string, number>(
            JSON.parse(
                localStorage.getItem(DASHBOARD_RAIL_PLACES_STORAGE_KEY) ?? '[]'
            )
        );
    } catch {
        // Nothing kept, or not by us: every row counts as shown.
        return new Map();
    }
}

function keepPlaces(tops: ReadonlyMap<string, number>): void {
    try {
        localStorage.setItem(
            DASHBOARD_RAIL_PLACES_STORAGE_KEY,
            JSON.stringify([...tops])
        );
    } catch {
        // Storage full or refused: the next launch builds what it shows.
    }
}

/**
 * 5-ACCUEIL-F4: a row builds the cards its window shows, and the others right
 * after the page's first image. Home built up to 24 cards for each of its
 * rows at once: 1,860 elements, 37 to 40 ms of script and 15 to 18 ms of
 * styles of the 73 to 77 ms a return took (traces of 21 Dec 2026).
 *
 * A row left scrolled sideways builds them all at once: a Back puts it where
 * it was (`WorkspaceScrollMemoryService`), among the cards that would wait.
 *
 * 5-ACCUEIL-RANGEES-SOUS-L-ECRAN-F4: a row under the window builds one card
 * first, which alone gives it its height. A Home opened again still built
 * 1,367 elements before its first image, most of them out of sight: 54 to
 * 61 ms of script and 22 to 28 ms of styles (traces of 23 Dec 2026).
 *
 * 5-LANCEMENT-RANGEES-SOUS-L-ECRAN-F4: at a launch too, from the places the
 * last one kept. The first poster of « Reprendre », received at 617 ms, was
 * drawn at 686: the page built the cards of the rows under it meanwhile.
 */
export function dashboardRailFirstCards(
    rail: DashboardRailShown
): DashboardRailFirstCards {
    const shared = inject(DashboardRailWindow);
    const settings = inject(SettingsStore);
    const destroyRef = inject(DestroyRef);
    const view = shared.view;
    const row = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const painted = signal(!view);
    if (view) {
        let frame = 0;
        let timer = 0;
        let unwatch: (() => void) | undefined;
        // The frame's own callback runs before it is drawn; the task after
        // it, once it is.
        afterNextRender(() => {
            unwatch = shared.watch(row, rail.testId);
            frame = view.requestAnimationFrame(() => {
                timer = view.setTimeout(() => painted.set(true));
            });
        });
        destroyRef.onDestroy(() => {
            view.cancelAnimationFrame(frame);
            view.clearTimeout(timer);
            unwatch?.();
        });
    }
    destroyRef.onDestroy(() => {
        const id = rail.testId();
        if (id === null) return;
        if (rail.canScrollLeft()) shared.leftScrolled.add(id);
        else shared.leftScrolled.delete(id);
    });

    const built = computed(() => {
        const all = rail.items();
        const id = rail.testId();
        if (painted() || (id !== null && shared.leftScrolled.has(id)))
            return all;
        const shown = dashboardRailShownCards(
            shared.width,
            rail.layout(),
            rail.resume(),
            settings.coverSize?.()
        );
        // « Reprendre » on a PC has no height of its own: whole wherever it is.
        const first = shown !== Infinity && shared.opensAbove(id) ? 1 : shown;
        return all.length <= first ? all : all.slice(0, first);
    });
    const waiting = computed(() => rail.items().length - built().length);
    return {
        built,
        // The track's own gap stands before it, as before any card.
        room: computed(() =>
            waiting() > 0
                ? `calc(${waiting()} * (var(--rail-card-width) + var(--rail-gap)) - var(--rail-gap))`
                : null
        ),
        metaLine: computed(
            () =>
                rail.reserveMetaLine() ||
                (waiting() > 0 && rail.items().some(hasMetaLine))
        ),
    };
}

/** The template's own test for the line under a title. */
function hasMetaLine(card: DashboardRailCard): boolean {
    return !!(card.episodeBadge || card.remainingLabel || card.subtitle);
}
