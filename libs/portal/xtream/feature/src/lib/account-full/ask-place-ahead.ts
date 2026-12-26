import {
    DestroyRef,
    effect,
    ElementRef,
    inject,
    type Injector,
    type Signal,
    untracked,
} from '@angular/core';
import { PHONE_CALM } from '@iptvnator/services';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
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
    page.addEventListener('pointerover', reached, { passive: true });
    page.addEventListener('focusin', reached);
    inject(DestroyRef).onDestroy(() => {
        page.removeEventListener('pointerover', reached);
        page.removeEventListener('focusin', reached);
    });
}

/**
 * 5-VITRINE-PLACE-DEMANDEE-AVANT-LE-CLIC-F5: the same for a button that starts
 * a title from outside its fiche (`PORTAL_PLACE_AHEAD`). As for the fiche it
 * prepares, a phone hot or short of battery asks nothing before the click.
 */
export function askPlaceAheadOf(
    injector: Injector,
    playlist: PlaylistMeta | undefined
): void {
    if ((globalThis as { __f5p?: number }).__f5p === 0) return;
    if (injector.get(PHONE_CALM)()) return;
    injector
        .get(AccountFullCheckService)
        .askAhead(toXtreamPlaylistData(playlist ?? null));
}
