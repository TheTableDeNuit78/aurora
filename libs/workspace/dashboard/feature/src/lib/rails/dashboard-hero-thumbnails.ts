import { computed, signal, type Signal } from '@angular/core';
import type { DashboardHeroThumbnailRow } from './dashboard-hero-places';
import type { DashboardHeroSlide } from './dashboard-hero.utils';

/** One thumbnail of the PC's row, the same before its slide and after. */
export interface DashboardHeroThumbnail {
    readonly id: string;
    readonly title: string;
    readonly picture?: string | null;
    /** That picture is the title's wide image, not its poster. */
    readonly wide: boolean;
    readonly logo: boolean;
    readonly place: number;
}

/** What the row reads of the showcase, and asks of it. */
interface DashboardHeroOfThumbnails {
    readonly slides: Signal<DashboardHeroSlide[]>;
    readonly activeSlide: Signal<DashboardHeroSlide | null>;
    show(index: number): void;
}

/**
 * The PC's row of thumbnails. A thumbnail stands as soon as its title's wide
 * image is known; its slide comes once that image is decoded. Coming with
 * their slides, the five took their places one after the other for half a
 * second after a click on Series (25 Dec 2026, 5-SERIES-BOUGE-ENCORE-450MS-F8).
 */
export class DashboardHeroThumbnails {
    readonly all = computed<readonly DashboardHeroThumbnail[]>(() => {
        const { order, ahead } = this.row();
        return [
            ...this.hero.slides().map((slide, index) => ({
                id: slide.id,
                title: slide.title,
                picture: slide.backdropUrl,
                wide: slide.backdropSource === 'backdrop',
                logo: slide.contentType === 'live',
                place: order[index] ?? index,
            })),
            ...ahead.map((title) => ({ ...title, wide: true, logo: false })),
        ].sort((one, other) => one.place - other.place);
    });

    /** The places whose title has no picture to show yet: drawn empty. */
    readonly empty = computed(() => {
        const { waiting, ahead } = this.row();
        return waiting.filter(
            (place) => !ahead.some((title) => title.place === place)
        );
    });

    /** Every title, those still without a thumbnail too. */
    readonly count = computed(() => this.all().length + this.empty().length);

    /** Where the title on screen stands in `all`. */
    readonly active = computed(() => {
        const shown = this.hero.activeSlide()?.id;
        return Math.max(
            this.all().findIndex(({ id }) => id === shown),
            0
        );
    });

    /** Its place among every title, from 1. */
    readonly position = computed(
        () => (this.all()[this.active()]?.place ?? 0) + 1
    );

    /**
     * Picked before its slide came: the title to show as soon as it does.
     * No signal: `arrived` clears it while the shown title is worked out.
     */
    private wanted: string | null = null;

    /** The same pick, for the page: its click is seen at once. */
    private readonly picked = signal<string | null>(null);

    /** The thumbnail picked whose slide is still to come. */
    readonly awaited = computed(() => {
        const picked = this.picked();
        return this.row().ahead.some(({ id }) => id === picked) ? picked : null;
    });

    constructor(
        private readonly hero: DashboardHeroOfThumbnails,
        private readonly row: Signal<DashboardHeroThumbnailRow>
    ) {}

    /** Shows its title: at once, or once its wide image is decoded. */
    pick({ id }: DashboardHeroThumbnail): void {
        const index = this.hero.slides().findIndex((slide) => slide.id === id);
        this.wanted = index < 0 ? id : null;
        this.picked.set(this.wanted);
        if (index >= 0) {
            this.hero.show(index);
        }
    }

    /** The title picked ahead of its slide, among these for the first time. */
    arrived(slides: readonly DashboardHeroSlide[]): string | null {
        const wanted = slides.find(({ id }) => id === this.wanted);
        if (!wanted) {
            return null;
        }
        this.wanted = null;
        return wanted.id;
    }

    /** `step` thumbnails further round the row; says which one that is. */
    turn(step: number, from = this.pointed()): number {
        const all = this.all();
        const next = (from + step + all.length) % all.length;
        this.pick(all[next]);
        return next;
    }

    /** Roving arrows between the thumbnails, like a tab list. */
    onKeydown(event: KeyboardEvent, index: number): void {
        const step =
            event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
        if (step === 0 || this.all().length < 2) {
            return;
        }
        event.preventDefault();
        const next = this.turn(step, index);
        const group = (event.currentTarget as HTMLElement).parentElement;
        group?.querySelectorAll<HTMLButtonElement>('button')[next]?.focus();
    }

    private pointed(): number {
        const wanted = this.all().findIndex(({ id }) => id === this.wanted);
        return wanted >= 0 ? wanted : this.active();
    }
}
