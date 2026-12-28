import { computed, inject, signal, untracked } from '@angular/core';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { StreamProbeService } from '@iptvnator/services';
import type {
    ResolvedPortalPlayback,
    VodSourceProbeResult,
} from '@iptvnator/shared/interfaces';

/**
 * The address of the film or the episode a playback plays on the account
 * shown — null for a channel, a copy from another account (multi-source), or
 * a playback that names no title.
 */
export function failedTitleAddress(
    playback: ResolvedPortalPlayback | null | undefined,
    shownPlaylistId: string | undefined
): string | null {
    if (!playback || playback.isLive || !shownPlaylistId) return null;
    // Idea 130: a file on the disk says nothing of the provider.
    if (playback.localFile) return null;
    return playback.contentInfo?.playlistId === shownPlaylistId
        ? playback.streamUrl || null
        : null;
}

/**
 * Whether the provider sends nothing for a title: a 2xx without a byte, a 404
 * or a 410; `false` when a byte came; null for a refusal (a 407 on an account
 * somebody holds), a server error or no answer at all.
 */
export function providerSendsNothing(
    answer: VodSourceProbeResult
): boolean | null {
    if (answer.httpStatus === 404 || answer.httpStatus === 410) return true;
    return answer.status === 'ok' && typeof answer.emptyBody === 'boolean'
        ? answer.emptyBody
        : null;
}

/**
 * A film's or a series' page, once its playback failed before its first
 * picture: its provider is asked for the first bytes, once, so the player
 * says whose fault it is (`providerSilent`) — a dead title answers « 200 »
 * without a byte even on a full account (Brothers and Le Message, measured on
 * 9 Dec 2026 at 02:15). On the phone its PC asks (C510 B), or the app itself
 * (4.29). The answer is the page's: nothing is kept, no card carries a mark, and nothing is ever asked
 * before a failure (Hugo, 18 Dec 2026 at 23:19: « c'est chiant si ça fouille
 * en arrière-plan »).
 *
 * A failure after frames of the same playback is the network's or the
 * engine's, never the provider's silence: nothing is asked. Frames came once
 * the time moved between two reports of the same playback — a first report is
 * only where it starts (the resume point's seek reports one without a frame).
 */
export function injectTitleFailureCheck(
    playback: () => ResolvedPortalPlayback | null | undefined
) {
    const store = inject(XtreamStore);
    const probes = inject(StreamProbeService);
    const address = computed(() =>
        failedTitleAddress(playback(), store.currentPlaylist()?.id)
    );
    /** The address the provider sent nothing for, on this page. */
    const silent = signal<string | null>(null);
    let played: ResolvedPortalPlayback | null | undefined = null;
    let started: {
        readonly playback: ResolvedPortalPlayback | null | undefined;
        readonly at: number;
    } | null = null;

    const heard = (url: string, answer: VodSourceProbeResult): void => {
        const nothing = providerSendsNothing(answer);
        if (nothing) silent.set(url);
        else if (nothing === false && untracked(silent) === url)
            silent.set(null);
    };

    return {
        providerSilent: computed(() => {
            const shown = address();
            return shown !== null && shown === silent();
        }),
        failed(): void {
            const url = untracked(address);
            const account = untracked(store.currentPlaylist);
            const failing = untracked(playback);
            if (!url || !account || played === failing) return;
            void probes
                .probeOnDemand(
                    url,
                    'GET',
                    {
                        userAgent: account.userAgent,
                        referer: account.referrer,
                        origin: account.origin,
                    },
                    { detectEmptyBody: true }
                )
                .then((answer) => {
                    // « Réessayer » played it meanwhile: the answer is old.
                    if (played && played === untracked(playback)) return;
                    heard(url, answer);
                });
        },
        playing(time: { readonly currentTime: number }): void {
            const now = untracked(playback);
            if (untracked(address) === null || played === now) return;
            if (!started || started.playback !== now) {
                started = { playback: now, at: time.currentTime };
                return;
            }
            if (time.currentTime === started.at) return;
            played = now;
            silent.set(null);
        },
    };
}
