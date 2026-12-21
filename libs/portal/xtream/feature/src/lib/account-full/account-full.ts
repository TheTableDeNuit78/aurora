import {
    NOTHING_HELD,
    xtreamConnectionState,
    type XtreamAccountInfo,
} from '@iptvnator/portal/xtream/data-access';
import type { DownloadItem } from '@iptvnator/services';

/**
 * What the « Compte plein » sheet says — the mock-up Hugo validated on
 * 17 Nov 2026 at 13:22 (`notes/maquettes-validees/compte-plein.html`):
 * « cet ecran la dit il regarde quoi si possible puis rien d'autre ». When this
 * app holds one of the account's places (a download), the sheet names it, with
 * its small image; otherwise it only says another device uses the account —
 * the provider never says what someone else watches.
 *
 * 4-IDEE-13-COMPTE-PLEIN-DIT-TON-TELEPHONE-F1 (C560 point 1 B, Hugo, 16 Dec
 * 2026 at 16:38: « 5 oui »): on the PC, when the places someone else holds
 * are those Hugo's phone says it reads (Aurora, served by this PC: T3), the
 * sheet says « ton téléphone » rather than « un autre appareil »; a stranger
 * on the account keeps « un autre appareil ». And the other way (2/2): on
 * the phone, when they are those its PC says it reads, « ton PC ».
 */
export type AccountFullSheet =
    | {
          readonly kind: 'download';
          readonly title: string;
          readonly image: string | null;
      }
    | { readonly kind: 'phone' }
    | { readonly kind: 'pc' }
    | { readonly kind: 'other-device' };

/** The downloads this app is pulling from one account now. */
export function downloadsPulling(
    downloads: readonly DownloadItem[],
    playlistId: string
): DownloadItem[] {
    return downloads.filter(
        (item) =>
            item.playlistId === playlistId && item.status === 'downloading'
    );
}

/**
 * Before a start: the sheet to show, or `null` to start at once. `full` comes
 * from `xtreamConnectionState`: someone else holds a place, and the new title
 * would go over the plan. No account info (an error, an old panel): `null` — a
 * start is never held back on a doubt. `held.phone`: the streams of this
 * account Hugo's phone says it reads now (none on the phone itself) — the
 * provider counts them among the others; when they are all the others, the
 * sheet says his phone. `held.pc`, on the phone: those its PC says it reads
 * now (none on the PC) — the same, « ton PC ». Both at once, or a stranger
 * too: « un autre appareil », never one of his devices for the other.
 */
export function accountFullSheet(
    userInfo:
        | Pick<
              XtreamAccountInfo['user_info'],
              'active_cons' | 'max_connections'
          >
        | null
        | undefined,
    held: {
        readonly player: boolean;
        readonly pulling: readonly DownloadItem[];
        readonly recentlyReleased: number;
        readonly phone?: number;
        readonly pc?: number;
    }
): AccountFullSheet | null {
    const state = xtreamConnectionState(userInfo, {
        ...NOTHING_HELD,
        player: held.player,
        downloads: held.pulling.length,
        recentlyReleased: held.recentlyReleased,
    });
    if (!state?.full) return null;
    const download = held.pulling[0];
    if (download)
        return {
            kind: 'download',
            title: download.title,
            image: download.posterUrl?.trim() || null,
        };
    const phone = held.phone ?? 0;
    const pc = held.pc ?? 0;
    if (phone > 0 && pc === 0 && phone >= state.others)
        return { kind: 'phone' };
    if (pc > 0 && phone === 0 && pc >= state.others) return { kind: 'pc' };
    return { kind: 'other-device' };
}
