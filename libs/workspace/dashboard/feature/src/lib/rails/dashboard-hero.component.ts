import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    effect,
    ElementRef,
    inject,
    linkedSignal,
    signal,
    untracked,
    viewChild,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import {
    PORTAL_SHEET_PREFETCH,
    sheetTargetOfLink,
} from '@iptvnator/portal/shared/util';
import {
    MetaChipComponent,
    SheetPrefetchDirective,
} from '@iptvnator/ui/components';
import {
    StartupIntroStateService,
    touchPhone,
    WorkspaceBarOverlayService,
} from '@iptvnator/workspace/shell/util';
import { DASHBOARD_HERO_IMAGE_DECODER } from './dashboard-hero-image-decoder';
import { DashboardHeroPhoneComponent } from './dashboard-hero-phone.component';
import { MODIFIER_KEYS } from './dashboard-hero-modifier-keys';
import {
    DASHBOARD_HERO_CLOCK,
    HERO_CLOCK_CHECK_MS,
    HeroRotationClock,
    heroClockCatchUp,
} from './dashboard-hero-rotation-clock';
import { injectDashboardHeroSecondImage } from './dashboard-hero-second-image';
import { DashboardHeroSlidesPresenter } from './dashboard-hero-slides.presenter';
import { HERO_ROTATION_MS } from './dashboard-hero-slides.utils';
import { DashboardHeroVignetteDirective } from './dashboard-hero-vignette.directive';
import type { DashboardHeroSlide } from './dashboard-hero.utils';

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** A slide id is `kind:title`; the title part names what is on screen. */
function heroSlideTitleKey(id: string): string {
    return id.slice(id.indexOf(':') + 1);
}

/**
 * Cinematic dashboard hero: a full-bleed backdrop that rotates between an
 * unfinished title, a favourite channel on air now and a few discovery
 * picks (see `pickDashboardHeroSources`).
 *
 * Rotation is driven by the active dot's CSS fill animation: its
 * `animationend` advances the slide, so pausing (the pause button, keyboard
 * focus inside the hero) is just `animation-play-state: paused` and resumes
 * where it stopped. With `prefers-reduced-motion` there is no animation and
 * therefore no auto-advance; the dots still switch slides.
 *
 * Never under the pointer, nor after a click: the pointer crossing the hero
 * held its fill and a title lasted longer than its 6 s (Hugo, 18 Nov 2026 at
 * 00:01: « la barre s'arrete quelques secondes puis repart »). His choice for
 * the old Aurora's showcase already (C1012 B, 30 Oct 2026); Jellyfin's Media
 * Bar has `PauseOnHover = false`; WCAG 2.2.2 does not count a stop that
 * lasts only while the pointer is there as a pause — the button gives it.
 *
 * The active slide is tracked by id, so a slide that arrives late (the live
 * slide waits for its EPG answer) never yanks the user off the current one.
 *
 * Nothing runs under the startup intro: the app boots beneath it, so the
 * first title's 6 s ran unseen and the showcase opened on another one, or
 * on a title a late slide had pushed to second place (Hugo, 18 Nov 2026 at
 * 02:13: « il ne commence pas au premier […] il attend pas que l'intro se
 * fini »). While it plays, the rotation holds and the first slide is the one
 * on screen; its 6 s start when the intro has gone.
 * Every slide is laid out and only the active one is shown, so the hero is
 * as tall as its tallest slide and a rotation never resizes it.
 *
 * The hero is a focusable region: ←/→ switch slides, Enter follows the
 * primary action. Rotation also pauses while the document is hidden.
 */
@Component({
    selector: 'lib-dashboard-hero',
    imports: [
        DashboardHeroPhoneComponent,
        DashboardHeroVignetteDirective,
        MatIcon,
        MetaChipComponent,
        RouterLink,
        SheetPrefetchDirective,
        TranslatePipe,
    ],
    templateUrl: './dashboard-hero.component.html',
    styleUrls: [
        './dashboard-hero.component.scss',
        './dashboard-hero-showcase.scss',
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [DashboardHeroSlidesPresenter],
    host: {
        '[style.--hero-rotation-ms]': 'rotationMs + "ms"',
    },
})
export class DashboardHeroComponent {
    readonly presenter = inject(DashboardHeroSlidesPresenter);
    readonly slides = this.presenter.slides;
    readonly rotationMs = HERO_ROTATION_MS;
    /** A phone held upright: the titles as cards the finger slides. */
    readonly phone = touchPhone();
    /** The startup intro is still over the page (`main.ts`). */
    private readonly introPlaying = inject(StartupIntroStateService).playing;
    private readonly sheetPrefetch = inject(PORTAL_SHEET_PREFETCH, {
        optional: true,
    });

    /**
     * C145 d2: the sheet a button of the showcase opens — every one opens
     * the title's sheet, « Lire » plays it there — asked ahead once the
     * pointer rests on it (`urgent` once pressed).
     */
    prefetchLink(link: readonly string[], urgent: boolean): void {
        const target = this.sheetPrefetch && sheetTargetOfLink(link);
        if (target) this.sheetPrefetch?.prefetch(target, urgent);
    }

    /**
     * The slide on screen, by id. Pinned to the first slide as soon as one
     * is seen, so a late slide inserted ahead of it cannot take its place;
     * if the active slide itself disappears, the one now at its position
     * takes over. Under the startup intro nothing is seen yet: the first
     * slide, whichever it is now, is the one on screen.
     */
    private readonly activeId = linkedSignal<
        { slides: DashboardHeroSlide[]; introPlaying: boolean },
        string | null
    >({
        source: () => ({
            slides: this.slides(),
            introPlaying: this.introPlaying(),
        }),
        computation: ({ slides, introPlaying }, previous) => {
            if (introPlaying) {
                return slides[0]?.id ?? null;
            }
            const currentId = previous?.value ?? null;
            if (currentId && slides.some((slide) => slide.id === currentId)) {
                return currentId;
            }
            // The same title under another kind stays on screen: the
            // showcase's star turns an added film into a favorite.
            const title = currentId && heroSlideTitleKey(currentId);
            const moved = title
                ? slides.find((slide) => heroSlideTitleKey(slide.id) === title)
                : undefined;
            if (moved) {
                return moved.id;
            }
            const previousIndex =
                previous?.source.slides.findIndex(
                    (slide) => slide.id === currentId
                ) ?? -1;
            const index = Math.min(
                Math.max(previousIndex, 0),
                slides.length - 1
            );
            return slides[index]?.id ?? null;
        },
    });
    /** Keyboard focus inside the hero (a focus that follows a click is not). */
    private readonly focusWithin = signal(false);
    /** The last gesture before a focus was a key, not a pointer press. */
    private keyboardModality = false;
    /** Keyboard focus held the hero when the focus last left the page. */
    private focusWithinBeforeLeaving = false;
    /** The window just came back: its next focus is given back, not moved. */
    private windowReturning = false;
    private readonly documentHidden = signal(false);
    readonly userPaused = signal(false);
    readonly reducedMotion = signal(false);

    readonly activeIndex = computed(() => {
        const index = this.slides().findIndex(
            (slide) => slide.id === this.activeId()
        );
        return index >= 0 ? index : 0;
    });

    readonly activeSlide = computed(
        () => this.slides()[this.activeIndex()] ?? null
    );

    readonly canRotate = computed(
        () => this.slides().length > 1 && !this.reducedMotion()
    );

    /**
     * The sharp posters already loaded and decoded: only those are put on the
     * page. An `<img>` laid out before its file arrived was a 0×0 box that
     * then grew into place, a layout shift (launch journey, settled score
     * 0.013, fenêtre 1, 17 Nov 2026); added once decoded, it appears whole
     * at its size. The slide on screen is decoded first, then the next one,
     * ahead of its turn: `show()` puts it on the page in the same change as
     * its slide. Published when its own decode ended, it cost one change
     * detection per slide (launch journey, idle ticks 5 → 9, 17 Nov 2026).
     */
    readonly readyPosters = signal<ReadonlySet<string>>(new Set());
    private readonly decodeImage = inject(DASHBOARD_HERO_IMAGE_DECODER);
    /** Decoded, maybe not on the page yet (its slide has not come). */
    private readonly decodedPosters = new Set<string>();
    /** Each poster is decoded once; a failed one is tried again next time. */
    private readonly posterDecodes = new Map<string, Promise<boolean>>();

    readonly paused = computed(
        () =>
            this.userPaused() ||
            this.focusWithin() ||
            this.documentHidden() ||
            this.introPlaying()
    );

    /** The showcase (or its skeleton) and the pixel at its top. */
    private readonly heroBox = viewChild<ElementRef<HTMLElement>>('heroBox');
    private readonly heroTopMark =
        viewChild<ElementRef<HTMLElement>>('heroTopMark');
    private readonly barOverlay = inject(WorkspaceBarOverlayService);
    /** The wall clock of the title on screen (see `HeroRotationClock`). */
    private readonly rotationClock = new HeroRotationClock(
        inject(DASHBOARD_HERO_CLOCK)
    );
    /** C261: Films' and Series' second image, faded in at half time. */
    readonly secondImage = injectDashboardHeroSecondImage(this.activeId, this);

    constructor() {
        effect(() => {
            this.activeId();
            untracked(() => this.rotationClock.restart(this.paused()));
        });
        effect(() => {
            const paused = this.paused();
            untracked(() => this.rotationClock.setPaused(paused));
        });
        // Only while the fill runs. The app is zoneless: a tick of this
        // timer starts no change detection.
        effect((onCleanup) => {
            if (
                typeof window === 'undefined' ||
                !this.canRotate() ||
                this.paused()
            ) {
                return;
            }
            const timer = window.setInterval(
                () => this.keepRotationClock(),
                HERO_CLOCK_CHECK_MS
            );
            onCleanup(() => window.clearInterval(timer));
        });
        // Tells the top bar whether the showcase is under it: it then loses
        // its background, as the old Aurora's did over its showcase.
        effect((onCleanup) => {
            const box = this.heroBox()?.nativeElement;
            const mark = this.heroTopMark()?.nativeElement;
            if (box && mark) {
                onCleanup(this.barOverlay.watch(this, box, mark));
            }
        });
        effect(() => {
            const slides = this.slides();
            const index = this.activeIndex();
            const current = sharpPosterUrl(slides[index]);
            const next =
                slides.length > 1
                    ? sharpPosterUrl(slides[(index + 1) % slides.length])
                    : null;
            untracked(() => {
                // The next one never competes with the one on screen.
                const prepareNext = () => {
                    if (next && next !== current) {
                        void this.preparePoster(next);
                    }
                };
                if (current) {
                    void this.preparePoster(current).then(prepareNext);
                } else {
                    prepareNext();
                }
            });
        });
        if (typeof document !== 'undefined') {
            const onVisibility = () =>
                this.documentHidden.set(document.visibilityState === 'hidden');
            onVisibility();
            document.addEventListener('visibilitychange', onVisibility);
            // Captured, so it is known before the focus the gesture moves.
            const onKey = (event: KeyboardEvent) => {
                if (!MODIFIER_KEYS.has(event.key)) {
                    this.keyboardModality = true;
                }
            };
            const onPointer = () => (this.keyboardModality = false);
            // The window gets its focus before the element it gives it back
            // to (D2, Hugo, 18 Nov 2026 at 14:17: the bar stayed stopped
            // after Alt+Tab). The CDK's `FocusMonitor` does the same.
            const onWindowFocus = () => {
                this.windowReturning = true;
                window.setTimeout(() => (this.windowReturning = false));
            };
            document.addEventListener('keydown', onKey, true);
            document.addEventListener('pointerdown', onPointer, true);
            window.addEventListener('focus', onWindowFocus);
            inject(DestroyRef).onDestroy(() => {
                document.removeEventListener('visibilitychange', onVisibility);
                document.removeEventListener('keydown', onKey, true);
                document.removeEventListener('pointerdown', onPointer, true);
                window.removeEventListener('focus', onWindowFocus);
            });
        }
        const media =
            typeof window !== 'undefined' && window.matchMedia
                ? window.matchMedia(REDUCED_MOTION_QUERY)
                : null;
        if (media) {
            this.reducedMotion.set(media.matches);
            const onChange = (event: MediaQueryListEvent) =>
                this.reducedMotion.set(event.matches);
            media.addEventListener('change', onChange);
            inject(DestroyRef).onDestroy(() =>
                media.removeEventListener('change', onChange)
            );
        }
    }

    show(index: number): void {
        const slide = this.slides()[index];
        if (slide) {
            // Decoded ahead: on the page with its slide, in one change.
            const url = sharpPosterUrl(slide);
            if (url && this.decodedPosters.has(url)) {
                this.publishPoster(url);
            }
            this.activeId.set(slide.id);
        }
    }

    /** Resolves true once decoded; false when it failed (it stays off). */
    private preparePoster(url: string): Promise<boolean> {
        let decoding = this.posterDecodes.get(url);
        if (!decoding) {
            decoding = this.decodeImage(url).then(
                () => {
                    this.decodedPosters.add(url);
                    return true;
                },
                // A broken poster stays off the page; its blurred wash
                // reports the failure (`markImageFailed`).
                () => {
                    this.posterDecodes.delete(url);
                    return false;
                }
            );
            this.posterDecodes.set(url, decoding);
        }
        return decoding.then((decoded) => {
            // Only the slide on screen: the next one waits for `show()`.
            const active = this.activeSlide();
            if (decoded && active && sharpPosterUrl(active) === url) {
                this.publishPoster(url);
            }
            return decoded;
        });
    }

    private publishPoster(url: string): void {
        if (!this.readyPosters().has(url)) {
            this.readyPosters.update((ready) => new Set(ready).add(url));
        }
    }

    /**
     * A fill that fell behind the wall clock (no frame drawn for a while)
     * moves forward to the time really spent; at its end, its
     * `animationend` shows the next title, on time.
     */
    keepRotationClock(): void {
        if (!this.canRotate() || this.paused()) {
            return;
        }
        const fill = this.heroBox()?.nativeElement.querySelector<HTMLElement>(
            '.hero__dot--active .hero__dot-fill'
        );
        const animation =
            typeof fill?.getAnimations === 'function'
                ? fill.getAnimations()[0]
                : undefined;
        if (!animation) {
            return;
        }
        const current = animation.currentTime;
        const end = animation.effect?.getComputedTiming().endTime;
        const target = heroClockCatchUp(
            this.rotationClock.elapsed(),
            typeof current === 'number' ? current : null,
            typeof end === 'number' ? end : null
        );
        if (target !== null) {
            animation.currentTime = target;
        }
        // C261: the second image keeps the fill's time.
        this.secondImage.follow(this.heroBox()?.nativeElement);
    }

    /** The active dot's fill animation finished: time for the next slide. */
    onRotationTick(): void {
        if (!this.canRotate() || this.paused()) {
            return;
        }
        this.show((this.activeIndex() + 1) % this.slides().length);
    }

    togglePaused(): void {
        if (!this.userPaused()) {
            this.userPaused.set(true);
            return;
        }
        // An explicit Play wins over the implicit pause: the keyboard focus
        // is on this very button, so it would otherwise keep the rotation
        // stopped. It re-arms on the next focus move.
        this.userPaused.set(false);
        this.focusWithin.set(false);
    }

    /**
     * W3C carousel: keyboard focus inside holds the rotation; a click does
     * not. A focus a returning window gives back keeps the pause it had.
     */
    onFocusIn(): void {
        if (this.windowReturning) {
            this.windowReturning = false;
            this.focusWithin.set(this.focusWithinBeforeLeaving);
            return;
        }
        if (this.keyboardModality) {
            this.focusWithin.set(true);
        }
    }

    onFocusOut(event: FocusEvent): void {
        const host = event.currentTarget as HTMLElement | null;
        const next = event.relatedTarget as Node | null;
        if (!host || !next || !host.contains(next)) {
            if (!next) {
                this.focusWithinBeforeLeaving = this.focusWithin();
            }
            this.focusWithin.set(false);
        }
    }

    /**
     * On the hero region itself: ←/→ switch slides, Enter follows the
     * primary action. Buttons and dots inside keep their own keys.
     */
    onHeroKeydown(event: KeyboardEvent): void {
        if (event.target !== event.currentTarget) {
            return;
        }
        const count = this.slides().length;
        if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
            if (count < 2) {
                return;
            }
            event.preventDefault();
            const step = event.key === 'ArrowRight' ? 1 : -1;
            this.show((this.activeIndex() + step + count) % count);
            return;
        }
        if (event.key === 'Enter') {
            event.preventDefault();
            // Every slide is in the DOM; the inactive ones are inert.
            (event.currentTarget as HTMLElement)
                .querySelector<HTMLElement>(
                    '.hero__content:not([inert]) .hero__button--primary'
                )
                ?.click();
        }
    }

    /** The slide shows its poster whole and sharp on the right (see the template). */
    readonly showsSharpPoster = showsSharpPoster;

    /** The slide's text stands over a picture: a 16:9 backdrop or a live stage. */
    readonly isOnArt = isOnArt;

    /** Roving arrows between the dots, like a tab list. */
    onDotKeydown(event: KeyboardEvent, index: number): void {
        const count = this.slides().length;
        const step =
            event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
        if (step === 0 || count < 2) {
            return;
        }
        event.preventDefault();
        const next = (index + step + count) % count;
        this.show(next);
        const group = (event.currentTarget as HTMLElement).parentElement;
        group?.querySelectorAll<HTMLButtonElement>('button')[next]?.focus();
    }
}

/** A title with no 16:9 backdrop: its poster stands on the right, whole. */
function showsSharpPoster(slide: DashboardHeroSlide): boolean {
    return (
        slide.backdropSource === 'poster' &&
        slide.contentType !== 'live' &&
        !!slide.backdropUrl
    );
}

/**
 * Over a 16:9 backdrop or a live channel's stage, the text gets a soft shade
 * behind it (`.hero__content--on-art`); a poster's darkened wash and the
 * no-image ground are dark enough on their own.
 */
function isOnArt(slide: DashboardHeroSlide): boolean {
    return (
        slide.contentType === 'live' ||
        (slide.backdropSource === 'backdrop' && !!slide.backdropUrl)
    );
}

/** The sharp poster a slide stands on the right, or null. */
function sharpPosterUrl(slide: DashboardHeroSlide | undefined): string | null {
    return slide && showsSharpPoster(slide)
        ? (slide.backdropUrl ?? null)
        : null;
}
