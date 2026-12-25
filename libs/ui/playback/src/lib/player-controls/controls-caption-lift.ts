import { type ElementRef, type Signal, effect } from '@angular/core';

/**
 * The room the dock takes, in px (its height and its bottom gap), on the
 * player surface while the dock shows; absent otherwise. The lines sit at
 * least that far up, never lower than their usual 3em (the player's scss).
 */
export const CAPTIONS_LIFT_PROPERTY = '--player-captions-lift';

/** What the player controls give the subtitle rule. */
export interface CaptionLiftControls {
    readonly playerSurface: Signal<HTMLElement | null>;
    readonly controlsAreVisible: Signal<boolean>;
    /** The dock (timeline and buttons); absent while the controls are off. */
    readonly dock: Signal<ElementRef<HTMLElement> | undefined>;
}

/**
 * The room the dock takes at the bottom of the surface: its height plus its
 * distance to the bottom edge. Layout values only, so the dock's own
 * slide-in (a transform) never shortens the lift halfway through.
 */
export function dockClearance(dock: HTMLElement): number {
    const view = dock.ownerDocument.defaultView;
    const bottom = Number.parseFloat(view?.getComputedStyle(dock).bottom ?? '');
    return Math.max(
        0,
        Math.round(dock.offsetHeight + (Number.isFinite(bottom) ? bottom : 0))
    );
}

/**
 * 3R-ST-SOUS-LA-BARRE (3 Dec 2026, seen in the exe on a relayed film): the
 * element draws its subtitle lines itself, 3em up from the bottom of the
 * picture, and the dock, taller than that on a small player, covered them
 * whenever it showed. While the dock shows, the surface carries the dock's
 * measured room in {@link CAPTIONS_LIFT_PROPERTY}; the player's stylesheet
 * keeps the lines at least that high, and lets them back down to their 3em
 * when the dock hides. Measured, not a fixed em: the line clears the dock at
 * any player size, compact dock and fullscreen included.
 *
 * An inherited custom property, never a class: a class set on an ancestor of
 * the <video> does not restyle the line already drawn inside it — in the e2e
 * the class went and the line stayed up — while a changed inherited value
 * reaches it at once. Call it from an injection context.
 */
export function liftCaptionsAboveDock(controls: CaptionLiftControls): void {
    effect((onCleanup) => {
        const surface = controls.playerSurface();
        const dock = controls.dock()?.nativeElement;
        if (!surface || !dock || !controls.controlsAreVisible()) {
            return;
        }
        const measure = () =>
            surface.style.setProperty(
                CAPTIONS_LIFT_PROPERTY,
                `${dockClearance(dock)}px`
            );
        // The dock grows or shrinks with the layout (compact, fullscreen).
        // The observer speaks first once the page is laid out, before that
        // same image: read here, the page was laid out twice for one channel
        // (5-DIRECT-PROGRAMME-AUTRE-CHAINE-DEUX-IMAGES-F8).
        const observer =
            typeof ResizeObserver === 'function'
                ? new ResizeObserver(measure)
                : null;
        const { __f8 } = globalThis as { __f8?: string };
        if (!observer || !__f8?.includes('dock')) measure();
        observer?.observe(dock);
        onCleanup(() => {
            observer?.disconnect();
            surface.style.removeProperty(CAPTIONS_LIFT_PROPERTY);
        });
    });
}
