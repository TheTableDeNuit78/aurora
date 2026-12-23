import {
    computed,
    DestroyRef,
    effect,
    inject,
    type Signal,
} from '@angular/core';
import type { PlaybackDiagnostic } from '@iptvnator/playback/util';
import type { PlayerTimeUpdate } from '../playback-history/player-time-update';
import { dropHeldPictureInPicture } from '../player-controls/web-video-picture-in-picture-lifecycle';
import {
    WebPlayerCutRestart,
    type WebPlayerCutRestartDeps,
} from './web-player-cut-restart';
import {
    WebPlayerLiveReturn,
    type WebPlayerLiveReturnDeps,
} from './web-player-live-return';

/**
 * What comes back by itself after a cut, as one for the player's view: a film
 * ({@link WebPlayerCutRestart}) or a channel ({@link WebPlayerLiveReturn}),
 * each by its own rule, never both for one stream (`isLive`).
 */
export interface WebPlayerCutReturns {
    readonly film: WebPlayerCutRestart;
    readonly channel: WebPlayerLiveReturn;
    readonly reconnecting: Signal<boolean>;
    readonly accountFull: Signal<boolean>;
    /** « La chaîne est coupée, je réessaie »; « Arrêter » once it is ours. */
    readonly channelDown: Signal<boolean>;
    readonly channelAwaited: Signal<boolean>;
    /**
     * 3R-DIRECT-EN-PAUSE-REPART-SEUL-F8: Aurora paused what plays (the PC
     * locked or asleep, its window hidden), and he started nothing since.
     * Whatever fails or comes back meanwhile starts nothing by itself: it
     * would speak behind a locked PC, on the account's only place.
     */
    readonly hushed: () => boolean;
    take(issue: PlaybackDiagnostic): boolean;
    /** The network is back: true when nothing else is to start. */
    online(): boolean;
    /** « Lecture », whichever button gave it. */
    resumed(): void;
    recovered(): void;
    applied(newTitle: boolean): void;
    heard(event: PlayerTimeUpdate): void;
    startedByHand(): void;
    cancel(): void;
}

/** Called where the view is built: it holds an `effect`. */
export function createWebPlayerCutReturns(
    deps: WebPlayerCutRestartDeps & WebPlayerLiveReturnDeps
): WebPlayerCutReturns {
    let paused = false;
    const hushed = () => paused;
    const film = new WebPlayerCutRestart(deps, hushed);
    const channel = new WebPlayerLiveReturn(deps, hushed);
    const channelAwaited = computed(() => channel.phase() === 'waiting');
    const reconnecting = computed(
        () =>
            film.phase() !== null ||
            channel.phase() !== null ||
            channel.noticed()
    );
    // Given up, or left: the small window it was watched in closes.
    effect(() => {
        if (!reconnecting()) dropHeldPictureInPicture();
    });
    const unsubscribe = window.electron?.onWindowHiddenToTray?.(() => {
        // First: the failure they may show starts nothing either.
        paused = true;
        film.appPaused();
        channel.appPaused();
    });
    if (unsubscribe) inject(DestroyRef).onDestroy(unsubscribe);
    return {
        film,
        channel,
        reconnecting,
        accountFull: computed(
            () => film.accountFull() || channel.accountFull()
        ),
        channelDown: computed(() => channelAwaited() || channel.noticed()),
        channelAwaited,
        hushed,
        take: (issue) => film.take(issue) || channel.take(issue),
        online: () => paused || channel.online(),
        resumed: () => {
            paused = false;
            film.resumed();
        },
        recovered: () => {
            film.recovered();
            channel.recovered();
        },
        applied: (newTitle) => {
            if (newTitle) paused = false;
            film.applied(newTitle);
            channel.applied(newTitle);
        },
        heard: (event) => {
            if (event.playing) paused = false;
            film.heard(event);
            channel.heard(event.playing);
        },
        startedByHand: () => {
            paused = false;
            film.startedByHand();
            channel.startedByHand();
        },
        cancel: () => {
            film.cancel();
            channel.cancel();
            dropHeldPictureInPicture();
        },
    };
}
