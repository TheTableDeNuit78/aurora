import { Signal, computed, inject } from '@angular/core';
import { FullscreenPanelOpener } from '../fullscreen-channel-panel/fullscreen-panel-opener';
import { PLAYER_CHANNEL_RECALL } from './player-channel-recall';
import type {
    PlayerControlsState,
    PlayerMediaTitle,
} from './player-controls.model';
import { PLAYER_START_OVER } from './player-start-over';

export interface ControlsTopChromeDeps {
    readonly showControls: Signal<boolean>;
    readonly isFullscreen: Signal<boolean>;
    readonly mediaTitle: Signal<PlayerMediaTitle | null>;
    readonly state: Signal<PlayerControlsState>;
}

/**
 * The chrome along the overlay's top edge: the fullscreen media title, the
 * corner buttons — a phone's side list (4.57), the previous channel (idea 34)
 * and « Revoir depuis le début » or, while it replays, the way back to the
 * broadcast (idea 17) — and the one scrim they share. Built in the component's injection context:
 * a live host's channel memory and archive come from `PLAYER_CHANNEL_RECALL`
 * and `PLAYER_START_OVER`, when it provides them.
 */
export class ControlsTopChrome {
    private readonly channelRecall = inject(PLAYER_CHANNEL_RECALL, {
        optional: true,
    });
    private readonly startOverHost = inject(PLAYER_START_OVER, {
        optional: true,
    });

    private readonly panelOpener = inject(FullscreenPanelOpener, {
        optional: true,
    });

    constructor(private readonly deps: ControlsTopChromeDeps) {}

    // The page around the player already names the content; the overlay only
    // fills that gap in fullscreen, where no other chrome is visible.
    readonly fullscreenMediaTitle = computed<PlayerMediaTitle | null>(() => {
        if (!this.deps.showControls() || !this.deps.isFullscreen()) {
            return null;
        }
        const mediaTitle = this.deps.mediaTitle();
        return mediaTitle?.primary?.trim() ? mediaTitle : null;
    });

    /** On a phone in full screen: its channels, or a series' episodes. */
    readonly sideList = computed(() =>
        this.deps.showControls() ? (this.panelOpener?.offer() ?? null) : null
    );

    /** The channel the corner button goes back to, on live playback only. */
    readonly previousChannel = computed(() =>
        this.deps.showControls() && this.deps.state().isLive
            ? (this.channelRecall?.previousName() ?? null)
            : null
    );

    /** Its number, when the host tells it. */
    readonly previousChannelId = computed(
        () => this.channelRecall?.previousId?.() ?? null
    );

    /** The programme on air the corner replays from its start (idea 17). */
    readonly startOverTitle = computed(() =>
        this.deps.showControls() && this.deps.state().isLive
            ? (this.startOverHost?.programTitle() ?? null)
            : null
    );

    /** While that replay plays, the corner's way back to the broadcast. */
    readonly backToLive = computed(
        () =>
            this.deps.showControls() &&
            !this.deps.state().isLive &&
            (this.startOverHost?.replaying() ?? false)
    );

    /** How many buttons the corner holds; the title keeps clear of them. */
    readonly cornerButtons = computed(
        () =>
            [
                this.sideList() !== null,
                this.previousChannel() !== null,
                this.startOverTitle() !== null || this.backToLive(),
            ].filter(Boolean).length
    );

    /**
     * The top scrim is shared by every piece of top chrome (the fullscreen
     * media title and the corner buttons): rendering one per consumer would
     * stack two gradients and darken the overlap twice. With none of it, only
     * the phone keeps the scrim, for its host's row (the template).
     */
    readonly showTopScrim = computed(
        () =>
            this.deps.showControls() &&
            (this.cornerButtons() > 0 || this.fullscreenMediaTitle() !== null)
    );

    goBackToPreviousChannel(): void {
        this.channelRecall?.goBack();
    }

    startOver(): void {
        this.startOverHost?.startOver();
    }

    startOverAhead(event: PointerEvent): void {
        this.startOverHost?.startOverAhead?.(event);
    }

    goBackToLive(): void {
        this.startOverHost?.backToLive();
    }
}
