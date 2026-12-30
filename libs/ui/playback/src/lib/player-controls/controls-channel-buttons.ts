import { Signal, computed, linkedSignal } from '@angular/core';
import type {
    PlayerChannelZapDirection,
    PlayerChannelZapHost,
    PlayerChannelZapTarget,
} from './player-channel-zap';
import type {
    PlayerControlsState,
    PlayerMediaTitle,
} from './player-controls.model';
import { isTouchPhone } from './touch-phone';

/**
 * What the buttons read of the player controls, or of the error card that
 * stands in for them, each time they need it.
 */
export interface ChannelButtonsControls {
    readonly channelZap: PlayerChannelZapHost | null;
    readonly state: Signal<Pick<PlayerControlsState, 'isLive'>>;
    readonly mediaTitle: Signal<PlayerMediaTitle | null>;
    readonly controlsAreVisible: Signal<boolean>;
    reveal(): void;
}

/**
 * The channel before and the one after, each side of Play, in Direct on a
 * phone (the mobile app, 3.35). A phone has no media key: changing channel
 * meant making the picture small, then finding the list again. The list and
 * its order are the media keys' own (`PLAYER_CHANNEL_ZAP`), so a replay, a film
 * and the PC show nothing new.
 */
export class ControlsChannelButtons {
    private readonly phone = isTouchPhone();

    readonly shown = computed(
        () =>
            this.phone &&
            this.controls.channelZap !== null &&
            this.controls.state().isLive
    );

    /**
     * The list holds no other channel: greyed until another one plays, or the
     * controls come back (a list still loading had nothing to give).
     */
    readonly alone = linkedSignal({
        source: () =>
            this.controls.controlsAreVisible()
                ? this.controls.mediaTitle()?.primary
                : null,
        computation: () => false,
    });

    constructor(private readonly controls: ChannelButtonsControls) {}

    zap(direction: PlayerChannelZapDirection): void {
        this.controls.reveal();
        if (!this.controls.channelZap?.zapChannel(direction)) {
            this.alone.set(true);
        }
    }

    /** Where a finger that slides would go, before it lifts (C720 A). */
    target(
        direction: PlayerChannelZapDirection
    ): PlayerChannelZapTarget | null {
        return this.controls.channelZap?.zapTarget?.(direction) ?? null;
    }

    /** A finger slides towards another channel; false: it changed nothing. */
    aims(aims: boolean): void {
        this.controls.channelZap?.zapAims?.(aims);
    }
}
