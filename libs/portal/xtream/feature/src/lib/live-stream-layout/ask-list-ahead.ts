import { DestroyRef, DOCUMENT, inject, NgZone, untracked } from '@angular/core';
import {
    PlaybackSourceKind,
    resolvePlaybackUrlSourceKind,
} from '@iptvnator/playback/util';
import {
    XtreamStore,
    XtreamUrlService,
} from '@iptvnator/portal/xtream/data-access';
import { HlsListAhead } from '@iptvnator/ui/playback';
import { AccountFullCheckService } from '../account-full/account-full-check.service';

/** What Direct plays when the button goes down. */
export interface DirectNow {
    /** What its player plays, live or a past programme; `null` on nothing. */
    readonly playback: () => { readonly isLive?: boolean } | null;
    /** The channel of what plays. */
    readonly channel: () => number | null;
    /** A channel that just failed: another version may start in its place. */
    readonly failed: (id: number) => boolean;
}

/**
 * 5-CHAINE-LISTE-DES-L-APPUI-F5: another channel's list is asked as the
 * mouse's button goes down on it, in the column, over the picture, in the
 * guide or on the player's « previous channel »; the click, told once the
 * button is released, finds it on its way
 * ({@link HlsListAhead}). Only when that click starts it at once: something
 * plays, so its account is this app's and nothing is asked first (« Compte
 * plein », whose count this list would change); no header is set for it
 * before. A finger that lands may only be about to scroll. Call it in
 * Direct's constructor.
 *
 * 5-CHAINE-APRES-UNE-EMISSION-PASSEE-DES-L-APPUI-F5: a past programme is left
 * the same way, for its own channel too: a click on it is « back to live », as
 * are the ribbon's and the player's own buttons (`data-return-to-live`).
 *
 * 5-CHAINE-VERSIONS-DES-L-APPUI-F5: a channel's other versions too, under the
 * player, in its settings and in their menu, which opens outside the page: the
 * whole document is heard. And, in the guide, the programme on air.
 */
export function askListAhead(direct: DirectNow): void {
    const ahead = inject(HlsListAhead);
    const store = inject(XtreamStore);
    const urls = inject(XtreamUrlService);
    const accountFull = inject(AccountFullCheckService);
    const page = inject(DOCUMENT);

    const urlOf = (id: number): string | null => {
        const playlist = store.currentPlaylist();
        const playback = direct.playback();
        if (!playlist || !playback) return null;
        if (playback.isLive && direct.channel() === id) return null;
        if (playlist.userAgent || playlist.referrer || playlist.origin)
            return null;
        if (direct.failed(id)) return null;
        if (!accountFull.holds({ ...playlist, _id: playlist.id })) return null;
        const url = urls.constructLiveUrl(playlist, id);
        return resolvePlaybackUrlSourceKind(url) === PlaybackSourceKind.Hls
            ? url
            : null;
    };
    const pressed = (event: PointerEvent): void => {
        if (event.button !== 0 || event.pointerType !== 'mouse') return;
        if (!(event.target instanceof Element)) return;
        // The row's star, its version and its programme are buttons too; the
        // player's « previous channel » names its own.
        const button = event.target.closest('button');
        const back = button?.matches('[data-return-to-live]');
        if (
            button &&
            !back &&
            !button.matches('.channel-content, [data-live-channel]')
        )
            return;
        const id = back
            ? untracked(direct.channel)
            : event.target
                  .closest('[data-live-channel]')
                  ?.getAttribute('data-live-channel');
        const url = id ? untracked(() => urlOf(Number(id))) : null;
        if (url) ahead.ask(url);
    };
    inject(NgZone).runOutsideAngular(() =>
        page.addEventListener('pointerdown', pressed, { passive: true })
    );
    inject(DestroyRef).onDestroy(() =>
        page.removeEventListener('pointerdown', pressed)
    );
}
