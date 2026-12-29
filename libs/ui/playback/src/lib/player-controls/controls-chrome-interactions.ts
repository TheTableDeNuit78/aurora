import { signal } from '@angular/core';
import type { ControlsSurface } from './controls-surface';
import type { ControlsVisibility } from './controls-visibility';

interface PointerPoint {
    readonly x: number;
    readonly y: number;
}

/** The pointer's place in the window, or `null` for an event without one. */
function pointOf(event?: Event): PointerPoint | null {
    return event instanceof MouseEvent
        ? { x: event.clientX, y: event.clientY }
        : null;
}

function samePoint(a: PointerPoint | null, b: PointerPoint | null): boolean {
    return a !== null && b !== null && a.x === b.x && a.y === b.y;
}

export interface ControlsChromeInteractionsConfig {
    surface: ControlsSurface;
    visibility: ControlsVisibility;
    reveal: (options?: { scheduleHide?: boolean }) => void;
}

/**
 * Pointer/focus state machine of the controls chrome.
 *
 * It answers one question for the auto-hide logic — "is the user currently
 * working the controls?" — and distinguishes pointer activity (reveals, never
 * pins) from keyboard ownership (pins them open until focus leaves).
 *
 * Every chrome region binds to one shared instance (the bottom bar and the
 * top-right corner today): the pin belongs to the interaction, not to a DOM
 * region, so moving the pointer from the corner into the bar must not let the
 * controls hide mid-journey. {@link onFocusOut} stays per-region on purpose —
 * its `currentTarget.contains()` check asks whether focus left *that* region,
 * and a focus move between regions re-arms the hide timer before the arriving
 * region pins it again.
 */
export class ControlsChromeInteractions {
    readonly hovered = signal(false);
    readonly focused = signal(false);

    /**
     * The chrome region the pointer last came into. A region removed under a
     * resting pointer — the settings sheet closed by its ✕, the resume offer
     * taken — never gets its pointerleave, and its hover
     * pinned the controls on screen until the pointer crossed the bar again
     * (3R-BARRE-COINCEE, 3 Dec 2026).
     */
    private hoveredRegion: Element | null = null;

    /** Where the pointer last was, by the enters and moves of the chrome. */
    private lastPoint: PointerPoint | null = null;

    /**
     * Where the pointer rests while the region that the page brought under
     * it, without the pointer moving, does not hold the controls. When the
     * settings sheet closes by its ✕, the top corner comes back right under
     * the pointer; its enter held the controls on screen for good
     * (3R-BARRE-COINCEE-SOUS-LA-SOURIS, 3 Dec 2026). A move away from that
     * point claims the hover as usual.
     */
    private restingPoint: PointerPoint | null = null;

    constructor(private readonly config: ControlsChromeInteractionsConfig) {}

    /** True while the controls must stay on screen for the user's sake. */
    get engaged(): boolean {
        return this.pointerRests() || this.focused();
    }

    /** A hover holds while its region is still in the page. */
    private pointerRests(): boolean {
        return this.hovered() && this.hoveredRegion?.isConnected !== false;
    }

    onPointerEnter(event?: Event): void {
        // A tap's emulated hover reveals nothing the tap itself did not, and
        // must not pin the controls: no pointerleave ever follows it.
        if (this.config.surface.isEmulatedHover(event)) {
            return;
        }
        const point = pointOf(event);
        if (this.cameUnderRestingPointer(point)) {
            this.hovered.set(false);
            this.hoveredRegion = null;
            this.restingPoint = point;
            this.config.visibility.scheduleHide();
            return;
        }
        this.lastPoint = point;
        this.claimHover(event);
    }

    /**
     * Whether this enter is the page moving under a resting pointer: the
     * region the pointer hovered was removed, and the enter lands on the very
     * point of its last move. A pointer that moved elsewhere first enters
     * somewhere else.
     */
    private cameUnderRestingPointer(point: PointerPoint | null): boolean {
        return (
            this.hovered() &&
            !this.pointerRests() &&
            samePoint(point, this.lastPoint)
        );
    }

    /**
     * A real mouse moving over the chrome claims hover. The enter that a tap
     * emulates is ignored, and on a device with both touch and a mouse a
     * genuine enter can land in that same window; the next real move then
     * restores hover, so the controls stay up under a resting mouse.
     * A function of its own: `appQuietMove` is handed it.
     */
    readonly onPointerMove = (event: Event): void => {
        const point = pointOf(event);
        // A move the browser reports on the resting point is no move.
        if (this.restingPoint && samePoint(point, this.restingPoint)) {
            return;
        }
        this.restingPoint = null;
        this.lastPoint = point;
        // A hover left by a removed region does not count: the next real
        // move over a region still on screen claims it again.
        if (this.pointerRests() || this.config.surface.isEmulatedHover(event)) {
            return;
        }
        this.claimHover(event);
    };

    onPointerLeave(): void {
        this.hovered.set(false);
        this.hoveredRegion = null;
        this.restingPoint = null;
        this.config.visibility.scheduleHide();
    }

    private claimHover(event?: Event): void {
        const region = event?.currentTarget;
        this.hoveredRegion = region instanceof Element ? region : null;
        this.hovered.set(true);
        this.config.reveal({ scheduleHide: false });
    }

    /**
     * A pointer press anywhere in the chrome hands the interaction over to the
     * pointer: a keyboard pin set by an earlier Tab is released here, because
     * the press may not produce any focus event at all (clicking the control
     * that is already focused) or only a focus transfer inside the bar, which
     * {@link onFocusOut} deliberately ignores.
     */
    onPointerDown(): void {
        this.focused.set(false);
    }

    /**
     * A key press that bubbles out of a control inside the chrome means the
     * keyboard is operating that control (Space/Enter on a button, arrows on
     * a slider): the bar is pinned exactly as if the control had been focused
     * with Tab. A completed pointer click no longer leaves its control
     * focused ({@link onClick}), but a press released off the control does,
     * without a pin, and the key press then produces no new focus event, so
     * this is the only place that hands ownership back to the keyboard.
     */
    onKeyDown(): void {
        this.focused.set(true);
        this.config.reveal({ scheduleHide: false });
    }

    /**
     * A pointer click leaves the clicked control focused ({@link onFocusIn}),
     * and a focused control captures the keyboard: Space and Enter activate
     * it again instead of toggling playback, and the playback shortcuts
     * yield to any interactive element in the key's path — after a click on
     * the fullscreen button, Space left fullscreen instead of pausing. The
     * focus was never the keyboard's, so it is released once the click
     * completes; keyboard activation (an empty click `pointerType`) keeps
     * focus where Tab put it.
     */
    onClick(event: MouseEvent): void {
        const bar = event.currentTarget;
        if (
            bar instanceof HTMLElement &&
            this.config.surface.wasPointerClick(event)
        ) {
            this.config.surface.releasePointerFocus(bar);
        }
    }

    onFocusIn(event: FocusEvent): void {
        // Chromium moves focus to a clicked <button>. That focus is a side
        // effect of the click, not keyboard navigation: it must reveal like
        // any pointer activity, but never pin the bar open; `onClick` drops it
        // again once the click completes (issue: fullscreen button left the
        // controls on screen until a click-to-pause on the viewport).
        if (this.config.surface.wasPointerInteraction(event)) {
            this.focused.set(false);
            this.config.reveal();
            return;
        }
        this.focused.set(true);
        this.config.reveal({ scheduleHide: false });
    }

    onFocusOut(event: FocusEvent): void {
        const bar = event.currentTarget as HTMLElement | null;
        const next = event.relatedTarget;
        if (bar && next instanceof Node && bar.contains(next)) {
            return;
        }
        this.focused.set(false);
        this.config.visibility.scheduleHide();
    }
}
