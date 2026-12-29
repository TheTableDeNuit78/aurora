import { Signal, computed, signal } from '@angular/core';
import { isRefusalClip } from '@iptvnator/shared/interfaces';
import type {
    PlayerControlsCapabilities,
    PlayerControlsState,
    PlayerUpNextItem,
} from './player-controls.model';

/**
 * Seconds before the end at which the card appears: late enough to land in
 * the credits rather than in the last scene, long enough to read and tap (on
 * a PC as on a phone).
 */
export const UP_NEXT_LEAD_SECONDS = 30;

export interface ControlsUpNextDeps {
    item: Signal<PlayerUpNextItem | null>;
    state: Signal<PlayerControlsState>;
    capabilities: Signal<PlayerControlsCapabilities>;
    showControls: Signal<boolean>;
    /** The settings panel covers the card's corner; it yields while open. */
    settingsOpen: Signal<boolean>;
}

/** What the player controls give their "Up next" card. */
export interface UpNextControls {
    readonly upNext: Signal<PlayerUpNextItem | null>;
    readonly state: Signal<PlayerControlsState>;
    readonly capabilities: Signal<PlayerControlsCapabilities>;
    readonly showControls: Signal<boolean>;
    readonly settings: { readonly isOpen: Signal<boolean> };
}

/**
 * The card of the player controls, which pass themselves once the fields it
 * reads are set (they come before it).
 */
export function upNextOf(controls: UpNextControls): ControlsUpNextDeps {
    return {
        item: controls.upNext,
        state: controls.state,
        capabilities: controls.capabilities,
        showControls: controls.showControls,
        settingsOpen: controls.settings.isOpen,
    };
}

/**
 * When the "Up next" card shows: a series host supplied the next episode
 * (possibly the first one after the extras, which the transport's
 * `canNextEpisode` does not cover), the engine plays series,
 * the episode has a known length, and its last 30 seconds are reached. Live
 * streams and open-ended VOD never qualify because they have no remaining time
 * to count down. The viewer can dismiss the card for the episode it points to,
 * and it shrinks to a compact pill once it has been seen.
 */
export class ControlsUpNext {
    constructor(private readonly deps: ControlsUpNextDeps) {}

    /** Label of the next episode whose card the viewer closed. */
    private readonly dismissedLabel = signal<string | null>(null);
    /** Label of the next episode whose card has collapsed to a pill. */
    private readonly collapsedLabel = signal<string | null>(null);

    private readonly duration = computed(() => {
        const { durationSeconds } = this.deps.state();
        return typeof durationSeconds === 'number' &&
            Number.isFinite(durationSeconds) &&
            durationSeconds > 0
            ? durationSeconds
            : null;
    });

    readonly remainingSeconds = computed(() => {
        const duration = this.duration();
        if (duration === null) {
            return null;
        }
        const position = Math.max(0, this.deps.state().positionSeconds);
        return Math.max(0, duration - position);
    });

    readonly item = computed<PlayerUpNextItem | null>(() => {
        const item = this.deps.item();
        const remaining = this.remainingSeconds();
        const state = this.deps.state();
        if (
            !item ||
            remaining === null ||
            remaining > UP_NEXT_LEAD_SECONDS ||
            // The provider's refusal, not the episode: its end starts nothing.
            isRefusalClip(
                this.duration() ?? 0,
                item.playingTitleSeconds ?? 0
            ) ||
            item.label === this.dismissedLabel() ||
            state.isLive ||
            // An ended episode with autoplay off schedules no switch: a
            // countdown would promise one. Autoplay replaces the playback.
            state.status === 'ended' ||
            !this.deps.capabilities().seriesNavigation ||
            !this.deps.showControls() ||
            this.deps.settingsOpen()
        ) {
            return null;
        }
        return item;
    });

    readonly visible = computed(() => this.item() !== null);

    readonly collapsed = computed(() => {
        const item = this.item();
        return !!item && item.label === this.collapsedLabel();
    });

    /** Hides the card until the next episode it would point to changes. */
    dismiss(): void {
        this.dismissedLabel.set(this.item()?.label ?? null);
    }

    /** Shrinks the card to its pill for the rest of this episode. */
    collapse(): void {
        this.collapsedLabel.set(this.item()?.label ?? null);
    }
}
