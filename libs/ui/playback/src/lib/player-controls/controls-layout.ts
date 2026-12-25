import { signal } from '@angular/core';

/**
 * Container width (px) below which the controls switch to the compact
 * layout: smaller buttons, volume behind a popover, secondary actions
 * folded away. Mirrors the `@container player-controls (max-width: 719px)`
 * query in the stylesheet, which owns the purely visual sizing; the signal
 * exists for the template branches CSS cannot express (which elements are
 * rendered at all).
 */
export const COMPACT_LAYOUT_MAX_WIDTH = 719;

/**
 * Container width (px) from which the wide dock has room for its extras:
 * the subtitle/speed value chips beside the action buttons, and the
 * settings panel beside the video (the panel takes 370px of the dock).
 * Between the compact breakpoint and this width the dock stays wide but
 * folds the chips into `tune` and opens settings as a bottom sheet.
 * Sized from the widest action row: volume + series transport + two chips
 * + tune/PiP/fullscreen, and dock + panel with only tune/fullscreen. It was
 * sized while a record button also sat in that row; C125 took it out and
 * the width stays, so the dock does not change mode at a new width.
 */
export const ROOMY_LAYOUT_MIN_WIDTH = 960;

/**
 * The phone turned, as `player-controls-phone.scss` writes `$phone-turned`
 * (and the inline player its `PHONE_TURNED_MEDIA`): a touch screen as the
 * main pointer, nothing that hovers, never 500 px tall.
 */
export const PHONE_TURNED_QUERY =
    '(hover: none) and (pointer: coarse) and (max-height: 499px)';

/**
 * The fiches' player on a phone: the only player whose turned dock is the
 * PC's row at the finger's 44 px (`:host-context(.player-shell--phone)` in
 * `player-controls-phone.scss`). The phone's other players keep their dock.
 */
export const PHONE_SHELL_SELECTOR = '.player-shell--phone';

/**
 * Dock width (px) from which a turned phone shows the subtitle/speed chips
 * beside `tune`, as the PC does from {@link ROOMY_LAYOUT_MIN_WIDTH} (the
 * mock-up lecteur.html, « Paysage », 844 × 390). There the row is 780 px
 * (844 less 32 + 32 of dock insets) and the phone sheet draws each chip as a
 * 44 px icon button, without its word (C627 B): the six buttons on the right
 * and their gaps, 284 px, fit the 296 px a film's transport (172, and the
 * 8 px gaps) leaves on each side, so Play sits in the middle of the screen.
 * An episode's transport (276: ⏮ −10 play +10 ⏭) leaves 244: Play sits about
 * 40 px to the left. A smaller phone turned (an iPhone mini, an SE) keeps the
 * chips folded in `tune`.
 */
export const PHONE_TURNED_CHIPS_MIN_WIDTH = 844;

export type ControlsLayoutMode = 'compact' | 'wide';

/**
 * Observes the controls host's own width and reports the layout mode. The
 * host fills the player box (`inset: 0`), so its width is the player's width
 * — a small inline player inside a wide desktop window is compact, a
 * fullscreen phone is compact, and a windowed desktop player is wide.
 *
 * Without `ResizeObserver` (unit tests, very old runtimes) the mode stays
 * `wide`, which renders every control and is the safe default.
 */
export class ControlsLayout {
    readonly mode = signal<ControlsLayoutMode>('wide');
    /** Room for chips and the side panel; see {@link ROOMY_LAYOUT_MIN_WIDTH}. */
    readonly roomy = signal(true);
    /**
     * The subtitle/speed chips beside `tune`: the roomy dock, or the fiches'
     * player on a turned phone from {@link PHONE_TURNED_CHIPS_MIN_WIDTH}.
     * Only `roomy` moves the settings panel beside the video: the phone keeps
     * its bottom sheet.
     */
    readonly chips = signal(true);
    private observer: ResizeObserver | null = null;
    private turnedQuery: MediaQueryList | null = null;
    private host: HTMLElement | null = null;
    private width = 0;
    /** Turning the phone flips the query, before (or without) a resize. */
    private readonly onTurn = () => this.applyWidth(this.width);

    attach(host: HTMLElement): void {
        this.detach();
        this.host = host;
        this.turnedQuery = phoneTurnedQuery();
        this.turnedQuery?.addEventListener?.('change', this.onTurn);
        if (typeof ResizeObserver === 'undefined') {
            return;
        }
        this.observer = new ResizeObserver((entries) => {
            const entry = entries[entries.length - 1];
            if (!entry) {
                return;
            }
            const width =
                entry.borderBoxSize?.[0]?.inlineSize ?? entry.contentRect.width;
            this.applyWidth(width);
        });
        this.observer.observe(host);
        this.measure();
    }

    /**
     * Reads the host's width now. A player drawn by an `@if` is built out of
     * the page, where it has none: asked again once in place, before the first
     * image, it never shows a small player the wide dock (its buttons wrapped
     * on two rows; the observer only corrects the image after). Nothing
     * without `ResizeObserver`: the mode would never follow the player.
     */
    measure(): void {
        if (this.observer && this.host) {
            this.applyWidth(this.host.getBoundingClientRect().width);
        }
    }

    /** Exposed for hosts and tests that already know the width. */
    applyWidth(width: number): void {
        if (!Number.isFinite(width) || width <= 0) {
            return;
        }
        this.width = width;
        const next: ControlsLayoutMode =
            width <= COMPACT_LAYOUT_MAX_WIDTH ? 'compact' : 'wide';
        if (this.mode() !== next) {
            this.mode.set(next);
        }
        const roomy = width >= ROOMY_LAYOUT_MIN_WIDTH;
        if (this.roomy() !== roomy) {
            this.roomy.set(roomy);
        }
        const chips =
            roomy ||
            (width >= PHONE_TURNED_CHIPS_MIN_WIDTH && this.onTurnedPhone());
        if (this.chips() !== chips) {
            this.chips.set(chips);
        }
    }

    detach(): void {
        this.observer?.disconnect();
        this.observer = null;
        this.turnedQuery?.removeEventListener?.('change', this.onTurn);
        this.turnedQuery = null;
        this.host = null;
    }

    dispose(): void {
        this.detach();
    }

    private onTurnedPhone(): boolean {
        return (
            this.turnedQuery?.matches === true &&
            Boolean(this.host?.closest(PHONE_SHELL_SELECTOR))
        );
    }
}

/** The turned phone's query; none without `matchMedia` (unit tests, SSR). */
function phoneTurnedQuery(): MediaQueryList | null {
    return typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function'
        ? window.matchMedia(PHONE_TURNED_QUERY)
        : null;
}
