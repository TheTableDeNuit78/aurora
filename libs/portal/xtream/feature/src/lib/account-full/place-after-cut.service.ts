import { inject, Injectable } from '@angular/core';
import {
    isXtreamAccountStreamUrl,
    NOTHING_HELD,
    xtreamConnectionState,
    XtreamApiService,
} from '@iptvnator/portal/xtream/data-access';
import {
    DownloadsService,
    type CutStream,
    type PlaceAfterCut,
} from '@iptvnator/services';
import {
    readAccountUserInfo,
    type AccountPlanTarget,
} from './account-user-info';

/** What comes before the user name and the password in an Xtream address. */
const STREAM_KINDS = new Set(['movie', 'series', 'timeshift', 'live']);

/**
 * The account a film's, an episode's or a replay's address plays on:
 * `<server>/movie/<user>/<password>/<stream>`, a server under a path
 * included. Read from the address rather than from the page, so that a copy
 * from another account, a replay of Direct and an M3U film of an Xtream
 * server are asked about too. `null`: another kind of address.
 */
export function xtreamAccountOfStream(
    stream: CutStream
): AccountPlanTarget | null {
    try {
        const { protocol, origin, pathname } = new URL(stream.streamUrl);
        if (!/^https?:$/.test(protocol)) return null;
        const segments = pathname.split('/').filter(Boolean);
        const kind = segments.findIndex((part) => STREAM_KINDS.has(part));
        if (kind < 0 || segments.length < kind + 4) return null;
        return {
            serverUrl: [origin, ...segments.slice(0, kind)].join('/'),
            username: decodeURIComponent(segments[kind + 1]),
            password: decodeURIComponent(segments[kind + 2]),
            userAgent: stream.userAgent,
        };
    } catch {
        return null;
    }
}

/**
 * 3R-FILM-COUPE-REPART-SEUL-F1 (C647 B, Hugo, 22 Dec 2026 at 21:35): whether
 * a film the provider just cut may start again, asked of its account — one
 * `player_api` read, 2 s at most, no place taken.
 *
 * Nothing of ours is taken out of what the provider counts, except the
 * downloads running: neither the film just cut — its place went to whoever
 * cut it (measured on 22 Dec 2026 at 21:52: one place counted before, during
 * and after) — nor a stream stopped a moment ago. On a doubt the answer is
 * `full`: at worst he presses « Réessayer »; the other way would cut his
 * parents.
 */
@Injectable({ providedIn: 'root' })
export class PlaceAfterCutService {
    private readonly api = inject(XtreamApiService);
    private readonly downloads = inject(DownloadsService);

    async ask(stream: CutStream): Promise<PlaceAfterCut> {
        const account = xtreamAccountOfStream(stream);
        if (!account) return 'unknown';
        const userInfo = await readAccountUserInfo(this.api, account);
        if (!userInfo) return 'unreachable';
        const pulling = this.downloads
            .downloads()
            .filter(
                (item) =>
                    item.status === 'downloading' &&
                    isXtreamAccountStreamUrl(item.url, account)
            ).length;
        const state = xtreamConnectionState(userInfo, {
            ...NOTHING_HELD,
            downloads: pulling,
        });
        // A plan that does not say its places, or how many are taken.
        if (!state?.max || userInfo.active_cons === undefined) return 'unknown';
        return state.full ? 'full' : 'free';
    }
}
