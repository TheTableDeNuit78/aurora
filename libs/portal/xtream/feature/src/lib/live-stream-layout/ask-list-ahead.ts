import { DestroyRef, DOCUMENT, inject, NgZone, untracked } from '@angular/core';
import {
    PlaybackSourceKind,
    resolvePlaybackUrlSourceKind,
} from '@iptvnator/playback/util';
import {
    XtreamStore,
    XtreamUrlService,
} from '@iptvnator/portal/xtream/data-access';
import { HlsListAhead, TsAhead } from '@iptvnator/ui/playback';
import { AccountFullCheckService } from '../account-full/account-full-check.service';
import {
    type XtreamReplayAhead,
    xtreamReplayUrl,
} from './xtream-live-archive-actions';

/** What Direct plays when the button goes down. */
export interface DirectNow {
    /** What its player plays, live or a past programme; `null` on nothing. */
    readonly playback: () => {
        readonly isLive?: boolean;
        readonly streamUrl: string;
    } | null;
    /** The channel of what plays. */
    readonly channel: () => number | null;
    /** A channel that just failed: another version may start in its place. */
    readonly failed: (id: number) => boolean;
}

const isKind = (url: string, kind: PlaybackSourceKind): boolean =>
    resolvePlaybackUrlSourceKind(url) === kind;

/** A finger that lands may only be about to scroll. */
const isMousePress = (event: PointerEvent): boolean =>
    event.button === 0 && event.pointerType === 'mouse';

/**
 * 5-CHAINE-LISTE-DES-L-APPUI-F5: another channel's list is asked as the
 * mouse's button goes down on it, in the column, over the picture, in the
 * guide or on the player's « previous channel »; the click, told once the
 * button is released, finds it on its way
 * ({@link HlsListAhead}). Only when that click starts it at once: something
 * plays, so its account is this app's and nothing is asked first (« Compte
 * plein », whose count this list would change); no header is set for it
 * before. Call it in Direct's constructor.
 *
 * 5-CHAINE-APRES-UNE-EMISSION-PASSEE-DES-L-APPUI-F5: a past programme is left
 * the same way, for its own channel too: a click on it is « back to live », as
 * are the ribbon's and the player's own buttons (`data-return-to-live`).
 *
 * 5-CHAINE-VERSIONS-DES-L-APPUI-F5: a channel's other versions too, under the
 * player, in its settings and in their menu, which opens outside the page: the
 * whole document is heard. And, in the guide, the programme on air.
 *
 * 5-EMISSION-PASSEE-DEMARRE-F5: what it returns asks a past programme for its
 * own buttons, which know which one they replay ({@link TsAhead}). Only from a
 * channel that plays by its list: two `.ts` streams at once, on an account of
 * one place, were never measured.
 */
export function askListAhead(direct: DirectNow): XtreamReplayAhead {
    const lists = inject(HlsListAhead);
    const streams = inject(TsAhead);
    const store = inject(XtreamStore);
    const urls = inject(XtreamUrlService);
    const accountFull = inject(AccountFullCheckService);
    const page = inject(DOCUMENT);
    const zone = inject(NgZone);

    /** What plays, and its account, when a click starts something at once. */
    const playing = () => {
        const playlist = store.currentPlaylist();
        const playback = direct.playback();
        if (!playlist || !playback) return null;
        if (playlist.userAgent || playlist.referrer || playlist.origin)
            return null;
        return accountFull.holds({ ...playlist, _id: playlist.id })
            ? { playlist, playback }
            : null;
    };
    const urlOf = (id: number): string | null => {
        const now = playing();
        if (!now || direct.failed(id)) return null;
        if (now.playback.isLive && direct.channel() === id) return null;
        const url = urls.constructLiveUrl(now.playlist, id);
        return isKind(url, PlaybackSourceKind.Hls) ? url : null;
    };
    const pressed = (event: PointerEvent): void => {
        if (!isMousePress(event) || !(event.target instanceof Element)) return;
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
        if (url) lists.ask(url);
    };
    zone.runOutsideAngular(() =>
        page.addEventListener('pointerdown', pressed, { passive: true })
    );
    inject(DestroyRef).onDestroy(() =>
        page.removeEventListener('pointerdown', pressed)
    );

    return (event, program, item) => {
        if (((globalThis as { __f5c?: number }).__f5c ?? 1) < 1) return;
        const now = isMousePress(event) ? untracked(playing) : null;
        if (
            !now?.playback.isLive ||
            !isKind(now.playback.streamUrl, PlaybackSourceKind.Hls)
        )
            return;
        // The account's first replay looks for the form its provider answers
        // to: the click joins that search, and something else may play by then.
        zone.runOutsideAngular(() =>
            xtreamReplayUrl(urls, now.playlist, program, item)?.then(
                (url) => {
                    if (
                        untracked(direct.playback) === now.playback &&
                        isKind(url, PlaybackSourceKind.MpegTs)
                    )
                        streams.ask(url);
                },
                () => undefined
            )
        );
    };
}
