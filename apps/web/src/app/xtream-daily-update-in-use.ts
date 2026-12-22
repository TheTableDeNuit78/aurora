import type { Injector } from '@angular/core';
import {
    NavigationCancel,
    NavigationEnd,
    NavigationError,
    NavigationStart,
    Router,
} from '@angular/router';

/*
 * 3R-NOUVEAUTES-1H-USAGE (C369 c; Hugo, 5 Dec 2026 at 19:51: « fait C »):
 * whether Hugo uses the app, for the new titles' update — every hour while
 * he does, every 6 h when it is left alone (`xtream-daily-update-runtime.ts`).
 * Reached only through the runtime's own chunk.
 */

/**
 * The screens whose opening is « using » the app for the new titles: the
 * dashboard, the films and the series lists (a category or all), the
 * « Nouveautés » page (3R-NOUVEAUTES-ECRAN) — never a film's or a series'
 * page, nor the player.
 */
export function isNewTitlesScreen(url: string): boolean {
    const path = url.split(/[?#]/)[0].replace(/\/+$/, '');
    return (
        path === '/workspace/dashboard' ||
        path === '/workspace/new-titles' ||
        /^\/workspace\/xtreams\/[^/]+\/(vod|series)(\/[^/]+)?$/.test(path)
    );
}

/**
 * A click or a key on the screen shown opens it again at most this often: a
 * search typed there starts one pass a minute at most, not one per key.
 */
const REOPEN_MS = 60_000;

/**
 * How long a click or a key waits before it opens the screen again: a click
 * on a poster, « Reprendre » or a channel goes before its navigation and its
 * film; in this time the film's page has started (and the click opens
 * nothing), or its player has said it plays (PlayingStreamsService) and
 * the pass waits for it to end.
 */
const CLICK_SETTLE_MS = 3_000;

/** When Hugo last used the app, and the screens he opens or uses. */
export interface UseFollower {
    last(): number;
    onScreen(opened: () => void): void;
    stop(): void;
}

/**
 * A click, a key or one of the new titles' screens
 * ({@link isNewTitlesScreen}) is using the app; `since`, the launch, counts
 * as well. A click or a key on one of these screens opens it again 3 s
 * later, if no navigation was under way or started meanwhile and nothing
 * opened it since, once a minute at most. Read only: nothing is ever
 * stopped or changed; `stop` lets all of it go.
 */
export function followUse(injector: Injector, since: number): UseFollower {
    let last = since;
    let opened: (() => void) | null = null;
    let lastOpened = Number.NEGATIVE_INFINITY;
    /** The click or key waiting {@link CLICK_SETTLE_MS}: only one. */
    let settling: ReturnType<typeof setTimeout> | undefined;
    /** A navigation started since that click or key, or under way at it. */
    let leaving = false;
    const router = injector.get(Router, null);
    // The screen shown: the app's at the start (some tests hand a router
    // without it), then each one opened.
    let screen = router?.url ?? '';
    /**
     * A navigation under way: started, not yet ended, cancelled or failed —
     * one already under way when this starts included (some tests hand a
     * router without `currentNavigation`: none).
     */
    let navigating = router?.currentNavigation?.() != null;
    const used = () => {
        last = Date.now();
    };
    // The minute counts from the click or key that opened it, not from its
    // opening 3 s later: a click a minute opens each one.
    const opening = (at = last) => {
        lastOpened = at;
        opened?.();
    };
    // 3R-NOUVEAUTES-NOTIF-PAS-VENUE (Hugo, 7 Dec 2026 at 02:59: « J'ai
    // toujours pas eu la notif »): back on the dashboard, the films or the
    // series left alone more than an hour, the page kept, his click or key
    // opens it again 3 s later — not the next 30 min pass, up to 30 min later.
    const usedHere = () => {
        used();
        if (settling !== undefined) return;
        if (!isNewTitlesScreen(screen) || last - lastOpened < REOPEN_MS) return;
        const armedAt = last;
        leaving = navigating;
        settling = setTimeout(() => {
            settling = undefined;
            if (!leaving && lastOpened < armedAt && isNewTitlesScreen(screen))
                opening(armedAt);
        }, CLICK_SETTLE_MS);
    };
    const kinds = ['pointerdown', 'keydown'] as const;
    for (const kind of kinds)
        document.addEventListener(kind, usedHere, {
            capture: true,
            passive: true,
        });
    // Some tests hand a router without its events: nothing to follow.
    const navigation = router?.events?.subscribe((event) => {
        if (event instanceof NavigationStart) {
            leaving = true;
            navigating = true;
        } else if (
            event instanceof NavigationEnd ||
            event instanceof NavigationCancel ||
            event instanceof NavigationError
        ) {
            navigating = false;
        }
        if (!(event instanceof NavigationEnd)) return;
        screen = event.urlAfterRedirects;
        if (!isNewTitlesScreen(screen)) return;
        used();
        opening();
    });
    return {
        last: () => last,
        onScreen: (callback) => {
            opened = callback;
        },
        stop: () => {
            clearTimeout(settling);
            settling = undefined;
            for (const kind of kinds)
                document.removeEventListener(kind, usedHere, {
                    capture: true,
                });
            navigation?.unsubscribe();
        },
    };
}
