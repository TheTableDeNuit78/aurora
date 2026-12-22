import { Injectable, computed, inject, untracked } from '@angular/core';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { StreamProbeService } from '@iptvnator/services';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { AccountFullCheckService } from './account-full/account-full-check.service';
import {
    askAgainOncePlaceFreed,
    injectLivePlaceWait,
    type RefusalAccount,
} from './live-stream-layout/live-channel-refusal';
import { XtreamMutedTitlesService } from './xtream-muted-titles';

/** The account a film or an episode plays from (the store's playlist). */
export interface FailedTitleAccount extends RefusalAccount {
    readonly referrer?: string;
    readonly origin?: string;
}

/** What a page's playback is about, read on its `contentInfo`. */
export interface FailedTitleTarget {
    readonly kind: 'vod' | 'series';
    readonly playlistId: string;
    /** A film's own id; a series' own id for its episodes, as its card. */
    readonly titleId: number;
    readonly streamUrl: string;
}

/**
 * The film, or the series of the episode, a playback plays on the account
 * shown — null for a channel, a copy from another account (multi-source:
 * its list is that account's), or a playback that names none.
 */
export function failedTitleTarget(
    playback: ResolvedPortalPlayback | null | undefined,
    shownPlaylistId: string | undefined
): FailedTitleTarget | null {
    const info = playback?.contentInfo;
    if (
        !playback ||
        playback.isLive ||
        !info ||
        !playback.streamUrl ||
        !shownPlaylistId ||
        info.playlistId !== shownPlaylistId
    )
        return null;
    const episode = info.contentType === 'episode';
    const titleId = episode ? info.seriesXtreamId : info.contentXtreamId;
    if (
        typeof titleId !== 'number' ||
        !Number.isSafeInteger(titleId) ||
        titleId <= 0
    )
        return null;
    return {
        kind: episode ? 'series' : 'vod',
        playlistId: info.playlistId,
        titleId,
        streamUrl: playback.streamUrl,
    };
}

/**
 * C425 B (Hugo, 9 Dec 2026 at 02:10: « tu mas dis brothers pour une case ,
 * j'ai pris 2 screens le film ne marche pas »; 02:30: « quand je clique
 * dessus et erreur a cause du fournisseur mettre un triangle »): a film or
 * an episode that failed before its first picture is asked again at once —
 * a dead one answers « 200 » without a byte even on a full account (Brothers
 * and Le Message, measured on 9 Dec 2026 at 02:15) — and, when that ask says
 * nothing (a 407, no answer), once more when a place is free (as Direct's
 * stopped channel, `askAgainOncePlaceFreed`): two asks at most. A 407 never
 * marks it (no ⚠ for an account somebody holds). Root-provided: the wait
 * outlives the page, so the ⚠ still comes after « Retour ».
 *
 * 3R-DELAI-INJOIGNABLE-11S-F4 (the 4th window, 10 Dec 2026): the hold
 * « Compte plein » keeps 10 s after this title's start goes first — it
 * protects no place once the player failed, and the ask waited for it.
 */
@Injectable({ providedIn: 'root' })
export class XtreamFailedTitleCheck {
    private readonly muted = inject(XtreamMutedTitlesService);
    private readonly probes = inject(StreamProbeService);
    private readonly accountFull = inject(AccountFullCheckService);
    private readonly placeFreed = injectLivePlaceWait();
    /** The addresses asked about right now: a second failure waits. */
    private readonly asking = new Set<string>();

    afterFailure(
        target: FailedTitleTarget,
        account: FailedTitleAccount
    ): Promise<boolean | null> {
        const url = target.streamUrl;
        this.accountFull.startFailed(target.playlistId, url);
        // C510 B: on the phone too, its PC asking for it.
        if (!this.probes.onDemandAvailable || this.asking.has(url))
            return Promise.resolve(null);
        this.asking.add(url);
        const ask = () =>
            this.muted.probeTitle(
                target.kind,
                target.playlistId,
                target.titleId,
                url,
                {
                    userAgent: account.userAgent,
                    referer: account.referrer,
                    origin: account.origin,
                },
                { fresh: true, onDemand: true }
            );
        return askAgainOncePlaceFreed(
            ask,
            () => true,
            () => this.placeFreed(account, url)
        ).finally(() => this.asking.delete(url));
    }
}

/**
 * A film's or a series' page: its playback failed (`failed`), its frames
 * came (`playing`: a muted title answers again and leaves the list), and
 * whether the provider sends nothing for it (`providerSilent`, the player's
 * message). A failure after frames of the same playback is the network's or
 * the engine's, never the provider's silence: nothing is asked. Frames came
 * once the time moved between two reports of the same playback — a first
 * report is only where it starts (the resume point's seek reports one
 * without a frame).
 */
export function injectTitleFailureCheck(
    playback: () => ResolvedPortalPlayback | null | undefined
) {
    const store = inject(XtreamStore);
    const muted = inject(XtreamMutedTitlesService);
    const check = inject(XtreamFailedTitleCheck);
    const target = computed(() =>
        failedTitleTarget(playback(), store.currentPlaylist()?.id)
    );
    let played: ResolvedPortalPlayback | null | undefined = null;
    let started: {
        readonly playback: ResolvedPortalPlayback | null | undefined;
        readonly at: number;
    } | null = null;
    return {
        providerSilent: computed(() => {
            const shown = target();
            return !!shown && muted.isMuted(shown.kind, shown.titleId);
        }),
        failed(): void {
            const shown = untracked(target);
            const account = untracked(store.currentPlaylist);
            if (!shown || !account || played === untracked(playback)) return;
            void check.afterFailure(shown, account);
        },
        playing(time: { readonly currentTime: number }): void {
            const shown = untracked(target);
            if (!shown) return;
            const now = untracked(playback);
            if (played === now) return;
            const first = started;
            if (!first || first.playback !== now) {
                started = { playback: now, at: time.currentTime };
                return;
            }
            if (time.currentTime === first.at) return;
            played = now;
            if (muted.isMuted(shown.kind, shown.titleId))
                muted.recordVerdict(
                    shown.kind,
                    shown.playlistId,
                    shown.titleId,
                    false
                );
        },
    };
}
