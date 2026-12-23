import { computed, linkedSignal, signal } from '@angular/core';
import { phoneApp } from '@iptvnator/shared/interfaces';

/** How long a touch on the locked screen shows the round (lecteur.html:104). */
export const LOCK_HINT_MS = 3000;

/** The error card (`web-player-view.component.html`): never under the lock. */
const ERROR_CARD = 'app-playback-diagnostic-panel';

/** The controls' surface (`html-video-player.component.html`). */
const CONTROLS_SURFACE = '.html-video-player-shell';

/**
 * Shows the controls inside `root` as a pointer moving over the picture
 * does: the controls reveal on their surface's `pointermove` unless it is a
 * touch (`ControlsSurface.attachSurface`), and open from nowhere else
 * outside them.
 */
export function revealPlayerControls(root: ParentNode): void {
    const surface = root.querySelector(CONTROLS_SURFACE);
    if (!surface) {
        return;
    }
    surface.dispatchEvent(
        typeof PointerEvent === 'function'
            ? new PointerEvent('pointermove', { pointerType: 'mouse' })
            : new MouseEvent('pointermove')
    );
}

/**
 * The phone's screen lock (3R-TEL-LECTEUR-VERROU; Hugo, 8 Dec 2026 at
 * 03:31-03:32: « verrouiller les commandes du téléphone […] si je clique ou
 * si je balaye sur le lecteur »; the mock-up lecteur.html:397-409). Locked,
 * the big player shows no control and a layer over the picture takes every
 * touch — the film plays on; a touch shows the unlock round for 3 s, and the
 * round unlocks.
 *
 * It holds only while `eligible` (the big player on a phone) and no error
 * card shows: the request drops the moment either stops, so the mini, a
 * closed player and a failed one are never locked, and a player made big
 * again starts unlocked. Nothing is kept: a reload starts unlocked.
 *
 * In the phone app, it holds the phone too, Home and the recent apps
 * included (Hugo, 23 Dec 2026 at 03:13: « ça bloque tout, même les commandes
 * du téléphone, pour vraiment que ça ne bouge pas »): `PhoneLock.java`.
 */
export class InlinePlayerLock {
    /** The error card shows in the watched player (`watch`). */
    private readonly errorShown = signal(false);
    /** Whether the lock is offered: the big player, and no error card. */
    readonly available = computed(
        () => this.eligible() === true && !this.errorShown()
    );
    /** Asked for; reset to `false` whenever `available` changes. */
    private readonly requested = linkedSignal({
        source: this.available,
        computation: () => false,
    });
    private readonly hintShown = signal(false);
    private hintTimer: ReturnType<typeof setTimeout> | null = null;
    /** What the phone app was last told; a page starts unlocked for it too. */
    private told = false;

    readonly locked = computed(() => this.requested() && this.available());
    /** The unlock round, its words under it. */
    readonly hint = computed(() => this.locked() && this.hintShown());

    constructor(private readonly eligible: () => boolean) {}

    lock(): void {
        if (!this.available()) {
            return;
        }
        this.hideHint();
        this.requested.set(true);
        this.tellApp(true);
    }

    /** The round touched: everything as before, the controls shown. */
    unlock(controlsRoot: ParentNode | null): void {
        this.release();
        if (controlsRoot) {
            revealPlayerControls(controlsRoot);
        }
    }

    /**
     * Drops the lock now. The player calls it from an effect whenever
     * `available` falls: `requested` resets only once read, and nothing
     * reads it while the player is closed.
     */
    release(): void {
        this.hideHint();
        this.requested.set(false);
        this.tellApp(false);
    }

    /** A touch on the locked screen: the round for 3 s from this touch. */
    touch(): void {
        if (!this.locked()) {
            return;
        }
        this.clearTimer();
        this.hintShown.set(true);
        this.hintTimer = setTimeout(() => {
            this.hintTimer = null;
            this.hintShown.set(false);
        }, LOCK_HINT_MS);
    }

    /** The layer's press: nothing under it sees it; the round shows. */
    press(event: Event): void {
        this.swallow(event);
        this.touch();
    }

    /**
     * Neither the player, the page behind nor the browser answer: no
     * pause, no controls, no scroll, no zoom — and, the touch's default
     * cancelled, no click lands on the round it just showed.
     */
    swallow(event: Event): void {
        event.preventDefault();
        event.stopPropagation();
    }

    /** Follows the error card inside `root` until the returned stop. */
    watch(root: ParentNode & Node): () => void {
        const read = () => {
            const shown = root.querySelector(ERROR_CARD) !== null;
            if (shown) {
                this.release();
            }
            this.errorShown.set(shown);
        };
        read();
        if (typeof MutationObserver === 'undefined') {
            return () => this.errorShown.set(false);
        }
        const observer = new MutationObserver(read);
        observer.observe(root, { subtree: true, childList: true });
        return () => {
            observer.disconnect();
            this.errorShown.set(false);
        };
    }

    dispose(): void {
        this.clearTimer();
        this.tellApp(false);
    }

    private tellApp(closed: boolean): void {
        if (closed !== this.told) {
            this.told = closed;
            phoneApp()?.tell('lock', closed);
        }
    }

    private hideHint(): void {
        this.clearTimer();
        this.hintShown.set(false);
    }

    private clearTimer(): void {
        if (this.hintTimer !== null) {
            clearTimeout(this.hintTimer);
            this.hintTimer = null;
        }
    }
}
