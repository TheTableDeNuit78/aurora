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
    xtreamReplayStart,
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

/** A mouse that stays this long on a channel does not only pass over it. */
export const LIST_REST_MS = 100;

/** And this near: a hand that trembles is at rest, one that crosses is not. */
const LIST_REST_PX = 10;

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
 * one place, were never measured. The one its player took by itself, its list
 * refused, is known there alone.
 *
 * 5-CHAINE-LISTE-DES-LE-SURVOL-F5 (C713 A): the list alone is asked sooner
 * still, once the mouse has rested on a channel ({@link LIST_REST_MS}), one at
 * a time, never as it passes. Hugo's provider took 19 in a row while a channel
 * played by its list, and cut nothing (28 Dec 2026): only then.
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
    /** The channel a click there starts; 0 for none. */
    const channelAt = ({ target }: PointerEvent): number => {
        if (!(target instanceof Element)) return 0;
        // The row's star, its version and its programme are buttons too; the
        // player's « previous channel » names its own.
        const button = target.closest('button');
        if (button?.matches('[data-return-to-live]'))
            return untracked(direct.channel) ?? 0;
        if (button && !button.matches('.channel-content, [data-live-channel]'))
            return 0;
        const channel = target.closest('[data-live-channel]');
        return Number(channel?.getAttribute('data-live-channel') ?? 0);
    };
    /** Under the mouse, where, and the wait until it has rested there. */
    let under = 0;
    let x = 0;
    let y = 0;
    let rest: ReturnType<typeof setTimeout> | undefined;
    const pressed = (event: PointerEvent): void => {
        if (!isMousePress(event)) return;
        clearTimeout(rest);
        const id = channelAt(event);
        const url = id ? untracked(() => urlOf(id)) : null;
        if (url) lists.ask(url);
    };
    /** A channel plays by its list: the only one tried with the mouse alone. */
    const playsByItsList = (): boolean => {
        const playback = direct.playback();
        return (
            !!playback?.isLive &&
            !streams.plays &&
            isKind(playback.streamUrl, PlaybackSourceKind.Hls)
        );
    };
    const rested = (event: PointerEvent): void => {
        // Scrolled, its row may show another channel by now: that one.
        const id = channelAt(event);
        const url = id && playsByItsList() ? urlOf(id) : null;
        if (url) lists.askAtRest(url);
    };
    const moved = (event: PointerEvent): void => {
        const isNear =
            Math.hypot(event.clientX - x, event.clientY - y) <= LIST_REST_PX;
        if (isNear && event.type === 'pointermove') return;
        // Held down, it drags.
        const isFree = event.pointerType === 'mouse' && event.buttons === 0;
        const id = isFree ? channelAt(event) : 0;
        // From a channel's logo to its name.
        if (isNear && id === under) return;
        under = id;
        x = event.clientX;
        y = event.clientY;
        clearTimeout(rest);
        if (id)
            rest = setTimeout(
                () => untracked(() => rested(event)),
                LIST_REST_MS
            );
    };
    const left = (event: PointerEvent): void => {
        // Out of the window, not on to something else in it.
        if (event.relatedTarget) return;
        under = 0;
        clearTimeout(rest);
    };
    zone.runOutsideAngular(() => {
        page.addEventListener('pointerdown', pressed, { passive: true });
        page.addEventListener('pointerover', moved, { passive: true });
        page.addEventListener('pointermove', moved, { passive: true });
        page.addEventListener('pointerout', left, { passive: true });
    });
    inject(DestroyRef).onDestroy(() => {
        clearTimeout(rest);
        page.removeEventListener('pointerdown', pressed);
        page.removeEventListener('pointerover', moved);
        page.removeEventListener('pointermove', moved);
        page.removeEventListener('pointerout', left);
    });

    return (event, program, item) => {
        const now = isMousePress(event) ? untracked(playing) : null;
        if (
            !now?.playback.isLive ||
            !isKind(now.playback.streamUrl, PlaybackSourceKind.Hls)
        )
            return;
        // The form its provider answers to is read on this PC: something else
        // may play by then.
        zone.runOutsideAngular(() =>
            xtreamReplayStart(urls, now.playlist, program, item)?.then(
                ({ url }) => {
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
