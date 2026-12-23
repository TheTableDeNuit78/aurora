import { type Signal, effect, signal, untracked } from '@angular/core';
import {
    persistVolume,
    readStoredVolume,
    volumeIcon,
} from './controls-format.utils';
import type {
    PlayerControlsCapabilities,
    PlayerController,
} from './player-controls.model';
import { isTouchPhone } from './touch-phone';

const VOLUME_POPOVER_CLOSE_DELAY_MS = 220;

export interface ControlsVolumeDeps {
    /** Apply the volume to the underlying player (command). */
    apply: (value: number) => void;
    /** Flash transient feedback (icon + label). */
    flash: (icon: string, label: string) => void;
    /** Resolve the translated label used when muting. */
    mutedLabel: () => string;
    /** Open the hover popover. */
    openPopover: () => void;
    /** Close the hover popover. */
    closePopover: () => void;
}

/**
 * Owns the optimistic volume value, mute/unmute memory, and the hover-popover
 * close timer. `set` is the single mutation point: it updates the optimistic
 * value, persists it, and applies it to the player. The component still calls
 * `reveal()` around these and binds the slider to `value`.
 */
export class ControlsVolume {
    /**
     * 3R-TEL-BOUTON-SON-LECTEUR-F1: a phone has no sound button left in the
     * player (its own keys set the volume), so nothing there could undo a
     * volume lowered or cut before: it always starts whole.
     */
    private readonly phone = isTouchPhone();
    readonly value = signal(this.phone ? 1 : readStoredVolume());

    private mutedVolume = 0;
    private closeTimer: number | null = null;
    private readonly initializedControllers = new WeakSet<PlayerController>();
    private readonly pendingInitialSnapshots = new WeakMap<
        PlayerController,
        number
    >();

    constructor(private readonly deps: ControlsVolumeDeps) {}

    set(value: number): void {
        const clamped = Math.max(0, Math.min(1, value));
        this.value.set(clamped);
        persistVolume(clamped);
        this.deps.apply(clamped);
    }

    hasInitializedController(controller: PlayerController): boolean {
        return this.initializedControllers.has(controller);
    }

    beginCapabilityEpoch(
        controller: PlayerController,
        enabled: boolean
    ): boolean {
        if (!enabled) {
            this.deactivateController(controller);
            return false;
        }
        return !this.hasInitializedController(controller);
    }

    deactivateController(controller: PlayerController): void {
        this.initializedControllers.delete(controller);
        this.pendingInitialSnapshots.delete(controller);
    }

    initializeController(controller: PlayerController, snapshot: number): void {
        if (this.initializedControllers.has(controller)) {
            return;
        }
        this.initializedControllers.add(controller);
        if (this.phone || localStorage.getItem('volume') !== null) {
            this.deps.apply(this.value());
            this.pendingInitialSnapshots.set(controller, snapshot);
        } else {
            this.reconcile(snapshot);
        }
    }

    reconcileController(controller: PlayerController, snapshot: number): void {
        if (!this.initializedControllers.has(controller)) {
            return;
        }
        if (this.pendingInitialSnapshots.get(controller) === snapshot) {
            this.pendingInitialSnapshots.delete(controller);
            return;
        }
        this.pendingInitialSnapshots.delete(controller);
        this.reconcile(snapshot);
    }

    adjust(delta: number): void {
        const next = this.value() + delta;
        this.set(next);
        this.deps.flash(
            volumeIcon(this.value()),
            `${Math.round(this.value() * 100)}%`
        );
    }

    toggleMute(): void {
        const current = this.value();
        if (current > 0) {
            this.mutedVolume = current;
            this.set(0);
            this.deps.flash('volume_off', this.deps.mutedLabel());
        } else {
            const restored = this.mutedVolume || 0.5;
            this.set(restored);
            this.deps.flash(
                volumeIcon(restored),
                `${Math.round(restored * 100)}%`
            );
        }
    }

    /** Reconcile the optimistic value with the authoritative player state. */
    reconcile(value: number): void {
        this.value.set(value);
    }

    hoverEnter(): void {
        this.clearTimer();
        this.deps.openPopover();
    }

    hoverLeave(): void {
        this.clearTimer();
        this.closeTimer = window.setTimeout(() => {
            this.deps.closePopover();
            this.closeTimer = null;
        }, VOLUME_POPOVER_CLOSE_DELAY_MS);
    }

    dispose(): void {
        this.clearTimer();
    }

    private clearTimer(): void {
        if (this.closeTimer !== null) {
            clearTimeout(this.closeTimer);
            this.closeTimer = null;
        }
    }
}

/**
 * Gives each new engine the volume, then follows the one it reports. Moved
 * out of the controls unchanged, so that the component stays under its line
 * limit; call it from an injection context (the component's constructor).
 */
export function followControllerVolume(
    volume: ControlsVolume,
    controls: {
        readonly controller: Signal<PlayerController>;
        readonly capabilities: Signal<PlayerControlsCapabilities>;
    },
    reported: Signal<number>
): void {
    effect(() => {
        const controller = controls.controller();
        if (
            !volume.beginCapabilityEpoch(
                controller,
                controls.capabilities().volume
            )
        ) {
            return;
        }
        const snapshot = reported();
        untracked(() => volume.initializeController(controller, snapshot));
    });
    effect(() => {
        const controller = controls.controller();
        const snapshot = reported();
        untracked(() => volume.reconcileController(controller, snapshot));
    });
}
