import {
    InjectionToken,
    computed,
    inject,
    signal,
    type Signal,
} from '@angular/core';

const guideOpen = signal(false);
new MutationObserver(() =>
    guideOpen.set(!!document.querySelector('app-epg-guide app-epg-guide-row'))
).observe(document.body, { childList: true, subtree: true });

/**
 * 3R-ROND-LECTEUR-COMMUN-F4 (C515 C — Hugo, 11 Dec 2026 at 18:26: « 515C »):
 * one round in the middle of the shared player while the video waits for
 * its data — as it starts and at each cut (`loading`: playing, short of
 * data; a jump's restart too) — in every screen that plays through the
 * shared controls. The old app showed one (`PlayerHost.tsx:2962-2964`);
 * this one waits 300 ms before it shows (the stylesheet), so a quick start
 * or a short wait never flashes it.
 *
 * Never two rounds one over the other: a host that shows its own round over
 * the player provides this, the way it provides `PLAYER_CHANNEL_RECALL`
 * (Direct while « Compte plein » holds its start, 3R-ROND-LECTEUR); the
 * shared round keeps quiet then — except in fullscreen, where the host's
 * round, beside the player, is out of sight.
 */
export interface PlayerStartRoundHost {
    /** The host's own round over the player is up. */
    readonly showsStartRound: Signal<boolean>;
}

export const PLAYER_START_ROUND = new InjectionToken<PlayerStartRoundHost>(
    'PLAYER_START_ROUND'
);

/** Whether the shared round turns (see {@link PLAYER_START_ROUND}). */
export function showsWaitingRound(
    loading: boolean,
    hostShowsStart: boolean,
    fullscreen: boolean
): boolean {
    return loading && (!hostShowsStart || fullscreen);
}

/** The controls' round, read from their state and their host (if any). */
export function waitingRoundOf(controls: {
    readonly isLoading: Signal<boolean>;
    readonly isFullscreen: Signal<boolean>;
}): Signal<boolean> {
    const host = inject(PLAYER_START_ROUND, { optional: true });
    return computed(() =>
        showsWaitingRound(
            guideOpen(),
            guideOpen() ? false : (host?.showsStartRound() ?? false),
            controls.isFullscreen()
        )
    );
}
