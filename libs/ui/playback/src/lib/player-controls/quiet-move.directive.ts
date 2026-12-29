import {
    DestroyRef,
    Directive,
    ElementRef,
    inject,
    input,
    OnInit,
} from '@angular/core';

/**
 * Hears the pointer move over its element without the template
 * (5-LECTEUR-SOURIS-SANS-REVERIFIER-F7): a listener written there marks the
 * player and every component above it dirty, so each step of the mouse over a
 * film checked the whole page again. Heard here, only a signal that changes
 * asks for a check. The heard function is an input, never an output: listening
 * to an output in a template marks the page just the same.
 */
@Directive({ selector: '[appQuietMove]' })
export class QuietMoveDirective implements OnInit {
    readonly heard = input.required<(event: Event) => void>({
        alias: 'appQuietMove',
    });

    /** The gesture heard: `mousemove` leaves a sliding finger out. */
    readonly quietMoveOn = input<'pointermove' | 'mousemove'>('pointermove');
    private readonly element: HTMLElement = inject(ElementRef).nativeElement;
    private readonly destroyRef = inject(DestroyRef);

    ngOnInit(): void {
        const gesture = this.quietMoveOn();
        const move = (event: Event) => this.heard()(event);
        this.element.addEventListener(gesture, move, { passive: true });
        this.destroyRef.onDestroy(() =>
            this.element.removeEventListener(gesture, move)
        );
    }
}
