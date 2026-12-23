import { ControlsPictureSlide } from './controls-picture-slide';
import {
    ControlsPictureTaps,
    type PictureTouches,
} from './controls-picture-taps';
import {
    blurFocusedControl,
    clickPointerOrigin,
} from './pointer-focus-release';

/** No `matchMedia` (tests, SSR) counts as hover-capable, the old behavior. */
function anyPointerCanHover(): boolean {
    if (
        typeof window === 'undefined' ||
        typeof window.matchMedia !== 'function'
    ) {
        return true;
    }
    return window.matchMedia('(any-hover: hover)').matches;
}

export interface ControlsSurfaceHandlers {
    /** Reveal the controls (pointer move / enter / click on the surface). */
    reveal: () => void;
    /** Toggle fullscreen on an unhandled double-click. */
    toggleFullscreen: () => void;
    /** Close popovers on an outside pointer-down. */
    closePopovers: () => void;
    /**
     * Toggle play/pause on a click on the viewport (optional): at once, on a
     * non-interactive area of the surface. A double-click calls it a second
     * time, which puts playback back as it was, before the fullscreen.
     */
    togglePlay?: () => void;
    /**
     * Whether a viewport click may toggle playback now. Not asked again when
     * a double-click undoes the toggle its first click made.
     */
    canTogglePlay?: () => boolean;
    /**
     * Whether the film is over: the toggle then restarts it from the start,
     * the one thing a second toggle cannot undo.
     */
    isEnded?: () => boolean;
    /** Whether a popover/menu is currently open (guards click-to-pause). */
    isMenuOpen?: () => boolean;
    /** Whether the controls overlay is currently visible (touch semantics). */
    controlsVisible?: () => boolean;
    /** Hide the controls if the owner's auto-hide policy permits it. */
    hideControls?: () => void;
    /**
     * What two touches of a finger do, and one that slides; without it, they
     * are single ones.
     */
    touches?: PictureTouches;
}

/**
 * How long after a pointerdown a focus/click event is still attributed to
 * that press. Covers browsers whose click events are plain MouseEvents (no
 * pointerType) and focus handlers, which never carry a pointer type.
 */
const POINTER_ATTRIBUTION_WINDOW_MS = 1000;

/**
 * How long a click on a finished film waits for a second one before it
 * restarts the film: the longest double-click Windows accepts by default.
 */
const ENDED_CLICK_WAIT_MS = 500;

const INTERACTIVE_SELECTOR = 'button, input, [role="slider"]';

interface PointerPress {
    at: number;
    target: EventTarget | null;
}

/**
 * Owns the surface + document interaction wiring for the controls: reveal on
 * pointer activity, click-to-pause on the viewport, fullscreen on double-click,
 * and popover dismissal on an outside pointer-down. The component binds
 * {@link attachSurface} from an effect and can provide a separate inside root
 * for controls rendered as a sibling of the playback surface.
 */
export class ControlsSurface {
    private surface: HTMLElement | null = null;
    private surfaceCleanup: (() => void) | null = null;
    /** The last click on the picture toggled playback: a double-click undoes it. */
    private clickToggledPlay = false;
    /** A click on a finished film, waiting for a possible second one. */
    private restartTimer: ReturnType<typeof setTimeout> | undefined;
    private lastTouchPointerDownAt: number | null = null;
    /** The most recent press, answered once by the focus event it moved. */
    private lastPointerDown: PointerPress | null = null;
    /** The same press, answered once by the click it completes into. */
    private lastPointerDownClick: PointerPress | null = null;
    /** Set while {@link releasePointerFocus} dispatches its `focusout`. */
    private pointerFocusRelease = false;
    private readonly taps: ControlsPictureTaps;
    private readonly slide: ControlsPictureSlide;

    private readonly onDocumentPointerDown = (event: PointerEvent) => {
        const now = Date.now();
        this.lastTouchPointerDownAt =
            event.pointerType === 'touch' ? now : null;
        const press: PointerPress = { at: now, target: event.target };
        this.lastPointerDown = press;
        this.lastPointerDownClick = press;
        const path = event.composedPath();
        if (!this.surface || path.includes(this.surface)) {
            return;
        }
        // A press elsewhere ends the click on the picture: a button that goes
        // away under the pointer leaves the picture the second click of a
        // double-click, and that one has nothing of its own to undo.
        this.clickToggledPlay = false;
        this.taps.forget();
        if (this.insideRoot !== null && path.includes(this.insideRoot)) {
            return;
        }
        this.handlers.closePopovers();
    };

    /**
     * Keyboard input ends pointer attribution: focus that moves, or a click
     * that fires, after a key press was produced by the keyboard, whatever
     * the last press hit.
     */
    private readonly onDocumentKeyDown = () => {
        this.lastPointerDown = null;
        this.lastPointerDownClick = null;
    };

    constructor(
        private readonly handlers: ControlsSurfaceHandlers,
        /** Additional root whose descendants count as inside for dismissal. */
        private readonly insideRoot: HTMLElement | null = null
    ) {
        this.taps = new ControlsPictureTaps(handlers);
        this.slide = new ControlsPictureSlide({
            onPicture: (event) =>
                !this.isInsideRoot(event) &&
                !(event.target as HTMLElement | null)?.closest(
                    INTERACTIVE_SELECTOR
                ) &&
                !handlers.isMenuOpen?.(),
            noTouch: () => {
                this.taps.forget();
                // However long it slid: see `isEmulatedHover`.
                this.lastTouchPointerDownAt = Date.now();
            },
            slide: handlers.touches?.slide,
        });
        if (typeof document !== 'undefined') {
            document.addEventListener(
                'pointerdown',
                this.onDocumentPointerDown
            );
            document.addEventListener('keydown', this.onDocumentKeyDown, {
                capture: true,
            });
        }
    }

    /** Rebind the per-surface listeners; returns a cleanup for the effect. */
    attachSurface(surface: HTMLElement | null): () => void {
        this.clickToggledPlay = false;
        this.taps.forget();
        clearTimeout(this.restartTimer);
        this.surfaceCleanup?.();
        this.surfaceCleanup = null;
        this.surface = surface;
        if (!surface) {
            return () => undefined;
        }
        // Touch has no hover: the pointerenter/pointermove a tap synthesizes
        // must not reveal, or the tap's click could never see "controls were
        // hidden" and touch reveal/hide semantics would be unreachable.
        const reveal = (event: PointerEvent) => {
            if (event.pointerType === 'touch') {
                return;
            }
            this.handlers.reveal();
        };
        // As the page changes under a lifted finger, Chromium enters what lies
        // there as a mouse would (see `isEmulatedHover`).
        const enter = (event: PointerEvent) => {
            if (!this.hadRecentTouchPress()) reveal(event);
        };
        const click = (event: MouseEvent) => this.onClick(event);
        const dblclick = (event: MouseEvent) => this.onDblClick(event);
        surface.addEventListener('pointermove', reveal, { passive: true });
        surface.addEventListener('pointerenter', enter);
        surface.addEventListener('click', click);
        surface.addEventListener('dblclick', dblclick);
        const detachSlide = this.slide.attach(surface);
        this.surfaceCleanup = () => {
            detachSlide();
            surface.removeEventListener('pointermove', reveal);
            surface.removeEventListener('pointerenter', enter);
            surface.removeEventListener('click', click);
            surface.removeEventListener('dblclick', dblclick);
        };
        return () => this.surfaceCleanup?.();
    }

    dispose(): void {
        this.taps.forget();
        clearTimeout(this.restartTimer);
        this.surfaceCleanup?.();
        this.surfaceCleanup = null;
        if (typeof document !== 'undefined') {
            document.removeEventListener(
                'pointerdown',
                this.onDocumentPointerDown
            );
            document.removeEventListener('keydown', this.onDocumentKeyDown, {
                capture: true,
            });
        }
    }

    /**
     * Whether an event belongs to a touch interaction. Click events are
     * PointerEvents in current engines; the pointerdown timestamp covers
     * browsers still dispatching plain MouseEvent clicks and focus events.
     */
    wasTouchInteraction(event?: Event): boolean {
        const pointerType = (event as PointerEvent | undefined)?.pointerType;
        if (typeof pointerType === 'string' && pointerType !== '') {
            return pointerType === 'touch';
        }
        return this.hadRecentTouchPress();
    }

    /**
     * Whether a `pointerenter` on the controls is not a pointer resting over
     * them. After a tap, Chromium hit-tests the tap point again as the
     * controls fade in under the finger and dispatches `pointerenter` with
     * `pointerType: 'mouse'`; on a touch screen no `pointerleave` follows,
     * so treating it as hover pinned the controls on screen for good. A
     * device without any hover-capable pointer (phones, TV remotes) never
     * hovers at all.
     */
    isEmulatedHover(event?: Event): boolean {
        return (
            this.wasTouchInteraction(event) ||
            this.hadRecentTouchPress() ||
            !anyPointerCanHover()
        );
    }

    private hadRecentTouchPress(): boolean {
        return (
            this.lastTouchPointerDownAt !== null &&
            Date.now() - this.lastTouchPointerDownAt <=
                POINTER_ATTRIBUTION_WINDOW_MS
        );
    }

    /**
     * Whether a focus event is the side effect of a pointer press on the
     * element that received focus. Chromium focuses a clicked `<button>`, so
     * `focusin` alone cannot tell a mouse click from Tab navigation; only the
     * latter should keep the controls pinned. The press must be recent and
     * must have landed inside the newly focused element — a Tab shortly after
     * a click on the video still counts as keyboard navigation.
     *
     * A press moves focus at most once, and it does so synchronously, so the
     * focus change it caused is always the first focus event after it. The
     * record is therefore discarded on the first focus event it is asked
     * about, matching or not, and on any key press (`onDocumentKeyDown`).
     * Nothing a later Tab or Shift+Tab focuses can be attributed to a stale
     * press, including the control the press hit while it was already
     * focused and hence produced no focus event at all.
     */
    wasPointerInteraction(event: FocusEvent): boolean {
        const press = this.lastPointerDown;
        this.lastPointerDown = null;
        if (
            press === null ||
            Date.now() - press.at > POINTER_ATTRIBUTION_WINDOW_MS
        ) {
            return false;
        }
        const focused = event.target;
        return (
            focused instanceof Node &&
            press.target instanceof Node &&
            focused.contains(press.target)
        );
    }

    /**
     * Whether a click completes a pointer press rather than keyboard
     * activation or script. Click events are PointerEvents in current
     * engines and carry an empty `pointerType` when nothing pointed
     * (Enter/Space on a focused button, `element.click()`); a legacy
     * MouseEvent click is attributed to a recent press that landed inside
     * the clicked element. A press completes into at most one click, so the
     * record is discarded on the first click it is asked about and on any
     * key press (`onDocumentKeyDown`).
     */
    wasPointerClick(event: MouseEvent): boolean {
        const origin = clickPointerOrigin(event);
        if (origin !== null) {
            return origin;
        }
        const press = this.lastPointerDownClick;
        this.lastPointerDownClick = null;
        if (
            press === null ||
            Date.now() - press.at > POINTER_ATTRIBUTION_WINDOW_MS
        ) {
            return false;
        }
        const clicked = event.target;
        return (
            clicked instanceof Node &&
            press.target instanceof Node &&
            clicked.contains(press.target)
        );
    }

    /**
     * Release the focus a pointer click left on a control inside `root`.
     * Chromium focuses a clicked `<button>`, and a focused control captures
     * the keyboard: Space and Enter activate it again and the playback
     * shortcuts yield to it (`ControlsShortcuts` ignores keys whose path
     * holds an interactive element). That focus was never the keyboard's,
     * so it is dropped once the click completes. Chromium keeps its
     * sequential focus navigation starting point at the blurred control, so
     * a later Tab continues from it exactly as if it were still focused.
     * Handlers of the resulting `focusout` can recognize the release through
     * {@link wasPointerFocusRelease}. Returns whether focus was released.
     * The eligibility rules live in `pointer-focus-release.ts`.
     */
    releasePointerFocus(root: HTMLElement): boolean {
        this.pointerFocusRelease = true;
        try {
            return blurFocusedControl(root);
        } finally {
            this.pointerFocusRelease = false;
        }
    }

    /**
     * Whether the `focusout` being dispatched right now comes from
     * {@link releasePointerFocus}: the pointer is still where it clicked, so
     * hover-scoped state (the volume popover) must not read it as focus
     * leaving by keyboard.
     */
    wasPointerFocusRelease(): boolean {
        return this.pointerFocusRelease;
    }

    private onClick(event: MouseEvent): void {
        const secondOfDouble = event.detail === 2;
        if (!secondOfDouble) {
            this.clickToggledPlay = false;
        }
        const touch = this.wasTouchInteraction(event);
        // Capture before revealing: a touch tap's semantics depend on whether
        // the controls were visible when the tap landed.
        const controlsWereVisible = this.handlers.controlsVisible?.() ?? true;
        // A mouse click on the surface always reveals; a touch tap decides
        // between reveal and hide below.
        if (!touch) {
            this.handlers.reveal();
        }
        if (this.isInsideRoot(event) || !this.handlers.togglePlay) {
            if (touch) {
                this.taps.forget();
                this.handlers.reveal();
            }
            return;
        }
        const target = event.target as HTMLElement | null;
        if (target?.closest(INTERACTIVE_SELECTOR)) {
            if (touch) {
                this.taps.forget();
                this.handlers.reveal();
            }
            return;
        }
        // A click while a menu is open dismisses it instead of toggling.
        if (this.handlers.isMenuOpen?.()) {
            this.taps.forget();
            this.handlers.closePopovers();
            return;
        }
        if (touch) {
            // Touch viewport taps toggle the overlay instead of playback:
            // the first tap on a hidden overlay must never pause the video.
            this.taps.tap(event, this.surface, controlsWereVisible);
            return;
        }
        // The second click of a double-click never toggles: the `dblclick` that
        // follows it at once settles what the first one did.
        if (secondOfDouble || this.handlers.canTogglePlay?.() === false) {
            return;
        }
        if (this.handlers.isEnded?.()) {
            clearTimeout(this.restartTimer);
            this.restartTimer = setTimeout(() => {
                // A key or the next episode may have started playback since.
                if (this.handlers.isEnded?.()) {
                    this.handlers.togglePlay?.();
                }
            }, ENDED_CLICK_WAIT_MS);
            return;
        }
        this.clickToggledPlay = true;
        this.handlers.togglePlay();
    }

    private onDblClick(event: MouseEvent): void {
        // A finger's touches were answered one by one (`ControlsPictureTaps`).
        if (this.wasTouchInteraction(event) || this.isInsideRoot(event)) {
            return;
        }
        const target = event.target as HTMLElement | null;
        if (target?.closest(INTERACTIVE_SELECTOR)) {
            return;
        }
        clearTimeout(this.restartTimer);
        // However slow the double-click was, playback goes back to what it was
        // before its first click.
        if (this.clickToggledPlay) {
            this.clickToggledPlay = false;
            this.handlers.togglePlay?.();
        }
        this.handlers.toggleFullscreen();
    }

    private isInsideRoot(event: MouseEvent): boolean {
        if (!this.insideRoot) {
            return false;
        }
        const path = event.composedPath();
        const target = event.target as Node | null;
        return (
            path.includes(this.insideRoot) ||
            (target !== null && this.insideRoot.contains(target))
        );
    }
}
