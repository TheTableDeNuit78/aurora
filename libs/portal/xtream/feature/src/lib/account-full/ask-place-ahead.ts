import {
    DestroyRef,
    effect,
    ElementRef,
    inject,
    type Injector,
    type Signal,
    untracked,
} from '@angular/core';
import type { FilmOfButton } from '@iptvnator/portal/shared/util/tokens';
import { PHONE_CALM } from '@iptvnator/services';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { FilmAtPressService } from '../vod-details/film-at-press.service';
import { toXtreamPlaylistData } from '../xtream-route-playlist';
import {
    AccountFullCheckService,
    type AccountFullPlaylist,
} from './account-full-check.service';

/** What a click on the page would start, and on which account. */
export interface PagePlace {
    readonly playlist: () => AccountFullPlaylist | null | undefined;
    /** The page can start something from the provider (never a file on this PC). */
    readonly startable: Signal<boolean>;
    /** Direct: its channels start, where a fiche has its buttons. */
    readonly channels?: boolean;
}

/**
 * The mobile app, 4.77: a finger also reaches what it only scrolls from. It
 * asks once it stayed this long, or lifts before: a scroll takes it away from
 * the page first (pointercancel), and asks the provider nothing.
 */
const FINGER_STAYS_MS = 50;

/**
 * 5-LECTEUR-F5: a fiche asks how many places its account uses before the
 * click (`AccountFullCheckService.askAhead`) — once when what it can start is
 * there, then again, when that answer is too old, as the pointer or the
 * keyboard reaches one of its buttons. Never on a timer: a fiche left open
 * asks its provider nothing. Call it in the page component's constructor.
 *
 * Direct does the same with its tiles, and with its column's rows once the
 * provider cut the channel (5-DIRECT-1RE-CHAINE-PLACE-AVANT-F4): its first
 * channel waited for that answer after the click, 2 s at most.
 */
export function askPlaceAhead(place: PagePlace): void {
    const check = inject(AccountFullCheckService);
    const page = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const starts = place.channels
        ? '[data-catalog-focus-key], app-channel-list-item'
        : 'button';
    const ask = (playlist: ReturnType<PagePlace['playlist']>) => {
        if (place.channels) check.askChannelAhead(playlist);
        else check.askAhead(playlist);
    };

    effect(() => {
        const playlist = place.playlist();
        if (playlist && place.startable()) {
            untracked(() => ask(playlist));
        }
    });

    const reached = (event: Event) => {
        if (
            event.target instanceof Element &&
            event.target.closest(starts) &&
            untracked(place.startable)
        ) {
            ask(untracked(place.playlist));
        }
    };
    let finger: ReturnType<typeof setTimeout> | undefined;
    const fingerGone = () => {
        clearTimeout(finger);
        finger = undefined;
    };
    const over = (event: Event) => {
        fingerGone();
        if ((event as PointerEvent).pointerType !== 'touch') {
            reached(event);
            return;
        }
        finger = setTimeout(() => {
            finger = undefined;
            reached(event);
        }, FINGER_STAYS_MS);
    };
    const lifted = (event: Event) => {
        if (finger === undefined) return;
        fingerGone();
        reached(event);
    };
    page.addEventListener('pointerover', over, { passive: true });
    page.addEventListener('pointerup', lifted, { passive: true });
    page.addEventListener('pointercancel', fingerGone, { passive: true });
    page.addEventListener('focusin', reached);
    inject(DestroyRef).onDestroy(() => {
        fingerGone();
        page.removeEventListener('pointerover', over);
        page.removeEventListener('pointerup', lifted);
        page.removeEventListener('pointercancel', fingerGone);
        page.removeEventListener('focusin', reached);
    });
}

/**
 * 5-VITRINE-PLACE-DEMANDEE-AVANT-LE-CLIC-F5: the same for a button that starts
 * a title from outside its fiche (`PORTAL_PLACE_AHEAD`). As for the fiche it
 * prepares, a phone hot or short of battery asks nothing before the click.
 *
 * `film`: the one it starts, asked as the button goes down, on the PC
 * (5-ACCUEIL-LIRE-UN-FILM-DE-LA-VITRINE-129MS-F4) — before the question on
 * its account, which would count that very film for somebody else's.
 */
export function askPlaceAheadOf(
    injector: Injector,
    playlist: PlaylistMeta | undefined,
    film?: FilmOfButton
): void {
    if (injector.get(PHONE_CALM)()) return;
    const account = toXtreamPlaylistData(playlist ?? null);
    const asks = film && account && window.electron;
    if (asks && film.pressed)
        injector.get(FilmAtPressService).press(account, film.id);
    injector.get(AccountFullCheckService).askAhead(account);
    if (asks && !film.pressed)
        void injector.get(FilmAtPressService).look(account, film.id);
}
