import { InjectionToken, type Signal } from '@angular/core';

/** One version of the channel playing: its HD, its FHD, its 4K. */
export interface PlayerLiveVersion {
    readonly id: number;
    /** « FHD », « 4K HDR »; '' when the provider says no quality. */
    readonly quality: string;
    /** The provider's name, when two versions say the same quality. */
    readonly name: string | null;
    readonly selected: boolean;
}

/**
 * Idea 44 (IDEES-DEC-2026.md: « Un petit menu sur la ligne et dans le lecteur
 * change de version »): the versions of the channel playing, first in the
 * settings panel. A live host provides it, as it provides `PLAYER_START_OVER`:
 * the controls inject it optionally, so a film shows nothing.
 */
export interface PlayerLiveVersionsHost {
    /** The best picture first; empty when the channel has only one version. */
    readonly playerVersions: Signal<readonly PlayerLiveVersion[]>;
    /** Plays that version, and keeps it as the one its channel shows. */
    readonly playVersion: (id: number) => void;
}

export const PLAYER_LIVE_VERSIONS = new InjectionToken<PlayerLiveVersionsHost>(
    'PLAYER_LIVE_VERSIONS'
);
