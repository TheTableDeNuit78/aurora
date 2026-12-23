import { DestroyRef, inject } from '@angular/core';
import { phoneApp } from '@iptvnator/shared/interfaces';
import {
    PlaceBeforeRestart,
    type AskPlaceBeforeRestart,
} from '../web-video-support/place-before-restart';

/** Back in sight, the phone's Wi-Fi may need a moment: asked again after it. */
export const PHONE_RETURN_ASK_AGAIN_MS = 2_000;

/** So many times more, then the channel shows as cut. */
export const PHONE_RETURN_ASKS_MORE = 3;

export interface PhoneLiveDeps {
    /** The element, read when something happens (a static view child). */
    readonly video: () => HTMLVideoElement;
    readonly isLive: () => boolean;
    /** Takes the engine and its source away; the controls stay usable. */
    readonly cut: () => void;
    /** Asked before the channel starts again; null: nothing to ask. */
    readonly askPlace: () => AskPlaceBeforeRestart | null;
    /** Starts the same channel again, at its present. */
    readonly tune: () => void;
    /** Its place is somebody else's, or its account stays silent. */
    readonly fail: () => void;
}

export interface PhoneLive {
    /** Another channel starts: the one cut is not to come back. */
    forget(): void;
}

/**
 * In the phone app, a live channel gives its provider's connection back as
 * soon as the app is hidden, or the screen off: paused, its engine would go on
 * downloading, and an account often holds a single connection. Back in sight,
 * a channel that played starts again at its present; one in pause waits for
 * « Lecture ». A film keeps its place, and its source (3.14).
 *
 * The place it gave back may be somebody else's by then, and a second stream
 * cuts the first (measured on 22 Dec 2026 at 21:52): the account is asked
 * before the channel starts again, « Lecture » included.
 *
 * An injection context; nothing in a browser.
 */
export function followPhoneLive(deps: PhoneLiveDeps): PhoneLive {
    if (!phoneApp()) {
        return { forget: () => undefined };
    }
    // A player made once the app is hidden: a channel that comes back late.
    let hidden = document.visibilityState === 'hidden';
    let cut = false;
    let playedOn = false;
    let question: PlaceBeforeRestart | null = null;
    let askAgain: ReturnType<typeof setTimeout> | null = null;

    const dropQuestion = () => {
        question?.drop();
        question = null;
        if (askAgain !== null) clearTimeout(askAgain);
        askAgain = null;
    };
    const forget = () => {
        cut = false;
        dropQuestion();
    };

    const letGo = (playing: boolean) => {
        playedOn = playing;
        deps.cut();
        // Without a source, this closes what the element itself held open.
        deps.video().load();
        cut = true;
    };
    const comeBack = () => {
        // « Lecture » pressed during the question.
        if (question) return;
        const place = new PlaceBeforeRestart(deps.askPlace());
        question = place;
        let left = PHONE_RETURN_ASKS_MORE;
        const ask = () =>
            place.before({
                restart: () => {
                    forget();
                    deps.tune();
                },
                tryLater: () => {
                    if (left === 0) return false;
                    left -= 1;
                    askAgain = setTimeout(ask, PHONE_RETURN_ASK_AGAIN_MS);
                    return true;
                },
                fail: () => {
                    forget();
                    deps.fail();
                },
            });
        ask();
    };
    const onLeave = (event: Event) => {
        hidden = true;
        dropQuestion();
        if (!deps.isLive()) return;
        const playing = (
            event as CustomEvent<{ playing: Element[] }>
        ).detail.playing.includes(deps.video());
        // Said again to a page that was still opening: cut once.
        if (!cut) letGo(playing);
        // « Lecture » pressed, and the app hidden before the answer.
        else if (playing) playedOn = true;
    };
    const onApp = (event: Event) => {
        if ((event as CustomEvent).detail?.order !== 'back') {
            return;
        }
        hidden = false;
        if (cut && playedOn) {
            comeBack();
        }
    };
    const onPlay = (event: Event) => {
        if (event.target !== deps.video() || !deps.isLive()) {
            return;
        }
        if (hidden) {
            // Asked for before, it only starts now: it plays once back.
            letGo(true);
        } else if (cut) {
            comeBack();
        }
    };
    window.addEventListener('aurora:leave', onLeave);
    window.addEventListener('aurora:app', onApp);
    document.addEventListener('play', onPlay, true);
    inject(DestroyRef).onDestroy(() => {
        dropQuestion();
        window.removeEventListener('aurora:leave', onLeave);
        window.removeEventListener('aurora:app', onApp);
        document.removeEventListener('play', onPlay, true);
    });

    return { forget };
}
