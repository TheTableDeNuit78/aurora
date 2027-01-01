import {
    afterNextRender,
    afterRenderEffect,
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    ElementRef,
    inject,
    input,
    linkedSignal,
    output,
    viewChild,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import type { SheetOpening } from '@iptvnator/portal/shared/util';
import { SheetPrefetchDirective } from '@iptvnator/ui/components';
import { playsTitle } from './dashboard-hero-actions';
import {
    heroPhoneIndexAt,
    heroPhonePill,
    heroPhoneWash,
} from './dashboard-hero-phone.utils';
import { HERO_THUMBNAILS_ALL_SHOWN } from './dashboard-hero-places';
import type { DashboardHeroSlide } from './dashboard-hero.utils';

/** Without `scrollend`, the track is at rest once no scroll came for this long. */
const SCROLL_REST_MS = 120;

/** A link of a card asked ahead, as the PC's buttons ask it (`prefetchLink`). */
export interface DashboardHeroPhonePrefetch extends SheetOpening {
    readonly urgent: boolean;
    /** Its touch starts the title (« Lire »), never its page alone. */
    readonly plays?: boolean;
}

/**
 * The showcase on a phone held upright (Hugo, 7 Dec 2026 at 19:53, #2170:
 * « fait les autres ecrans de telephone »): one card per title in a row the
 * finger slides, snapped, its neighbours showing on both sides; under it, a
 * bar per title, the shown one filling for the title's time.
 *
 * It owns no state: the hero (`DashboardHeroComponent`) keeps the shown
 * title, the pause and the rotation, as on the PC. The hand's choice goes up
 * as `selected` once the track is at rest; a title shown from elsewhere (the
 * next one, a touched bar) brings the track to its card. Its buttons call
 * what the PC's call (`favoriteToggled`, `imageFailed`, `prefetched`).
 *
 * The shown bar and its fill also carry the PC's names
 * (`hero__dot--active`, `hero__dot-fill`): the hero's wall-clock guard
 * (`keepRotationClock`) keeps this fill on time as it keeps the PC's.
 */
@Component({
    selector: 'lib-dashboard-hero-phone',
    imports: [MatIcon, RouterLink, SheetPrefetchDirective, TranslatePipe],
    templateUrl: './dashboard-hero-phone.component.html',
    styleUrl: './dashboard-hero-phone.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardHeroPhoneComponent {
    readonly slides = input.required<readonly DashboardHeroSlide[]>();
    readonly activeIndex = input.required<number>();
    /** The fill holds (the round, the app hidden, the intro playing…). */
    readonly paused = input(false);
    /** The user's own pause: the round then offers to play. */
    readonly userPaused = input(false);
    /** More than one title and motion allowed: the fill runs. */
    readonly canRotate = input(false);
    readonly reducedMotion = input(false);
    /** The bars' places: a title still off screen keeps its own. */
    readonly bars = input(HERO_THUMBNAILS_ALL_SHOWN);

    readonly selected = output<number>();
    readonly pauseToggled = output<void>();
    readonly rotationEnded = output<void>();
    /** A star touched: the title's id, for `presenter.toggleFavorite`. */
    readonly favoriteToggled = output<string>();
    /** An image that did not load, for `presenter.markImageFailed`. */
    readonly imageFailed = output<string>();
    readonly prefetched = output<DashboardHeroPhonePrefetch>();

    readonly pillOf = heroPhonePill;
    readonly playsTitle = playsTitle;
    readonly washOf = heroPhoneWash;

    /** The titles shown so far: their pictures stay for the next fade. */
    readonly shownIds = linkedSignal<string | null, ReadonlySet<string>>({
        source: () => this.slides()[this.activeIndex()]?.id ?? null,
        computation: (id, previous) =>
            new Set([...(previous?.value ?? []), ...(id === null ? [] : [id])]),
    });

    /**
     * The shown title's bar is filled, running or standing still. About to
     * run, it waits for a second title: full, it would start again from nothing.
     */
    readonly fillShown = computed(
        () =>
            this.canRotate() ||
            this.reducedMotion() ||
            this.bars().waiting.length === 0
    );

    private readonly track =
        viewChild.required<ElementRef<HTMLElement>>('track');
    /** The title the track was last brought to. */
    private shownId: string | null = null;

    constructor() {
        // After the cards are laid out, before they are painted: a title
        // shown from elsewhere glides in; the same title, moved by one that
        // arrived late ahead of it, is put back under the finger at once.
        afterRenderEffect(() => {
            const index = this.activeIndex();
            const id = this.slides()[index]?.id ?? null;
            const glide =
                this.shownId !== null &&
                id !== this.shownId &&
                !this.reducedMotion();
            this.shownId = id;
            this.bringIntoView(index, glide ? 'smooth' : 'auto');
        });
        const destroyRef = inject(DestroyRef);
        afterNextRender(() => {
            this.listenToTheHand(destroyRef);
            this.comeBackToTheCard(destroyRef);
        });
    }

    /**
     * 5-TEL-ONGLETS-LENTS-F5: the router keeps the page out of the document,
     * where the track loses its place, then puts it back: the first card stood
     * over the shown title's bar. Before the image that shows the page again.
     */
    private comeBackToTheCard(destroyRef: DestroyRef): void {
        if (typeof ResizeObserver === 'undefined') return;
        const track = this.track().nativeElement;
        let away = false;
        const observer = new ResizeObserver(() => {
            const shown = track.clientWidth > 0;
            if (shown && away) this.bringIntoView(this.activeIndex(), 'auto');
            away = !shown;
        });
        observer.observe(track);
        destroyRef.onDestroy(() => observer.disconnect());
    }

    /** The track at rest after the hand moved it: its card is the shown one. */
    private listenToTheHand(destroyRef: DestroyRef): void {
        const track = this.track().nativeElement;
        let restTimer: ReturnType<typeof setTimeout> | undefined;
        const atRest = () => this.followTheHand(track);
        const native = 'onscrollend' in track;
        const type = native ? 'scrollend' : 'scroll';
        const listener = native
            ? atRest
            : () => {
                  clearTimeout(restTimer);
                  restTimer = setTimeout(atRest, SCROLL_REST_MS);
              };
        track.addEventListener(type, listener, { passive: true });
        destroyRef.onDestroy(() => {
            track.removeEventListener(type, listener);
            clearTimeout(restTimer);
        });
    }

    private followTheHand(track: HTMLElement): void {
        const cards = this.cardsOf(track);
        if (cards.length === 0) {
            return;
        }
        const margin = cards[0].offsetLeft;
        const index = heroPhoneIndexAt(
            track.scrollLeft,
            cards.map((card) => card.offsetLeft - margin)
        );
        if (index !== this.activeIndex()) {
            // Already under the finger: no glide back to it.
            this.shownId = this.slides()[index]?.id ?? null;
            this.selected.emit(index);
        }
    }

    private bringIntoView(index: number, behavior: ScrollBehavior): void {
        const track = this.track().nativeElement;
        const card = this.cardsOf(track)[index];
        if (!card || typeof track.scrollTo !== 'function') {
            return;
        }
        // Centred, where the snap holds it.
        track.scrollTo({
            left:
                card.offsetLeft + card.offsetWidth / 2 - track.clientWidth / 2,
            behavior,
        });
    }

    private cardsOf(track: HTMLElement): HTMLElement[] {
        return Array.from(
            track.querySelectorAll<HTMLElement>('.hero-phone__card')
        );
    }
}
