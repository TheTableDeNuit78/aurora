import {
    computed,
    DestroyRef,
    effect,
    inject,
    type Signal,
} from '@angular/core';
import type { PlaybackDiagnostic } from '@iptvnator/playback/util';
import { ASK_PLACE_AFTER_CUT, NOTE_PLAYBACK_CUT } from '@iptvnator/services';
import { phoneApp } from '@iptvnator/shared/interfaces';
import {
    FILM_RESTED,
    type FilmRested,
} from '../html-video-player/html-video-rest';
import type { PlayerTimeUpdate } from '../playback-history/player-time-update';
import { FILM_WANTED, type FilmWanted } from '../player-controls/film-wanted';
import { dropHeldPictureInPicture } from '../player-controls/web-video-picture-in-picture-lifecycle';
import { followFilmRedemands } from './film-redemands.service';
import { WebPlayerCutRestart } from './web-player-cut-restart';
import type { WebPlayerCutRestartDeps } from './web-player-cut-restart.deps';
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
    /** The phone has no network: the channel comes back with it. */
    readonly channelOffline: Signal<boolean>;
    /**
     * 3R-DIRECT-EN-PAUSE-REPART-SEUL-F8: Aurora paused what plays (the PC
     * locked or asleep, its window hidden), and he started nothing since; or
     * the phone app is hidden (APK-MOBILE.md, 4.48). Whatever fails or comes
     * back meanwhile starts nothing by itself: it would speak behind a locked
     * PC, on the account's only place.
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

export type WebPlayerCutReturnsDeps = Omit<
    WebPlayerCutRestartDeps & WebPlayerLiveReturnDeps,
    'ask' | 'note'
> & {
    /** What the network's return starts, said late: it came unseen. */
    readonly networkBack: () => void;
};

/**
 * The phone app is hidden, or its screen off (`phone.js`). Android stops the
 * page's timers, not an answer on its way, nor the network's return: a film
 * started on it is paused at once, its connection open all the same.
 */
function followPhoneApp(leave: () => void, back: () => void): () => void {
    const onApp = (event: Event) => {
        if ((event as CustomEvent).detail?.order === 'back') back();
    };
    window.addEventListener('aurora:leave', leave);
    window.addEventListener('aurora:app', onApp);
    return () => {
        window.removeEventListener('aurora:leave', leave);
        window.removeEventListener('aurora:app', onApp);
    };
}

/** Called where the view is built: it injects, and holds an `effect`. */
export function createWebPlayerCutReturns(
    given: WebPlayerCutReturnsDeps
): WebPlayerCutReturns {
    const deps = {
        ...given,
        ask: inject(ASK_PLACE_AFTER_CUT),
        note: inject(NOTE_PLAYBACK_CUT),
    };
    let paused = false;
    // The phone app is hidden: a film it was opening may still say « play ».
    let away = false;
    let networkMissed = false;
    const hushed = () => paused || away;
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
    const unsubscribe = phoneApp()
        ? followPhoneApp(
              () => {
                  away = true;
                  // « Compte plein » goes on asking once in sight again.
                  if (!film.accountFull()) film.appPaused();
                  if (!channel.accountFull()) channel.appPaused();
              },
              () => {
                  away = false;
                  if (networkMissed) deps.networkBack();
              }
          )
        : window.electron?.onWindowHiddenToTray?.(() => {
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
        channelOffline: channel.awaitsNetwork,
        hushed,
        take: (issue) => film.take(issue) || channel.take(issue),
        online: () => {
            // Said late, it is missed no more.
            networkMissed = hushed();
            return networkMissed || channel.online();
        },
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

/** What the player on `stage` says of its film, and what Electron asks. */
export function hearFilm(
    stage: HTMLElement,
    { film, resumed }: Pick<WebPlayerCutReturns, 'film' | 'resumed'>,
    urls: () => readonly string[]
): void {
    const sayRested = followFilmRedemands(urls, (cut) => film.mayGoOn(cut));
    // His « Lecture », whichever button gave it: a media event does not
    // bubble, it is heard on its way down.
    stage.addEventListener('play', () => resumed(), true);
    stage.addEventListener(FILM_WANTED, (event) => {
        const { closed, go } = (event as CustomEvent<FilmWanted>).detail;
        if (closed && film.wanted(closed, go)) event.preventDefault();
    });
    stage.addEventListener(FILM_RESTED, (event) => {
        const { closedAt } = (event as CustomEvent<FilmRested>).detail;
        if (film.fellAsleep(closedAt)) sayRested();
    });
}
