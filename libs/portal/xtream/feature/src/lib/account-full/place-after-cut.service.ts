import { inject, Injectable } from '@angular/core';
import {
    isXtreamAccountStreamUrl,
    NOTHING_HELD,
    RELEASED_STREAM_GRACE_MS,
    xtreamConnectionState,
    XtreamApiService,
} from '@iptvnator/portal/xtream/data-access';
import {
    DownloadsService,
    type CutStream,
    type PlaceAfterCut,
} from '@iptvnator/services';
import {
    xtreamAccountOfStream,
    type StreamAccount,
} from '@iptvnator/shared/interfaces';
import {
    PlayingAnywhereService,
    PlayingStreamsService,
} from '@iptvnator/ui/playback';
import { readAccountUserInfo } from './account-user-info';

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
 *
 * A channel the phone app closed itself (`letGo`, APK-MOBILE.md 3.19) is
 * weighed as a start of his is (`AccountFullCheckService`): this app's stops
 * of the last minutes are taken out, those of his PC too before « full » is
 * said — else each look at a phone put down would read « Compte plein ».
 */
@Injectable({ providedIn: 'root' })
export class PlaceAfterCutService {
    private readonly api = inject(XtreamApiService);
    private readonly downloads = inject(DownloadsService);
    private readonly streams = inject(PlayingStreamsService);
    private readonly anywhere = inject(PlayingAnywhereService);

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
        const weigh = () =>
            xtreamConnectionState(userInfo, {
                ...NOTHING_HELD,
                downloads: pulling,
                recentlyReleased: stream.letGo ? this.ownStops(account) : 0,
            });
        let state = weigh();
        if (stream.letGo && state?.full) {
            await this.anywhere.refreshElsewhereStops();
            state = weigh();
        }
        // A plan that does not say its places, or how many are taken.
        if (!state?.max || userInfo.active_cons === undefined) return 'unknown';
        return state.full ? 'full' : 'free';
    }

    /** What this app, and his others, stopped there a moment ago. */
    private ownStops(account: StreamAccount): number {
        const nowMs = Date.now();
        return [
            ...this.streams.stoppedWithin(RELEASED_STREAM_GRACE_MS, nowMs),
            ...this.anywhere.elsewhereStoppedWithin(
                RELEASED_STREAM_GRACE_MS,
                nowMs
            ),
        ].filter((url) => isXtreamAccountStreamUrl(url, account)).length;
    }
}
