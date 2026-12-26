import { InjectionToken, type Signal } from '@angular/core';

/**
 * Idea 17 (`notes/comparaison-aurora/CHOISIES.md:80-83`, C105): « Revoir
 * depuis le début » — the programme on air, replayed from its start out of
 * the channel's archive. The old Aurora left it unfinished (D628,
 * `docs/IDEES.md:46`); IPTVnator's own programme dialog has the replay, but
 * nothing in the player.
 *
 * A live host provides it, as it provides `PLAYER_CHANNEL_RECALL`: the
 * controls inject it optionally, so a film, an episode or a host without an
 * archive shows nothing.
 */
export interface PlayerStartOverHost {
    /**
     * The programme on air that the button replays from its start,
     * display-ready; null when the channel's archive does not hold it (no
     * archive, no programme guide, a start outside the archive window).
     */
    readonly programTitle: Signal<string | null>;
    /** Plays it from its start. */
    readonly startOver: () => void;
    /**
     * The button goes down on it: the click is told once it is released, and
     * what it plays can be asked for before.
     */
    readonly startOverAhead?: (event: PointerEvent) => void;
    /**
     * Whether the player plays such a replay — a programme that was on air
     * when it started. The corner then offers the broadcast back.
     */
    readonly replaying: Signal<boolean>;
    /** Back to the channel's live broadcast. */
    readonly backToLive: () => void;
}

export const PLAYER_START_OVER = new InjectionToken<PlayerStartOverHost>(
    'PLAYER_START_OVER'
);
