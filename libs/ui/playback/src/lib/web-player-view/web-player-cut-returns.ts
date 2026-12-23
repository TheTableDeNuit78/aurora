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
    take(issue: PlaybackDiagnostic): boolean;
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
    const film = new WebPlayerCutRestart(deps);
    const channel = new WebPlayerLiveReturn(deps);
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
        take: (issue) => film.take(issue) || channel.take(issue),
        recovered: () => {
            film.recovered();
            channel.recovered();
        },
        applied: (newTitle) => {
            film.applied(newTitle);
            channel.applied(newTitle);
        },
        heard: (event) => {
            film.heard(event);
            channel.heard(event.playing);
        },
        startedByHand: () => {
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
