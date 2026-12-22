import { computed, effect, inject, signal, untracked } from '@angular/core';
import {
    hiddenMutedIds,
    mutedTitleIdOf,
    type ShownListStore,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { XtreamMutedTitlesService } from '../xtream-muted-titles';
import { injectLiveRefusalCheck } from './live-channel-refusal';
import { injectLiveMutedRecheck } from './live-muted-recheck';

/** A channel as the muted list reads its id (`xtream_id`, else `stream_id`). */
type MutedChannel = Pick<
    Parameters<typeof mutedTitleIdOf>[1],
    'xtream_id' | 'stream_id'
>;

/** Direct's row types carry no index signature: only the two ids go. */
function channelIdOf(channel: MutedChannel): number {
    return mutedTitleIdOf('live', {
        xtream_id: channel.xtream_id,
        stream_id: channel.stream_id,
    });
}

/**
 * C108 A (Hugo, 23 Nov 2026 at 19:00: « C108A »): the channels without those
 * Direct's switch « Masquer ceux qui ne répondent pas » hides for the account
 * shown — the store's own rule (`hiddenMutedIds`, as `withoutMutedTitles`
 * applies it to Direct's tiles), so the guide never keeps a list of its own.
 * The same array while the switch is off.
 */
export function withoutMutedChannels<T extends MutedChannel>(
    store: ShownListStore,
    channels: readonly T[]
): readonly T[] {
    const hidden = hiddenMutedIds(store);
    return hidden
        ? channels.filter((channel) => !hidden.has(channelIdOf(channel)))
        : channels;
}

interface MutedChannelAccount {
    readonly id: string;
    readonly userAgent?: string;
    readonly referrer?: string;
    readonly origin?: string;
    /** For a 407 only: is anybody else on the account (S2-1)? */
    readonly serverUrl?: string;
    readonly username?: string;
    readonly password?: string;
}

/**
 * C103 A (Hugo, 21 Nov 2026 at 21:21: « faudrait masque ceux qui ne repond
 * pas pour film serie et direct »): Direct's own muted list, as the old one
 * kept its channels (`LivePage.tsx:117`, kind `live`). A channel that stops
 * for good is asked again — a fresh verdict, never the one kept 10 min
 * (D1228, `PlayerHost.tsx:693-732`) — and kept if its provider answers
 * without a byte; a channel whose picture comes leaves the list. Its tiles,
 * its toolbar's count and its switch read `live` by name, whatever the store
 * last listed. S2-1: a channel the provider refuses with a 407 is kept too,
 * once the account shows nobody else on it (`live-channel-refusal.ts`).
 * S2-2: while Direct is open, its muted channels are asked again on their own
 * (`live-muted-recheck.ts`), and one that answers loses its ⚠ there and then.
 */
export function injectLiveMutedChannels() {
    const muted = inject(XtreamMutedTitlesService);
    const store = inject(XtreamStore);
    // C179 (Hugo, 29 Nov 2026 at 02:27): the address a 407 met while somebody
    // else is on the account, for the player's message; null once one plays.
    const accountInUse = signal<string | null>(null);
    const refusalIsTheChannels = injectLiveRefusalCheck((url, verdict) => {
        if (verdict === 'others') accountInUse.set(url);
        else if (accountInUse() === url) accountInUse.set(null);
    });

    // Films reads its lists back on its catalog's entry; Direct has its own.
    effect(() => {
        const playlistId = store.currentPlaylist()?.id;
        untracked(() => muted.restore(playlistId));
    });

    const liveIds = computed(() => muted.idsOf('live'));
    const ask = (
        account: MutedChannelAccount,
        channelId: number,
        streamUrl: string,
        fresh: boolean
    ) =>
        muted.probeTitle(
            'live',
            account.id,
            channelId,
            streamUrl,
            {
                userAgent: account.userAgent,
                referer: account.referrer,
                origin: account.origin,
            },
            {
                fresh,
                confirmRefusal: () => refusalIsTheChannels(account, streamUrl),
            }
        );
    // S2-2: the ⚠ leaves on its own once the channel answers again.
    injectLiveMutedRecheck({
        ids: liveIds,
        probe: (account, channelId, streamUrl) =>
            ask(account, channelId, streamUrl, true),
    });
    return {
        /** The tiles' muted channels, as the grid reads ids; null fades none. */
        ids: computed<ReadonlySet<string> | null>(() => {
            const ids = liveIds();
            return ids.size > 0 ? new Set([...ids].map(String)) : null;
        }),
        count: computed(() => liveIds().size),
        hidden: computed(() => muted.hiddenOn('live')),
        setHidden: (value: boolean) => muted.setEnabled(value, 'live'),
        /** The address refused while somebody else is on the account (C179). */
        accountInUse: accountInUse.asReadonly(),
        /** The channel stopped for good: ask its provider again. */
        stopped(
            account: MutedChannelAccount,
            channel: MutedChannel,
            streamUrl: string
        ): void {
            void ask(account, channelIdOf(channel), streamUrl, true);
        },
        /**
         * Video.js still waits on the channel, 15 s without a byte (VHS never
         * gives up): ask its provider, unless it was asked these 10 min — a
         * channel that keeps catching up and stalling is asked once.
         */
        stalled(
            account: MutedChannelAccount,
            channel: MutedChannel,
            streamUrl: string
        ): void {
            void ask(account, channelIdOf(channel), streamUrl, false);
        },
        /** Its picture came: a muted channel leaves the list, the account message goes. */
        playing(account: MutedChannelAccount, channel: MutedChannel) {
            accountInUse.set(null);
            const id = channelIdOf(channel);
            if (muted.isMuted('live', id))
                muted.recordVerdict('live', account.id, id, false);
        },
    };
}
