import { DestroyRef, Signal, computed, inject } from '@angular/core';
import type { ControlsSettings } from './controls-settings';
import type { PlayerChannelZapHost } from './player-channel-zap';
import type { PlayerControlsState } from './player-controls.model';

/** What comes after: the season's next episode, or the list's next channel. */
export type PlayerRemoteNext = 'episode' | 'channel';

/**
 * Idea 2 — the big player's commands, lent to the little window over Windows
 * (`inline-player-mini-float.ts`), which has no control of its own. Read at
 * each of its frames: signals only, never the page's nodes, late while Aurora
 * is reduced.
 */
export interface PlayerRemote {
    /** The controls' own element: tells whose player it is. */
    readonly host: HTMLElement;
    readonly canSeek: () => boolean;
    readonly seekBy: (seconds: number) => void;
    /** `null`: nothing after. */
    readonly next: () => PlayerRemoteNext | null;
    readonly playNext: () => void;
    /** Shown or not; `null`: this title gives none. */
    readonly subtitles: () => boolean | null;
    readonly toggleSubtitles: () => void;
}

/** The player controls, as far as their remote touches them. */
export interface RemoteControls {
    readonly state: Signal<PlayerControlsState>;
    readonly canSeek: () => boolean;
    readonly settings: Pick<ControlsSettings, 'groups' | 'toggleSubtitles'>;
    readonly channelZap: PlayerChannelZapHost | null;
    seekBy(seconds: number): void;
    requestNextEpisode(): void;
}

const lent = new Set<PlayerRemote>();

/** The remote of the player drawn in `player`; the last drawn, of two. */
export function playerRemoteIn(player: Element | null): PlayerRemote | null {
    let found: PlayerRemote | null = null;
    for (const remote of lent) {
        if (player?.contains(remote.host)) {
            found = remote;
        }
    }
    return found;
}

/** Lends the controls' commands while they live (an injection context). */
export function lendRemote(controls: RemoteControls, host: HTMLElement): void {
    const next = computed<PlayerRemoteNext | null>(() => {
        if (controls.state().canNextEpisode) {
            return 'episode';
        }
        return controls.channelZap?.canZap?.() ? 'channel' : null;
    });
    const remote: PlayerRemote = {
        host,
        canSeek: () => controls.canSeek(),
        seekBy: (seconds) => controls.seekBy(seconds),
        next,
        playNext: () => {
            if (next() === 'episode') {
                controls.requestNextEpisode();
            } else {
                controls.channelZap?.zapChannel('next');
            }
        },
        subtitles: computed(() => {
            const { subtitlesEnabled, subtitleTracks } = controls.state();
            return controls.settings.groups().subtitles &&
                (subtitlesEnabled || subtitleTracks.length > 0)
                ? subtitlesEnabled
                : null;
        }),
        toggleSubtitles: () => controls.settings.toggleSubtitles(),
    };
    lent.add(remote);
    inject(DestroyRef).onDestroy(() => lent.delete(remote));
}
