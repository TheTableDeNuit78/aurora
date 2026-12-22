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
 */
export type AccountFullSheet =
    | {
          readonly kind: 'download';
          readonly title: string;
          readonly image: string | null;
      }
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
 * start is never held back on a doubt.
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
    return download
        ? {
              kind: 'download',
              title: download.title,
              image: download.posterUrl?.trim() || null,
          }
        : { kind: 'other-device' };
}
