import { InjectionToken, type Signal } from '@angular/core';

/** A programme on air: its title, and its own start and end on the clock. */
export interface PlayerLiveProgramme {
    readonly title: string;
    readonly startMs: number;
    readonly stopMs: number;
}

/**
 * 5-BARRE-PROGRAMME-F5 (C351 c; Hugo, 10 Dec 2026 at 20:30, #766: « a faire
 * en serie 5 »): on a live channel, the player's bar is the programme on air
 * — its start, its end, how far the broadcast is — instead of the LIVE badge
 * alone. Never the time watched.
 *
 * A live host provides it, as it provides `PLAYER_CHANNEL_RECALL`: the
 * timeline injects it optionally, so a host without a guide keeps the badge.
 */
export interface PlayerLiveProgrammeHost {
    /** From the channel's guide, its offset applied; null without one. */
    readonly onAir: Signal<PlayerLiveProgramme | null>;
}

export const PLAYER_LIVE_PROGRAMME =
    new InjectionToken<PlayerLiveProgrammeHost>('PLAYER_LIVE_PROGRAMME');
