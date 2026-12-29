import {
    ElementRef,
    Injector,
    type Signal,
    afterNextRender,
    effect,
    inject,
    untracked,
} from '@angular/core';

/**
 * The old sheet's list, each time the season changed: up 8 px and faded in,
 * 260 ms on Aurora's ease-out (SeriesDetailPage.tsx:340-357,
 * fiche-serie.md:96-98) — not when the sheet opens, nor with reduced motion.
 */
const SEASON_FADE_KEYFRAMES: Keyframe[] = [
    { opacity: 0, transform: 'translateY(8px)' },
    { opacity: 1, transform: 'none' },
];
const SEASON_FADE_TIMING: KeyframeAnimationOptions = {
    duration: 260,
    // 16 ms in: the new season shows in the first frame after the click.
    delay: -16,
    easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)',
};
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export interface SeasonFadeSource {
    readonly selectedSeason: Signal<string | undefined>;
    readonly seriesId: Signal<number>;
}

/**
 * Fades the season container's episode list (`.content-container`) in each
 * time the same series changes season. The season on screen is kept per
 * series: the component is reused across detail navigations, and another
 * series' first season is an opening, not a change. The fade starts in the
 * render that draws the new season's rows, before they paint; a new change
 * cancels the one still running. Must be created in an injection context.
 */
export function createSeasonFadeState(source: SeasonFadeSource): void {
    const host = inject<ElementRef<HTMLElement>>(ElementRef);
    const injector = inject(Injector);
    let running: Animation | null = null;
    let shown: { series: number; season: string } | null = null;

    const fadeIn = (): void => {
        if (
            typeof matchMedia === 'function' &&
            matchMedia(REDUCED_MOTION_QUERY).matches
        ) {
            return;
        }
        afterNextRender(
            () => {
                const list =
                    host.nativeElement.querySelector<HTMLElement>(
                        '.content-container'
                    );
                if (!list || typeof list.animate !== 'function') {
                    return;
                }
                running?.cancel();
                running = list.animate(
                    SEASON_FADE_KEYFRAMES,
                    SEASON_FADE_TIMING
                );
            },
            { injector }
        );
    };

    effect(() => {
        const season = source.selectedSeason();
        const series = source.seriesId();
        const before = shown;
        shown = season ? { series, season } : null;
        if (
            season &&
            before &&
            before.series === series &&
            before.season !== season
        ) {
            untracked(fadeIn);
        }
    });
}
