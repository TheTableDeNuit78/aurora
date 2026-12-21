import { DOCUMENT } from '@angular/common';
import {
    computed,
    DestroyRef,
    effect,
    inject,
    signal,
    type TemplateRef,
    type ViewContainerRef,
} from '@angular/core';

/** What the inline player hands over: its stage and the lock's face. */
export interface InlinePlayerFullscreenParts {
    /** The stage (`#stageViewport`) on a phone; null elsewhere (the PC). */
    stage(): HTMLElement | null;
    /** The lock's face for fullscreen (`#fullscreenLock`). */
    template(): TemplateRef<unknown> | undefined;
    /** Where its view is made, in the player's own view (`#lockAnchor`). */
    anchor(): ViewContainerRef | undefined;
}

/**
 * Makes `template`'s view in `anchor`, then lays its nodes into `host`; the
 * returned stop destroys the view, its nodes with it wherever they stand.
 * The view stays the player's: its bindings follow the player's signals.
 */
export function stampInto(
    host: HTMLElement,
    anchor: ViewContainerRef,
    template: TemplateRef<unknown>
): () => void {
    const view = anchor.createEmbeddedView(template);
    for (const node of view.rootNodes as Node[]) {
        host.appendChild(node);
    }
    view.detectChanges();
    return () => view.destroy();
}

/**
 * The lock in fullscreen (3R-TEL-CADENAS-PLEIN-ECRAN-F5; Hugo, 8 Dec 2026
 * at 14:35: « quand je mets le lecteur en grand vertical ou horizontal je
 * n'ai pas le bouton cadenas »). The controls' fullscreen goes to the web
 * player's host, inside the stage (`PlayerControlsComponent.fullscreenTarget`):
 * the phone's top row and the lock layer stand outside it, so under the top
 * layer nothing showed them. While the fullscreen element sits in the stage
 * of a phone, the lock's face — its button by the controls' corner, or,
 * locked, its layer and its round — is made inside it: the same lock as the
 * big player's (`InlinePlayerLock`), its state untouched by fullscreen.
 * Out of fullscreen, both go back to their places. On the PC: nothing.
 */
export class InlinePlayerFullscreen {
    private readonly document = inject(DOCUMENT);
    private readonly element = signal<HTMLElement | null>(null);
    /** The fullscreen element, while it sits in the phone's stage. */
    readonly host = computed(() => {
        const element = this.element();
        const stage = this.parts.stage();
        return element && stage?.contains(element) ? element : null;
    });
    private readonly read = (): void => {
        // Undefined where the Fullscreen API is missing (iPhone Safari).
        const element = this.document.fullscreenElement;
        this.element.set(element instanceof HTMLElement ? element : null);
    };

    constructor(private readonly parts: InlinePlayerFullscreenParts) {
        this.read();
        this.document.addEventListener('fullscreenchange', this.read);
        effect((onCleanup) => {
            const host = this.host();
            const template = this.parts.template();
            const anchor = this.parts.anchor();
            if (host && template && anchor) {
                onCleanup(stampInto(host, anchor, template));
            }
        });
        inject(DestroyRef).onDestroy(() =>
            this.document.removeEventListener('fullscreenchange', this.read)
        );
    }
}
