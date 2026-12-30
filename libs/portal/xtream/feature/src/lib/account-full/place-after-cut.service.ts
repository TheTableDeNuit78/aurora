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
import { AccountOthersService } from './account-others.service';
import { readAccountUserInfo } from './account-user-info';
import { OthersSeenService } from './others-seen.service';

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
 *
 * Told « Compte plein », he is asked before his next starts too (C655 = 3): on
 * a doubt, nobody is cut. Not when his own phone or PC cut the film
 * ({@link noteWho}).
 */
@Injectable({ providedIn: 'root' })
export class PlaceAfterCutService {
    private readonly api = inject(XtreamApiService);
    private readonly downloads = inject(DownloadsService);
    private readonly streams = inject(PlayingStreamsService);
    private readonly anywhere = inject(PlayingAnywhereService);
    private readonly others = inject(AccountOthersService);
    private readonly othersSeen = inject(OthersSeenService);

    async ask(stream: CutStream): Promise<PlaceAfterCut> {
        const account = xtreamAccountOfStream(stream);
        if (!account) return 'unknown';
        const userInfo = await readAccountUserInfo(this.api, account);
        if (!userInfo) return 'unreachable';
        this.others.read(account, userInfo);
        const pulling = this.downloads
            .downloads()
            .filter(
                (item) =>
                    item.status === 'downloading' &&
                    isXtreamAccountStreamUrl(item.url, account)
            ).length;
        const weigh = (elsewhere = 0) =>
            xtreamConnectionState(userInfo, {
                ...NOTHING_HELD,
                downloads: pulling,
                recentlyReleased:
                    elsewhere + (stream.letGo ? this.ownStops(account) : 0),
            });
        let state = weigh();
        if (stream.letGo && state?.full) {
            await this.anywhere.refreshElsewhereStops();
            state = weigh();
        }
        // A plan that does not say its places, or how many are taken.
        if (!state?.max || userInfo.active_cons === undefined) return 'unknown';
        if (!state.full) return 'free';
        // Not waited for: « Compte plein » shows as fast as before.
        const cut = !stream.letGo;
        void this.noteWho(
            account,
            cut,
            () => !!weigh(this.elsewhere(account, cut))?.others
        );
        return 'full';
    }

    /**
     * Somebody else has the place, unless his phone or his PC explains it. On
     * the phone, a film cut has not asked its PC yet: what was noted meanwhile
     * is taken back.
     */
    private async noteWho(
        account: StreamAccount,
        cut: boolean,
        somebody: () => boolean
    ): Promise<void> {
        if (somebody()) this.others.note(account, cut);
        if (cut) await this.anywhere.refreshElsewhereStops();
        if (!somebody()) this.othersSeen.nobody(account);
    }

    /**
     * What his phone and his PC read there now, and with `stops` what they
     * stopped a moment ago ({@link ownStops} has it for a channel let go).
     */
    private elsewhere(account: StreamAccount, stops: boolean): number {
        return [
            ...this.anywhere.elsewhereHeldNow(),
            ...this.anywhere.pcReadingNow(),
            ...(stops
                ? this.anywhere.elsewhereStoppedWithin(
                      RELEASED_STREAM_GRACE_MS,
                      Date.now()
                  )
                : []),
        ].filter((url) => isXtreamAccountStreamUrl(url, account)).length;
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
