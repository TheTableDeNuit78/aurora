import {
    effect,
    inject,
    linkedSignal,
    signal,
    untracked,
    type Signal,
} from '@angular/core';
import { StartupIntroStateService } from '@iptvnator/workspace/shell/util';
import { DASHBOARD_HERO_IMAGE_DECODER } from './dashboard-hero-image-decoder';
import { HERO_CLOCK_LAG_MS } from './dashboard-hero-rotation-clock';
import type { DashboardHeroSlide } from './dashboard-hero.utils';

/*
 * C261 (Hugo, 1 Dec 2026 at 03:36, on « La 2e image du titre à mi-temps dans
 * la vitrine de Films et Séries »: « Et la deuxième image, oui »).
 *
 * The old Aurora's Films showcase faded each title's picture to a second one
 * at half its time (`div.heroBgSuite`, `opacity 0.8s`). Here the second one is
 * the title's second-best TMDB backdrop with no text on it, at the size the
 * screen gives its first (`dashboardHeroBackdropUrl`), in Films' and Series'
 * showcase only — the home page keeps its one image. And better than the old
 * one: never a blank nor a half-drawn image (it is put on the page only once
 * decoded, and until then the first stays), nothing more fetched before the
 * first image is on screen, and it waits with the rotation when it pauses.
 *
 * The fade itself is CSS (`dashboard-hero-showcase.scss`, `.hero__second`):
 * an animation delayed by half the title's time, paused and resumed with the
 * fill and the slow zoom, so no timer and no change detection drive it.
 */

/**
 * The second image is asked for once the page is idle after its slide shows,
 * at the latest this long after: Films' first frames (its grid, its posters)
 * never share their time with it, and it still has the rest of the half
 * title's time to arrive.
 */
export const HERO_SECOND_IMAGE_IDLE_MS = 1_000;

/** What a slide's second image is judged against: the image it shows. */
export type DashboardHeroSecondImageSlide = Pick<
    DashboardHeroSlide,
    'id' | 'backdropUrl' | 'backdropSource'
>;

/**
 * Each slide's second image, by slide id: `seconds[index]` for
 * `slides[index]`, already at the size of the first. None for a slide that
 * shows no 16:9 backdrop (a poster, the plain ground), nor when the second
 * is the very image already on screen.
 */
export function dashboardHeroSecondImages(
    slides: readonly DashboardHeroSecondImageSlide[],
    seconds: readonly (string | null | undefined)[]
): ReadonlyMap<string, string> {
    const images = new Map<string, string>();
    slides.forEach((slide, index) => {
        const second = seconds[index];
        if (
            second &&
            slide.backdropSource === 'backdrop' &&
            slide.backdropUrl &&
            second !== slide.backdropUrl
        ) {
            images.set(slide.id, second);
        }
    });
    return images;
}

/** What the second image reads off the hero (the hero component itself). */
export interface DashboardHeroSecondImageView {
    /**
     * The showcase turns on its own: several titles, motion allowed. Not
     * turning (reduced motion, a single title), it keeps its first image,
     * as it keeps still without its slow zoom.
     */
    readonly canRotate: Signal<boolean>;
    /**
     * A phone held upright (`touchPhone()`): its card shows one image, so no
     * second one is fetched for nothing.
     */
    readonly phone?: Signal<boolean>;
    /** Each slide's second image (`dashboardHeroSecondImages`). */
    readonly presenter: {
        readonly secondImages: Signal<ReadonlyMap<string, string>>;
    };
}

export interface DashboardHeroSecondImage {
    /** The slide's second image, when the showcase shows one. */
    urlOf(slideId: string): string | null;
    /** Loaded and decoded: only then is its `<img>` put on the page. */
    isReady(url: string): boolean;
    /**
     * The slide is on an even turn: its fade takes its other name, which
     * starts it again from the first image (see `turns` below).
     */
    isAgain(slideId: string): boolean;
    /** The page could not show it after all: the first image stays. */
    markFailed(url: string): void;
    /**
     * Keeps the second image's fade on the active dot's fill time, when the
     * fill guard finds them apart (`HeroRotationClock`): a fill moved
     * forward after frames stood still, a layer put on the page late. Called
     * once the guard has set the fill's time.
     */
    follow(box: HTMLElement | undefined): void;
}

/** The first animation running on `selector` inside `box`, if any. */
function animationOf(
    box: HTMLElement | undefined,
    selector: string
): Animation | undefined {
    const element = box?.querySelector<HTMLElement>(selector);
    return typeof element?.getAnimations === 'function'
        ? element.getAnimations()[0]
        : undefined;
}

/** Runs once the page is idle (`HERO_SECOND_IMAGE_IDLE_MS` at the latest). */
function whenIdle(task: () => void): void {
    if (typeof requestIdleCallback === 'function') {
        requestIdleCallback(task, { timeout: HERO_SECOND_IMAGE_IDLE_MS });
    } else {
        task();
    }
}

/**
 * Created in the hero's injection context (a field initializer), from the
 * slide on screen and the hero itself.
 */
export function injectDashboardHeroSecondImage(
    activeId: Signal<string | null>,
    hero: DashboardHeroSecondImageView
): DashboardHeroSecondImage {
    const decodeImage = inject(DASHBOARD_HERO_IMAGE_DECODER);
    // The startup intro is still over the page: nothing is on screen yet.
    const introPlaying = inject(StartupIntroStateService).playing;
    const images = () => hero.presenter.secondImages();
    const shows = () => hero.canRotate() && !hero.phone?.();
    const ready = signal<ReadonlySet<string>>(new Set());
    const decoding = new Set<string>();
    // Each slide's turns on screen, counted. Between two turns its fade holds
    // where it is, so a title fading out keeps the image it showed; a new turn
    // renames the fade (`hero-second-in-a` / `-b`), which starts it again.
    const turns = linkedSignal<string | null, ReadonlyMap<string, number>>({
        source: activeId,
        computation: (id, previous) => {
            const counts = new Map(previous?.value);
            if (id) {
                counts.set(id, (counts.get(id) ?? 0) + 1);
            }
            return counts;
        },
    });

    const prepare = (url: string) => {
        if (ready().has(url) || decoding.has(url)) {
            return;
        }
        decoding.add(url);
        void decodeImage(url).then(
            () => {
                decoding.delete(url);
                ready.update((urls) => new Set(urls).add(url));
            },
            // A broken one never shows: the first image stays on screen. It
            // is tried again on the title's next turn.
            () => decoding.delete(url)
        );
    };

    // The slide on screen only, once it is: its first image is shown, and
    // nothing more is fetched while the page draws its first frames.
    effect(() => {
        const id = activeId();
        turns();
        const url =
            id && shows() && !introPlaying() ? images().get(id) : undefined;
        if (url) {
            untracked(() => whenIdle(() => prepare(url)));
        }
    });

    return {
        urlOf: (slideId) => (shows() ? (images().get(slideId) ?? null) : null),
        isReady: (url) => ready().has(url),
        isAgain: (slideId) => (turns().get(slideId) ?? 0) % 2 === 0,
        markFailed: (url) => {
            if (ready().has(url)) {
                ready.update((urls) => {
                    const next = new Set(urls);
                    next.delete(url);
                    return next;
                });
            }
        },
        follow: (box) => {
            const time = animationOf(
                box,
                '.hero__dot--active .hero__dot-fill'
            )?.currentTime;
            const animation = animationOf(
                box,
                '.hero__backdrop--active .hero__second'
            );
            const current = animation?.currentTime;
            if (
                animation &&
                typeof time === 'number' &&
                typeof current === 'number' &&
                Math.abs(current - time) > HERO_CLOCK_LAG_MS
            ) {
                animation.currentTime = time;
            }
        },
    };
}
