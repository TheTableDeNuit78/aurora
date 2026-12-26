import { CdkVirtualScrollViewport } from '@angular/cdk/scrolling';
import {
    DestroyRef,
    Directive,
    ElementRef,
    inject,
    signal,
} from '@angular/core';
import { keepScrollThroughDetour } from './detour-scroll';

const HIDDEN_PANE = '[inert], .sidebar-collapsed, .context-panel--collapsed';

const SCROLL_KEYS = new Set([
    'ArrowUp',
    'ArrowDown',
    'PageUp',
    'PageDown',
    'Home',
    'End',
    ' ',
]);

function unmodified(event: KeyboardEvent): boolean {
    return (
        !event.defaultPrevented &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
    );
}

function shown(pane: HTMLElement | null): pane is HTMLElement {
    return (
        !!pane?.checkVisibility({ checkVisibilityCSS: true }) &&
        !pane.closest(HIDDEN_PANE)
    );
}

/**
 * The first tile at least partly on screen, else the first one rendered: the
 * grid renders a window of tiles above and below what is seen.
 */
function firstTileOnScreen(grid: HTMLElement): HTMLElement | null {
    const tiles = grid.querySelectorAll<HTMLElement>(
        '[role="button"][tabindex="0"]'
    );
    const top = grid.getBoundingClientRect().top;
    for (const tile of tiles) {
        if (tile.getBoundingClientRect().bottom > top) return tile;
    }
    return tiles[0] ?? null;
}

/**
 * Enter the visible live pane without selecting a channel or starting
 * playback. C63 A (Hugo, 18 Nov 2026 at 12:55): a category of Direct shows
 * its channels as tiles (`#live-channel-tiles`) until one plays, and the list
 * comes with it; without the list, the first tile on screen takes the focus.
 */
export function focusLiveChannels(event: KeyboardEvent): void {
    if (event.key !== 'ArrowRight' || !unmodified(event)) return;
    const category = event.currentTarget as HTMLElement;
    if (category.getAttribute('aria-current') !== 'true') return;
    const doc = category.ownerDocument;
    const pane = doc.getElementById('live-channels');
    const tiles = doc.getElementById('live-channel-tiles');
    const target = shown(pane)
        ? pane
        : shown(tiles)
          ? firstTileOnScreen(tiles)
          : null;
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    target.focus({ preventScroll: true });
}

/**
 * Native scroll ownership survives CDK row recycling, and its page's detour
 * (`detour-scroll.ts`); row actions remain buttons.
 */
@Directive({
    selector: '[appChannelScrollFocus]',
    host: {
        tabindex: '0',
        role: 'region',
        class: 'channel-scroll-focus',
        '[class.channel-scroll-focus--pointer]': 'pointerFocus()',
        '(click)': 'onClick($event)',
        '(keydown)': 'onKeydown($event)',
        '(focusin)': 'onFocusIn($event)',
        '(focusout)': 'onFocusOut($event)',
    },
})
export class ChannelScrollFocusDirective {
    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
    private focused: {
        element: HTMLElement;
        index: number;
        main: HTMLElement | null;
    } | null = null;
    /**
     * The focus in the list came from a press. The list keeps it for its
     * arrows, and at the next key, whichever (⌫, M), Chromium would ring the
     * whole list: only a key of the list itself does
     * (DEFAUT-LISTE-CADRE-MAUVE-APRES-RETOUR-F8; #2170 for a sheet).
     */
    protected readonly pointerFocus = signal(false);
    /** The window comes back, or a lost row hands its focus on: as before. */
    private keepsVerdict = false;
    /** Null for the lists that draw every row (Favorites, Stalker). */
    private readonly rows = inject(CdkVirtualScrollViewport, {
        optional: true,
        self: true,
    });
    /**
     * Told no scroll, the CDK left its rows drawn far below the top: an empty
     * list. Its height is read again too: a window resized meanwhile had none.
     */
    readonly detour = keepScrollThroughDetour(this.host.nativeElement, () =>
        this.rows?.checkViewportSize()
    );

    constructor() {
        const observer = new MutationObserver((changes) =>
            this.restoreRemovedFocus(changes)
        );
        observer.observe(this.host.nativeElement, {
            childList: true,
            subtree: true,
        });
        // A press elsewhere gives the focus up, even where nothing takes it.
        const giveUp = (event: Event): void => {
            if (!this.host.nativeElement.contains(event.target as Node)) {
                this.focused = null;
            }
        };
        document.addEventListener('pointerdown', giveUp, true);
        inject(DestroyRef).onDestroy(() => {
            observer.disconnect();
            document.removeEventListener('pointerdown', giveUp, true);
            queueMicrotask(() => this.restoreRemovedFocus());
        });
    }

    onFocusIn(event: FocusEvent): void {
        const element = event.target as HTMLElement;
        if (!this.keepsVerdict) {
            this.pointerFocus.set(!element.matches(':focus-visible'));
        }
        this.keepsVerdict = false;
        const row = element.closest('.channel-list-item');
        this.focused = row
            ? {
                  element,
                  index: Array.from(
                      this.host.nativeElement.querySelectorAll(
                          '.channel-list-item'
                      )
                  ).indexOf(row),
                  main: this.host.nativeElement.closest('main'),
              }
            : null;
    }

    onFocusOut(event: FocusEvent): void {
        // Still the active element: the window lost the focus, not the list.
        this.keepsVerdict = event.target === document.activeElement;
        if (
            event.relatedTarget instanceof Node &&
            !this.host.nativeElement.contains(event.relatedTarget)
        ) {
            this.focused = null;
        }
    }

    private restoreRemovedFocus(changes: MutationRecord[] = []): void {
        const saved = this.focused;
        if (!saved || saved.element === document.activeElement) return;
        // A row handed to another channel, or moved, is back at once: its
        // elements are connected, but they lost the focus on the way.
        const removed =
            !saved.element.isConnected ||
            changes.some(({ removedNodes }) =>
                Array.from(removedNodes).some((node) =>
                    node.contains(saved.element)
                )
            );
        if (!removed) return;
        this.focused = null;
        if (document.activeElement !== document.body) return;
        const pane = this.host.nativeElement;
        if (pane.isConnected && !pane.closest(HIDDEN_PANE)) {
            this.keepsVerdict = true;
            this.successorOf(saved).focus({ preventScroll: true });
            this.keepsVerdict = false;
        } else if (saved.main?.isConnected && !saved.main.closest('[inert]')) {
            saved.main.focus({ preventScroll: true });
        }
    }

    /** What takes over the focus of a row that left the list. */
    private successorOf(saved: { element: HTMLElement; index: number }) {
        const pane = this.host.nativeElement;
        // Scrolled away, its place is another channel's, that a key would
        // play: the list itself, for the keys to go on scrolling it.
        if (pane.matches('cdk-virtual-scroll-viewport')) return pane;
        if (saved.element.isConnected) return saved.element;
        const rows = pane.querySelectorAll<HTMLElement>(
            'button.channel-content:not([disabled])'
        );
        return rows[Math.min(saved.index, rows.length - 1)] ?? pane;
    }

    onClick(event: MouseEvent): void {
        const target = event.target as HTMLElement;
        if (event.detail <= 0 || !target.closest('.channel-list-item')) return;
        if (
            target.closest(
                'button:not(.channel-content), a, input, select, textarea'
            )
        )
            return;
        this.host.nativeElement.focus({ preventScroll: true });
        // Already focused, it hears no focus event.
        this.pointerFocus.set(true);
    }

    onKeydown(event: KeyboardEvent): void {
        const pane = this.host.nativeElement;
        const target = event.target as HTMLElement;
        if (!unmodified(event) || pane.closest(HIDDEN_PANE)) return;
        const rowAction = target.matches('button.channel-content');
        if (target !== pane && !rowAction) return;

        if (event.key === 'ArrowLeft' && pane.id === 'live-channels') {
            const category = pane.ownerDocument.querySelector<HTMLElement>(
                '#portal-categories [aria-current="true"]'
            );
            if (
                !category?.checkVisibility({ checkVisibilityCSS: true }) ||
                category.closest(HIDDEN_PANE)
            )
                return;
            event.preventDefault();
            event.stopPropagation();
            category.focus({ preventScroll: true });
        } else if (
            SCROLL_KEYS.has(event.key) &&
            !(rowAction && event.key === ' ')
        ) {
            // Do not preventDefault: Chromium owns scroll distance, repetition,
            // PageUp/PageDown and Shift+Space. Only silence global player keys.
            event.stopPropagation();
            pane.focus({ preventScroll: true });
            this.pointerFocus.set(false);
        }
    }
}
