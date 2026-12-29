import { InputModalityDetector } from '@angular/cdk/a11y';
import { NgTemplateOutlet } from '@angular/common';
import {
    afterNextRender,
    Component,
    DestroyRef,
    ElementRef,
    Injector,
    NgZone,
    computed,
    contentChild,
    effect,
    inject,
    input,
    output,
    signal,
    viewChild,
    ChangeDetectionStrategy,
} from '@angular/core';
import { registerWorkspaceBack } from '@iptvnator/portal/shared/data-access';
import { SheetUnderBarService } from '@iptvnator/portal/shared/util';
import { ContentHeroComponent } from '../content-hero/content-hero.component';
import { ContentAboutComponent } from './content-about.component';
import {
    DetailActionsTemplateDirective,
    DetailCreditsTemplateDirective,
    DetailMetaTemplateDirective,
    DetailTagsTemplateDirective,
    DetailTitleAfterTemplateDirective,
    DetailTitleSuffixTemplateDirective,
} from './detail-template.directives';
import type { ContentHeroSkeleton } from '../content-hero/content-hero.component';

/**
 * Where a waiting shell stood, by page (#32, 21 Nov 2026). A page shows a
 * waiting shell, then swaps it for the loaded one (`@if (item) … @else`), and
 * the scroll lives on the shell: a reader who had scrolled down to the
 * waiting episodes was thrown back to the top when the series arrived. The
 * waiting shell leaves its place to the next shell its page draws in the same
 * pass; a loaded shell leaves nothing, so another title still opens at the top.
 */
const scrollLeftByWaitingShell = new WeakMap<Element, number>();

/**
 * Two-state layout shell for portal VOD/series detail pages.
 *
 * Browse state: hero (poster + metadata + actions) on top, episodes below.
 * Watch state (`playbackActive`): the hero collapses, the host-projected
 * player takes the full content width, and the metadata reappears in an
 * About block below the episodes slot.
 *
 * The shell owns the page scroll, the browse↔watch animation, Escape
 * handling and the page's Back action, which the workspace header renders in
 * its leading slot. Back (the header, the mouse, Alt+←) and Escape step back
 * one level: watch closes the player and keeps the page, browse leaves it
 * (Hugo, 28 Nov 2026, S2-3b: playback → the sheet → the list). It never
 * conditionally wraps the `[detail-player]` slot — the host's own
 * `@if (inlinePlayback())` is the
 * only thing that creates or destroys the player, so shell state changes
 * cannot recreate it.
 */
@Component({
    selector: 'app-portal-detail-shell',
    standalone: true,
    imports: [ContentHeroComponent, ContentAboutComponent, NgTemplateOutlet],
    templateUrl: './portal-detail-shell.component.html',
    styleUrls: ['./portal-detail-shell.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        tabindex: '0',
        role: 'region',
        '[attr.aria-label]': 'title() || backLabel()',
        '(keydown)': 'onScrollKey($event)',
        // Handle descendant shortcuts before Material tooltips consume them
        // on body, while preserving already-handled events and overlay guards.
        '(keydown.escape)': 'onEscape($event)',
        '[class.shell-host--watch]': 'isWatch()',
        '[class.shell-host--pointer-focus]': 'pointerFocus()',
        // Not the page (`underBar` false): nothing to keep clear at its top.
        '[style.--detail-under-bar]': "underBar() ? null : '0px'",
        '(focus)': 'onFocus()',
        '(pointerdown)': 'onPointerDown($event)',
        '(blur)': 'onBlur()',
        '(document:keydown.escape)': 'onEscape($event)',
    },
})
export class PortalDetailShellComponent {
    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
    private readonly injector = inject(Injector);
    /** The top bar's tooltips start it: it heard the key that opens a sheet. */
    private readonly inputModality = inject(InputModalityDetector);

    readonly title = input<string>();
    /** The title's hover hint (`ContentHeroComponent.titleHint`). */
    readonly titleHint = input<string | null | undefined>(null);
    /** The card's name, for the poster's avatar (`ContentHeroComponent.avatarName`). */
    readonly avatarName = input<string | null | undefined>(null);
    /** "Movie · playlist name" eyebrow above the hero title. */
    readonly kindLabel = input<string | null>(null);
    readonly description = input<string>();
    readonly posterUrl = input<string>();
    /** Piste 3: the addresses a broken poster tries next (`ContentHero`). */
    readonly posterAlternates = input<readonly (string | null | undefined)[]>(
        []
    );
    readonly backdropUrl = input<string>();
    /** 0–100 watched share shown as the hero's resume bar. */
    readonly progress = input<number | null>(null);
    /** Trailer embed to play muted behind the hero, when the setting is on. */
    readonly trailerBackdropUrl = input<string | null>(null);
    /** Stable identity of the shown title; see `ContentHeroComponent.contentKey`. */
    readonly contentKey = input<string | null>(null);
    readonly isLoading = input(false);
    /** A head drawn from the list, the detail on its way (C141 a). */
    readonly pending = input(false);
    /**
     * The shape the loading hero draws: `series` for a page whose loaded
     * hero has the star under the title and no button row nor credits.
     */
    readonly skeleton = input<ContentHeroSkeleton>('default');
    readonly errorMessage = input<string>();
    readonly backLabel = input<string>();
    /** False for hosts whose browse state has no parent navigation. */
    readonly backAvailable = input(true);
    /** True while inline playback is active — flips the layout to watch state. */
    readonly playbackActive = input(false);
    /**
     * C263 a: the sheet is the page and runs under the top bar, its image up
     * to the window's top (`SheetUnderBarService`). False where it is not
     * the page (the M3U one, beside its player's list).
     */
    readonly underBar = input(true);

    /** The header's Back in either state, or Escape in browse. */
    readonly backClicked = output<void>();
    /** Emitted by Escape during inline playback. */
    readonly closePlayerRequested = output<void>();

    protected readonly tagsTemplate = contentChild(DetailTagsTemplateDirective);
    protected readonly creditsTemplate = contentChild(
        DetailCreditsTemplateDirective
    );
    protected readonly metaTemplate = contentChild(DetailMetaTemplateDirective);
    protected readonly actionsTemplate = contentChild(
        DetailActionsTemplateDirective
    );
    protected readonly titleSuffixTemplate = contentChild(
        DetailTitleSuffixTemplateDirective
    );
    protected readonly titleAfterTemplate = contentChild(
        DetailTitleAfterTemplateDirective
    );

    readonly isWatch = computed(() => this.playbackActive());
    /** The top of the hero's clear zone (3R-FICHE-DEFILE). */
    private readonly barMark = viewChild<ElementRef<HTMLElement>>('barMark');

    /**
     * Chromium can match `:focus-visible` after a seek keypress on a clicked
     * shell. Keep that outline hidden until focus arrives again (#2170).
     */
    protected readonly pointerFocus = signal(false);
    /** The window, not the shell, lost focus: its return keeps the verdict. */
    private windowBlurred = false;

    constructor() {
        registerWorkspaceBack({
            available: this.backAvailable,
            label: computed(() => this.backLabel() || null),
            // Back and Escape both step back one level (`unwind`).
            escapeShortcut: signal(true),
            run: () => this.unwind(),
        });
        // NV-C178-m3u (C178 a, Hugo, 28 Nov 2026 at 22:54: every Back of a
        // playing sheet steps back one level, as Escape): a sheet with no
        // Back of its own (the M3U one) offers none above, so the mouse's
        // Back button and Alt+← followed the history and left the playlist
        // with the player still on. While it plays, they close the player
        // and the sheet stays; no pill under the bar (S2-3a's step).
        registerWorkspaceBack({
            available: () => !this.backAvailable() && this.playbackActive(),
            gesturesOnly: true,
            run: () => this.unwind(),
        });
        this.handWaitingScrollOn();
        afterNextRender(() => {
            const element = this.host.nativeElement;
            this.takeWaitingScroll(element);
            const active = element.ownerDocument.activeElement;
            if (
                !this.playbackActive() &&
                !element.closest('[inert]') &&
                (active === element.ownerDocument.body ||
                    active === element.closest('main'))
            ) {
                element.focus({ preventScroll: true });
                // A page opened or reloaded on its sheet: Chromium shows this
                // focus as the keyboard's, even once a finger has touched the
                // waiting sheet. Only a sheet opened by a key keeps its ring.
                if (this.inputModality.mostRecentModality !== 'keyboard') {
                    this.pointerFocus.set(true);
                }
            }
        });
        let wasWatch = false;
        effect(() => {
            const watch = this.isWatch();
            if (watch && !wasWatch) {
                this.scrollToTop();
            }
            wasWatch = watch;
        });
        // C263 a: tells the workspace the sheet runs under its bar, and
        // whether only its image is still under it (the bar then drops its
        // background, as over the home page's showcase). 3R-FICHE-DEFILE: the
        // mark at the top of the hero's text, not the whole hero — a sheet's
        // title and summary sit high in its image, and scrolled, they ran
        // under the transparent bar.
        const underBar = inject(SheetUnderBarService);
        effect((onCleanup) => {
            const mark = this.barMark()?.nativeElement;
            if (mark && this.underBar()) {
                onCleanup(underBar.watch(this, mark));
            }
        });
    }

    onFocus(): void {
        if (this.windowBlurred) {
            this.windowBlurred = false;
            return;
        }
        this.pointerFocus.set(
            !this.host.nativeElement.matches(':focus-visible')
        );
    }

    onPointerDown(event: PointerEvent): void {
        const element = this.host.nativeElement;
        // Clicking the already focused shell does not fire another focus event.
        if (
            event.button === 0 &&
            element.ownerDocument.activeElement === element
        ) {
            this.pointerFocus.set(true);
        }
    }

    onBlur(): void {
        const element = this.host.nativeElement;
        this.windowBlurred = element.ownerDocument.activeElement === element;
    }

    onScrollKey(event: KeyboardEvent): void {
        if (
            event.target === this.host.nativeElement &&
            [
                'ArrowUp',
                'ArrowDown',
                'PageUp',
                'PageDown',
                'Home',
                'End',
                ' ',
            ].includes(event.key) &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey
        ) {
            // Keep native page scrolling; a mounted player's global shortcuts
            // must not turn this into volume adjustment or pause.
            event.stopPropagation();
        }
    }

    onEscape(event: Event): void {
        const keyboard = event as KeyboardEvent;
        const element = this.host.nativeElement;
        const document = element.ownerDocument;
        if (
            event.defaultPrevented ||
            keyboard.repeat ||
            keyboard.altKey ||
            keyboard.ctrlKey ||
            keyboard.metaKey ||
            keyboard.shiftKey
        )
            return;
        if (!this.playbackActive() && !this.backAvailable()) return;
        if (
            element.closest('[inert], [hidden], [aria-hidden="true"]') ||
            element.checkVisibility?.({ checkVisibilityCSS: true }) === false
        )
            return;
        // Browser fullscreen owns Escape (exits fullscreen first).
        if (document.fullscreenElement) return;
        const target = event.target as HTMLElement | null;
        // Browse navigation belongs to the focused detail. Watch retains its
        // existing global close shortcut (M3U selection keeps sidebar focus).
        if (!target || (!this.playbackActive() && !element.contains(target)))
            return;
        if (
            target.isContentEditable ||
            target.closest(
                'input, textarea, select, [contenteditable]:not([contenteditable="false"])'
            )
        )
            return;
        // Menus may keep focus on their trigger. Their own Escape listener
        // closes them; do not also dismiss the page/player behind them.
        const overlaySelector =
            '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';
        if (
            event
                .composedPath()
                .some(
                    (node) =>
                        node instanceof Element && node.matches(overlaySelector)
                )
        )
            return;
        if (document.querySelector('.cdk-overlay-backdrop')) return;
        if (
            Array.from(
                document.querySelectorAll<HTMLElement>(overlaySelector)
            ).some(
                (overlay) =>
                    !overlay.closest(
                        '[hidden], [inert], [aria-hidden="true"]'
                    ) &&
                    overlay.checkVisibility?.({ checkVisibilityCSS: true }) !==
                        false
            )
        )
            return;
        event.preventDefault();
        this.unwind();
    }

    /**
     * One level per Escape or Back: watch closes the player, browse leaves
     * the page.
     */
    private unwind(): void {
        if (!this.playbackActive()) {
            if (this.backAvailable()) this.backClicked.emit();
            return;
        }
        this.closePlayerRequested.emit();
        afterNextRender(
            () => {
                const element = this.host.nativeElement;
                // The page keeps focus, so the next Escape still unwinds it
                // and the arrow keys still scroll it.
                if (
                    element.isConnected &&
                    !element.closest('[inert]') &&
                    element.ownerDocument.activeElement ===
                        element.ownerDocument.body
                ) {
                    element.focus({ preventScroll: true });
                    // Handed back, not tabbed to: after an Escape, Chromium
                    // would ring the whole sheet until the next click.
                    this.pointerFocus.set(true);
                }
            },
            { injector: this.injector }
        );
    }

    /**
     * A waiting shell notes where it stands and, destroyed while still
     * waiting, leaves it to its page (#32). Read outside Angular: a scroll
     * event must not run change detection. Read on scroll, not on destroy:
     * by then the element is out of the page and its scroll reads 0.
     */
    private handWaitingScrollOn(): void {
        const element = this.host.nativeElement;
        let stood: { page: Element; top: number } | null = null;
        const note = () => {
            const page = element.parentElement;
            stood =
                (this.isLoading() || this.pending()) && page
                    ? { page, top: element.scrollTop }
                    : null;
        };
        inject(NgZone).runOutsideAngular(() =>
            element.addEventListener('scroll', note, { passive: true })
        );
        // C141 a: a head drawn from the list keeps its shell when the detail
        // lands, but the head takes its own height under the reader and the
        // browser moves the scroll (400 → 117): once drawn, the reader is put
        // back where they stood, as a waiting shell's successor is (#32).
        let wasPending = false;
        let shownKey: string | null = null;
        effect(() => {
            // A sheet opened from another one (its saga, its creator, a
            // similar title) keeps the shell, so its scroll: the page as tall
            // as before, the answer already there, it opened in its middle.
            // Another title starts at the top, and forgets where the last one
            // stood; the same title, its detail landing, moves nothing.
            const key = this.contentKey();
            if (key !== null && shownKey !== null && key !== shownKey) {
                stood = null;
                this.scrollToTop();
            }
            shownKey = key ?? shownKey;
            const pending = this.pending();
            const top = stood?.top ?? 0;
            if (wasPending && !pending && top > 0) {
                afterNextRender(() => (element.scrollTop = top), {
                    injector: this.injector,
                });
            }
            wasPending = pending;
        });
        inject(DestroyRef).onDestroy(() => {
            element.removeEventListener('scroll', note);
            if (!stood || stood.top <= 0 || !this.isLoading()) return;
            const { page, top } = stood;
            scrollLeftByWaitingShell.set(page, top);
            // Only a shell drawn in the same pass takes it.
            setTimeout(() => {
                if (scrollLeftByWaitingShell.get(page) === top) {
                    scrollLeftByWaitingShell.delete(page);
                }
            });
        });
    }

    private takeWaitingScroll(element: HTMLElement): void {
        const page = element.parentElement;
        const top = page ? scrollLeftByWaitingShell.get(page) : undefined;
        if (!page || top === undefined) return;
        scrollLeftByWaitingShell.delete(page);
        element.scrollTop = top;
    }

    private scrollToTop(): void {
        const element = this.host.nativeElement;
        // Instant jump: a smooth scroll would run concurrently with the
        // 300ms hero-collapse morph (a layout animation) and the two
        // animations fight for frame budget. The morph visually covers the
        // jump anyway.
        if (typeof element.scrollTo !== 'function') {
            element.scrollTop = 0;
            return;
        }
        element.scrollTo({ top: 0, behavior: 'auto' });
    }
}
