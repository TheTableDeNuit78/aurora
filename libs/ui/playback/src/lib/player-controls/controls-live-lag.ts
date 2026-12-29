import {
    type Signal,
    computed,
    effect,
    signal,
    untracked,
} from '@angular/core';
import { formatTime } from './controls-format.utils';
import type {
    PlayerController,
    PlayerControlsState,
} from './player-controls.model';

/**
 * From this far behind the broadcast, the LIVE badge turns into « Revenir au
 * direct » (idea 10; the old app's threshold, `PlayerHost.tsx:2038`). A
 * shorter stall stays a stall, not a delay worth a button.
 */
export const LIVE_LAG_THRESHOLD_SECONDS = 6;

interface LiveLagAnchor {
    readonly wallMs: number;
    readonly position: number;
}

/**
 * How far live playback has fallen behind the broadcast, the same way for
 * every engine: the wall-clock time since the channel started playing, minus
 * the time its position advanced. A pause or a stall adds to it; a jump
 * forward, or a faster speed, takes it back. Edge-based guesses would read
 * an HLS player's normal distance to its playlist end as a delay.
 */
export class ControlsLiveLag {
    private readonly anchor = signal<LiveLagAnchor | null>(null);
    /** Ticks once a second while anchored: a paused video emits nothing. */
    private readonly tick = signal(0);
    private readonly state = computed(() => this.controller().state());

    /** Built in an injection context; `now` (milliseconds) is for tests. */
    constructor(
        private readonly controller: Signal<PlayerController>,
        private readonly now: () => number = () => Date.now()
    ) {
        effect(() => {
            const state = this.state();
            untracked(() => this.follow(state));
        });
        effect((onCleanup) => {
            if (this.anchor() === null) {
                return;
            }
            const timer = setInterval(
                () => this.tick.update((value) => value + 1),
                1000
            );
            onCleanup(() => clearInterval(timer));
        });
    }

    /** Seconds behind the broadcast; 0 when not anchored on live playback. */
    readonly seconds = computed(() => {
        this.tick();
        const anchor = this.anchor();
        return anchor
            ? Math.max(0, this.rawLag(anchor, this.state().positionSeconds))
            : 0;
    });

    /** `7:03` once the delay is worth a button; null otherwise. */
    readonly text = computed(() => {
        const seconds = this.seconds();
        return seconds >= LIVE_LAG_THRESHOLD_SECONDS &&
            typeof this.controller().commands.goToLive === 'function'
            ? formatTime(seconds)
            : null;
    });

    goToLive(): void {
        const commands = this.controller().commands;
        if (typeof commands.goToLive !== 'function') {
            return;
        }
        commands.goToLive(this.seconds());
        // As live as the stream allows: counted again from the next frame.
        this.anchor.set(null);
    }

    /**
     * Idea 43: a jump inside what the player holds. The delay follows it; left
     * to `follow`, a place behind the anchor is a reloaded source's.
     */
    jump(move: () => void): void {
        const broadcast = this.state().positionSeconds + this.seconds();
        move();
        const position = this.state().positionSeconds;
        this.anchor.set({
            wallMs: this.now() - Math.max(0, broadcast - position) * 1000,
            position,
        });
    }

    private follow(state: PlayerControlsState): void {
        if (
            !state.isLive ||
            state.status === 'idle' ||
            state.status === 'error' ||
            state.status === 'ended'
        ) {
            this.anchor.set(null);
            return;
        }
        const anchor = this.anchor();
        const position = state.positionSeconds;
        if (anchor === null) {
            if (state.status === 'playing') {
                this.anchor.set({ wallMs: this.now(), position });
            }
            return;
        }
        if (position < anchor.position - 1) {
            // A reloaded or switched source starts its clock again.
            this.anchor.set(
                state.status === 'playing'
                    ? { wallMs: this.now(), position }
                    : null
            );
            return;
        }
        if (this.rawLag(anchor, position) < 0) {
            // Ahead of the anchor (a jump forward, a faster speed): the
            // delay is gone, and counting restarts from here.
            this.anchor.set({ wallMs: this.now(), position });
        }
    }

    private rawLag(anchor: LiveLagAnchor, position: number): number {
        return (
            (this.now() - anchor.wallMs) / 1000 - (position - anchor.position)
        );
    }
}
