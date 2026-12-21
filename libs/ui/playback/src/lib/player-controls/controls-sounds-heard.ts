import {
    InjectionToken,
    computed,
    effect,
    inject,
    untracked,
} from '@angular/core';
import type { PlayerController, PlayerTrack } from './player-controls.model';

/** Told the sounds a title lists once it plays, then each list that changes. */
export type SoundsHeardListener = (sounds: readonly PlayerTrack[]) => void;

export interface PlayerSoundsHeard {
    /**
     * The listener of the title these controls play; `null` when nobody needs
     * its sounds (a channel, the phone).
     */
    begin(): SoundsHeardListener | null;
}

/** Provided by the player view; absent, nobody is told. */
export const PLAYER_SOUNDS_HEARD = new InjectionToken<PlayerSoundsHeard>(
    'PLAYER_SOUNDS_HEARD'
);

/**
 * The sounds of the title that plays, told to the player view (Hugo, 20 Dec
 * 2026 at 01:25: a film heard in French goes with the French ones). Once it
 * plays, its list is whole; the sound relay then gives its own, longer one.
 * The engine's snapshots come four times a second: only a list that changed
 * is told.
 */
export function tellSoundsHeard(controller: () => PlayerController): void {
    const tell = inject(PLAYER_SOUNDS_HEARD, { optional: true })?.begin();
    if (!tell) return;
    const heard = computed(
        () => {
            const { status, audioTracks } = controller().state();
            return status === 'playing' ? audioTracks : null;
        },
        { equal: sameSounds }
    );
    effect(() => {
        const sounds = heard();
        if (sounds?.length) untracked(() => tell(sounds));
    });
}

/** A pause, or the same sounds in another object, says nothing new. */
function sameSounds(
    before: readonly PlayerTrack[] | null,
    now: readonly PlayerTrack[] | null
): boolean {
    if (now === null) return true;
    return (
        before !== null &&
        before.length === now.length &&
        now.every(
            (sound, index) =>
                sound.language === before[index].language &&
                sound.label === before[index].label
        )
    );
}
