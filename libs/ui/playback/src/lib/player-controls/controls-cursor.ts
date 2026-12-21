import { Signal, effect } from '@angular/core';

/** What the player controls give the pointer rule. */
export interface CursorControls {
    readonly playerSurface: Signal<HTMLElement | null>;
    readonly hideCursor: Signal<boolean>;
}

/**
 * Hides the pointer over the player surface while the controls are hidden,
 * and gives the surface back its own cursor when they return. Moved out of
 * the controls unchanged, so that the component stays under its line limit;
 * call it from an injection context (the component's constructor).
 */
export function hideCursorOnSurface(controls: CursorControls): void {
    effect((onCleanup) => {
        const surface = controls.playerSurface();
        if (!surface || !controls.hideCursor()) {
            return;
        }
        const previousCursor = surface.style.cursor;
        surface.style.cursor = 'none';
        onCleanup(() => {
            if (surface.style.cursor === 'none') {
                surface.style.cursor = previousCursor;
            }
        });
    });
}
