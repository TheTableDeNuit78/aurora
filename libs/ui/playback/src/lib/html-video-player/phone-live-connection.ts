import { DestroyRef, inject } from '@angular/core';
import { phoneApp } from '@iptvnator/shared/interfaces';

export interface PhoneLiveDeps {
    /** The element, read when something happens (a static view child). */
    readonly video: () => HTMLVideoElement;
    readonly isLive: () => boolean;
    /** Takes the engine and its source away; the controls stay usable. */
    readonly cut: () => void;
    /** Starts the same channel again, at its present. */
    readonly tune: () => void;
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
 * An injection context; nothing in a browser.
 */
export function followPhoneLive(deps: PhoneLiveDeps): PhoneLive {
    if (!phoneApp()) {
        return { forget: () => undefined };
    }
    let hidden = false;
    let cut = false;
    let playedOn = false;

    const letGo = (playing: boolean) => {
        playedOn = playing;
        deps.cut();
        // Without a source, this closes what the element itself held open.
        deps.video().load();
        cut = true;
    };
    const comeBack = () => {
        cut = false;
        deps.tune();
    };
    const onLeave = (event: Event) => {
        hidden = true;
        // Said again to a page that was still opening: cut once.
        if (deps.isLive() && !cut) {
            const { playing } = (event as CustomEvent<{ playing: Element[] }>)
                .detail;
            letGo(playing.includes(deps.video()));
        }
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
        window.removeEventListener('aurora:leave', onLeave);
        window.removeEventListener('aurora:app', onApp);
        document.removeEventListener('play', onPlay, true);
    });

    return { forget: () => void (cut = false) };
}
