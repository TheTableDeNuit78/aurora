import { OverlayContainer } from '@angular/cdk/overlay';
import {
    Directive,
    effect,
    type EmbeddedViewRef,
    inject,
    input,
    TemplateRef,
    untracked,
    ViewContainerRef,
} from '@angular/core';

/** `let shown`: whether the guide is on the page. */
interface EpgGuideKeptContext {
    $implicit: boolean;
}

/**
 * 5-GUIDE-ROUVRIR-PLEIN-F5: a closed guide leaves the page but stays built,
 * so opening it again only puts it back. Its view never leaves its place in
 * Angular, only its elements leave the page: it goes on rendering, or its list
 * would come back at the wrong place, and it goes with the page it was on.
 * Kept as long as `for` keeps its value; null, or another, throws it away.
 */
@Directive({ selector: '[appEpgGuideKept]' })
export class EpgGuideKeptDirective {
    readonly open = input.required<boolean>({ alias: 'appEpgGuideKept' });
    readonly owner = input<string | null>(null, {
        alias: 'appEpgGuideKeptFor',
    });

    private readonly place = inject(ViewContainerRef);
    private readonly template =
        inject<TemplateRef<EpgGuideKeptContext>>(TemplateRef);
    private readonly overlays = inject(OverlayContainer);
    private view: EmbeddedViewRef<EpgGuideKeptContext> | null = null;
    private isAway = false;
    private lastOwner: string | null = null;

    constructor() {
        effect(() => {
            const open = this.open();
            const owner = this.owner();
            untracked(() => this.follow(open, owner));
        });
    }

    static ngTemplateContextGuard(
        _directive: EpgGuideKeptDirective,
        _context: unknown
    ): _context is EpgGuideKeptContext {
        return true;
    }

    private follow(open: boolean, owner: string | null): void {
        const isSameOwner = owner !== null && owner === this.lastOwner;
        this.lastOwner = owner;
        if (this.isAway && !isSameOwner) this.throwAway();
        if (open) this.show();
        else if (this.view && !this.isAway) {
            if (isSameOwner && !this.isUnderAnOverlay())
                this.putAway(this.view);
            else this.throwAway();
        }
    }

    private show(): void {
        if (!this.view) {
            const compte = globalThis as { __f8neufs?: number };
            compte.__f8neufs = (compte.__f8neufs ?? 0) + 1;
            this.view = this.place.createEmbeddedView(this.template, {
                $implicit: true,
            });
        } else if (this.isAway) {
            this.isAway = false;
            this.view.context.$implicit = true;
            const anchor: Node = this.place.element.nativeElement;
            for (const root of this.roots()) {
                if (root.classList.contains('f5-cache')) {
                    root.classList.remove('f5-cache');
                    root.removeAttribute('style');
                } else anchor.parentNode?.insertBefore(root, anchor);
            }
        }
    }

    private putAway(view: EmbeddedViewRef<EpgGuideKeptContext>): void {
        const facon = (globalThis as { __f5?: number }).__f5 ?? 1;
        if (facon === 0) {
            this.throwAway();
            return;
        }
        const focused = document.activeElement;
        if (focused instanceof HTMLElement && this.holds(focused))
            focused.blur();
        this.isAway = true;
        view.context.$implicit = false;
        for (const root of this.roots()) {
            if (facon === 2 && root instanceof HTMLElement) {
                const { width, height } = root.getBoundingClientRect();
                root.classList.add('f5-cache');
                root.style.cssText = `position:fixed;left:0;top:0;box-sizing:border-box;width:${width}px;height:${height}px;content-visibility:hidden;opacity:0;pointer-events:none;z-index:-1`;
            } else root.remove();
        }
    }

    private throwAway(): void {
        this.view?.destroy();
        this.view = null;
        this.isAway = false;
    }

    /**
     * One of its menus or tooltips is drawn over the page and would stay
     * there. A tooltip is its own only under the mouse: the button that
     * closes the guide shows one too.
     */
    private isUnderAnOverlay(): boolean {
        const panes = this.overlays
            .getContainerElement()
            .querySelectorAll('.cdk-overlay-pane');
        return Array.from(panes).some(
            (pane) =>
                !pane.classList.contains('mat-mdc-tooltip-panel') ||
                this.roots().some((root) => root.matches(':hover'))
        );
    }

    private holds(element: Element): boolean {
        return this.roots().some((root) => root.contains(element));
    }

    private roots(): Element[] {
        return (this.view?.rootNodes ?? []).filter(
            (node): node is Element => node instanceof Element
        );
    }
}
