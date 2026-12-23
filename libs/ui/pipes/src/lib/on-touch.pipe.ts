import { Pipe, PipeTransform } from '@angular/core';

/** A touch screen as the only pointer: a phone, held either way. */
const TOUCH_ONLY_MEDIA = '(hover: none) and (pointer: coarse)';

/**
 * A button's hint that names a key (« … (Ctrl+B) »), and what a phone says
 * in its place: a finger kept on the button shows the hint there too, and a
 * phone has no such key (3R-TEL-BULLES-CTRL-F8).
 *
 * `[matTooltip]="hint | onTouch: label"`, with the button's own accessible
 * name as `label`. Turning a phone does not change the answer: read once.
 */
@Pipe({ name: 'onTouch' })
export class OnTouchPipe implements PipeTransform {
    private readonly touchOnly =
        typeof globalThis.matchMedia === 'function' &&
        globalThis.matchMedia(TOUCH_ONLY_MEDIA).matches;

    transform(hint: string, label: string): string {
        return this.touchOnly ? label : hint;
    }
}
