import { DestroyRef, Directive, inject, output } from '@angular/core';

/** A press this long is held, no longer a click. */
export const HOLD_DELAY_MS = 400;
/**
 * Between two steps of a held press, never less: each step of the subtitle
 * delay re-times every line of the file.
 */
export const HOLD_STEP_MS = 100;
/** The steps of a held press that count for one; the next ones go faster. */
export const HOLD_SLOW_STEPS = 10;
export const HOLD_FAST_STEP = 5;

/**
 * A button that steps a value (idea 19): a click emits 1; held, it emits 1
 * again and again, then {@link HOLD_FAST_STEP} at a time. The release, the
 * pointer leaving the button or the window losing focus stops it. The
 * keyboard clicks as on any button.
 */
@Directive({
    selector: 'button[appHoldRepeat]',
    host: {
        '(click)': 'onClick($event)',
        '(pointerdown)': 'onPress($event)',
        '(pointerup)': 'stop()',
        '(pointercancel)': 'stop()',
        '(pointerleave)': 'stop()',
        '(contextmenu)': 'onContextMenu($event)',
        '(window:blur)': 'stop()',
    },
})
export class HoldRepeatDirective {
    /** How many steps to take at once. */
    readonly steps = output<number>({ alias: 'appHoldRepeat' });
    private timer: ReturnType<typeof setTimeout> | null = null;
    /** The press in progress, or just released, already stepped. */
    private held = false;

    constructor() {
        inject(DestroyRef).onDestroy(() => this.stop());
    }

    onPress(event: PointerEvent): void {
        this.stop();
        this.held = false;
        if (event.button === 0) {
            this.timer = setTimeout(() => this.repeat(0), HOLD_DELAY_MS);
        }
    }

    onClick(event: MouseEvent): void {
        // The click that ends a held press is not one more step. A keyboard
        // click (detail 0) is never that one: the press may have ended
        // outside the button, without any click.
        const endsHeldPress = this.held && event.detail > 0;
        this.held = false;
        if (!endsHeldPress) {
            this.steps.emit(1);
        }
    }

    /** A finger held on a phone opens no menu over the repeat. */
    onContextMenu(event: Event): void {
        if (this.timer !== null) {
            event.preventDefault();
        }
    }

    stop(): void {
        if (this.timer !== null) {
            clearTimeout(this.timer);
            this.timer = null;
        }
    }

    private repeat(done: number): void {
        this.held = true;
        // Set before the emit: whoever takes the step may remove the button.
        this.timer = setTimeout(() => this.repeat(done + 1), HOLD_STEP_MS);
        this.steps.emit(done < HOLD_SLOW_STEPS ? 1 : HOLD_FAST_STEP);
    }
}
