import {
    EnvironmentProviders,
    inject,
    provideAppInitializer,
} from '@angular/core';
import { NavigationEnd, NavigationStart, Router } from '@angular/router';
import {
    filmSheetState,
    keepFilmSecond,
    PORTAL_PLAYBACK_POSITIONS,
    withPlayOnArrival,
} from '@iptvnator/portal/shared/util';
import {
    forgetUnplayedPhoneAppFilm,
    PhoneAppFilm,
} from '@iptvnator/shared/interfaces';

/** How far a player may start from the film's second and still be there. */
const NEAR_SECONDS = 5;

/**
 * APK-MOBILE.md, 3.14: Android closed the phone app while a film played, and
 * the app hands it over (`Reopen.java`, `window.AuroraReopenFilm`). Its sheet
 * plays it again by its own « Lire », at the second the app was told last
 * (`phone-app-film.ts`), and leaves it there: paused, with no sound at all.
 *
 * Called before Angular starts, since the router reads the entry then; what
 * comes back goes with the app's providers.
 */
export function reopenPhoneFilm(page: Window): EnvironmentProviders[] {
    const film = filmIn(page);
    if (!film) return [];
    showItsSheet(page, film);
    const hold = holdAtItsSecond(page.document, film);
    return [
        provideAppInitializer(() => {
            forgetOnceLeft(inject(Router), hold);
            return keepFilmSecond(inject(PORTAL_PLAYBACK_POSITIONS), film);
        }),
    ];
}

/** The string is this page's own, from before; an older version may have written it. */
function filmIn(page: Window): PhoneAppFilm | null {
    try {
        const film = JSON.parse(
            (page as { AuroraReopenFilm?: string }).AuroraReopenFilm ?? 'null'
        ) as Partial<PhoneAppFilm> | null;
        return film?.playlistId &&
            film.position?.contentXtreamId &&
            film.position.positionSeconds >= 0 &&
            film.url?.startsWith('/')
            ? (film as PhoneAppFilm)
            : null;
    } catch {
        return null;
    }
}

/**
 * The page the app comes back on is most often the film's own. Left playing in
 * the small player, it is another one: the sheet goes over it, one Back away.
 */
function showItsSheet({ history, location }: Window, film: PhoneAppFilm): void {
    const here = location.pathname + location.search + location.hash;
    if (
        here === film.url &&
        JSON.stringify(filmSheetState(history.state)) ===
            JSON.stringify(filmSheetState(film.state))
    ) {
        history.replaceState(withPlayOnArrival(history.state), '');
    } else {
        history.pushState(
            withPlayOnArrival(filmSheetState(film.state)),
            '',
            film.url
        );
    }
}

interface Hold {
    readonly over: () => boolean;
    readonly end: () => void;
}

/**
 * The film starts to show its picture, unheard, then stops on it. Over at the
 * first finger on the page (another episode, « Réessayer ») and at a failure:
 * what plays from then on was asked for.
 */
function holdAtItsSecond(page: Document, { position }: PhoneAppFilm): Hold {
    let over = false;
    let video: HTMLVideoElement | null = null;
    let wasMuted = false;
    // Past its last tenth a film starts over; the next episode follows by itself.
    let mayJump = position.contentType === 'vod';

    const end = () => {
        if (over) return;
        over = true;
        for (const [type, listener] of Object.entries(listeners)) {
            page.removeEventListener(type, listener, true);
        }
        if (video) video.muted = wasMuted;
    };
    const listeners: Record<string, (event: Event) => void> = {
        loadedmetadata: ({ target }) => {
            if (!(target instanceof HTMLVideoElement)) return;
            if (target !== video) wasMuted = target.muted;
            video = target;
            video.muted = true;
        },
        // The controls must not take this for the user's own mute.
        volumechange: (event) => {
            if (event.target === video) event.stopImmediatePropagation();
        },
        timeupdate: ({ target }) => {
            if (!video || target !== video || video.seeking) return;
            const { positionSeconds, durationSeconds = 0 } = position;
            const itsLength =
                Math.abs(video.duration - durationSeconds) <= NEAR_SECONDS;
            if (
                mayJump &&
                itsLength &&
                Math.abs(video.currentTime - positionSeconds) > NEAR_SECONDS
            ) {
                mayJump = false;
                video.currentTime = positionSeconds;
                return;
            }
            video.pause();
            end();
        },
        // An impatient one, on the splash, asks for nothing.
        pointerdown: () => {
            if (!page.getElementById('initial-splash')) end();
        },
        'iptvnator:playback-issue': end,
    };
    for (const [type, listener] of Object.entries(listeners)) {
        page.addEventListener(type, listener, true);
    }
    return { over: () => over, end };
}

/**
 * Its sheet left before it played: the app must not open it again. The page
 * may still move by itself as it opens: only a Back, or a page asked for by a
 * finger, leaves it.
 */
function forgetOnceLeft(router: Router, hold: Hold): void {
    let shown = false;
    const moves = router.events.subscribe((event) => {
        if (event instanceof NavigationEnd) shown = true;
        if (
            shown &&
            event instanceof NavigationStart &&
            (hold.over() || event.navigationTrigger === 'popstate')
        ) {
            moves.unsubscribe();
            hold.end();
            forgetUnplayedPhoneAppFilm();
        }
    });
}
