import { InjectionToken } from '@angular/core';

/** Along the list: the channel after the one playing, or the one before. */
export type PlayerChannelZapDirection = 'next' | 'previous';

/** The channel a sliding finger aims at, told before it lifts (C720 A). */
export interface PlayerChannelZapTarget {
    /** As the page writes it on its tiles. */
    readonly name: string;
    /** What is on there now, when the page has it already. */
    readonly programme?: string | null;
}

/**
 * C151 (Hugo, 27 Nov 2026 at 02:12: « les flèches que tu as indiquées mettre
 * sur pause ou passer à la prochaine chaîne » ; 02:21: « Quand j'appuie sur
 * le bouton, oui, il doit aller à la chaîne d'avant »): in Direct, the
 * keyboard's « suivant » plays the next channel of the list and « précédent »
 * the one before, as a TV remote does — no longer the channel last watched,
 * which ⌫ and the player's button still bring back (idea 34).
 *
 * A live host provides it, as it provides `PLAYER_CHANNEL_RECALL`: the
 * controls inject it optionally, so a film, an episode or a host without a
 * list keep their keys (the next episode, the channel last watched, 15 s).
 */
export interface PlayerChannelZapHost {
    /**
     * Tunes the channel after (or before) the one playing in the list it
     * plays from, round at its ends. False when there is no such list — no
     * channel playing in it, or a single one — or on a replay, which keeps
     * its 15 s as a film does: nothing is tuned then, and the key does what
     * it did before.
     *
     * `quick`: right after another press. The channel it leaves was only
     * walked past, never watched (`WebPlayerZapBurst`).
     */
    zapChannel(direction: PlayerChannelZapDirection, quick?: boolean): boolean;
    /**
     * Whether `zapChannel('next')` has a channel to tune: the little window
     * over Windows draws its button only then (idea 2). Signals only, read at
     * each of its frames; without it, no button.
     */
    canZap?(): boolean;
    /**
     * 4.25 (C720 A): the channel `zapChannel(direction)` would tune, for the
     * finger still sliding towards it (« France 2 · Journal de 20 h »). Never
     * asks the provider anything. Null, or without it: the player says « la
     * chaîne d'après ».
     */
    zapTarget?(
        direction: PlayerChannelZapDirection
    ): PlayerChannelZapTarget | null;
    /**
     * A finger starts to slide towards another channel; false: it changed
     * nothing. For `WebPlayerZapBurst`: a page has nothing to do of it.
     */
    zapAims?(aims: boolean): void;
}

export const PLAYER_CHANNEL_ZAP = new InjectionToken<PlayerChannelZapHost>(
    'PLAYER_CHANNEL_ZAP'
);
