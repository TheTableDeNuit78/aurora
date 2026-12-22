import {
    DestroyRef,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import {
    hiddenMutedIds,
    indexLiveVersions,
    liveMutedStillShown,
    mutedTitleIdOf,
    type LiveVersionRow,
    type ShownListStore,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { LiveChannelChecker } from '@iptvnator/portal/xtream/muted-titles';
import { XtreamMutedTitlesService } from '../xtream-muted-titles';
import { injectLiveRefusalCheck } from './live-channel-refusal';
import { injectLiveMutedBackground } from './live-muted-background';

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
 * S2-2: its muted channels are asked again on their own, every minute, by the
 * one channels' checker (`live-channel-checker.ts`, C230 a′; Direct's own
 * re-check removed, C240 a), and one that answers loses its ⚠ there and then.
 * R4 (C208 b, C210 b, C212 a): the others are asked in the background, the
 * tiles on screen first, each answer standing 30 minutes
 * (`live-muted-background.ts`): a dead channel gets its ⚠ before any click.
 * `favourites`: the account's favourite channels, asked after the screen.
 */
export function injectLiveMutedChannels(
    favourites: () => ReadonlySet<string> | null = () => null
) {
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
        fresh: boolean,
        keepIf?: () => boolean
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
                keepIf,
            }
        );
    // 3R-T1: the app's one checker asks the channels — the ⚠ comes before
    // any click (R4), and leaves once the channel answers again (S2-2, every
    // minute); each verdict it keeps comes into Direct's list at once.
    const checker = inject(LiveChannelChecker);
    const stopHearing = checker.onVerdict((playlistId, channelId, verdict) =>
        muted.recordVerdict('live', playlistId, channelId, verdict)
    );
    inject(DestroyRef).onDestroy(stopHearing);
    const background = injectLiveMutedBackground({ favourites });

    const ids = computed<ReadonlySet<string> | null>(() => {
        const list = liveIds();
        return list.size > 0 ? new Set([...list].map(String)) : null;
    });
    /** The account's channels, read once per list for their versions (C236 a). */
    const versions = computed(() =>
        indexLiveVersions(
            store.liveRootContent() as unknown as readonly LiveVersionRow[]
        )
    );
    /**
     * C336 a: the account's raw channels by id, once per list — where a muted
     * channel « Tout » left out (Direct's switch hid it) is found again. Only
     * read while one is missing.
     */
    const rawById = computed(() => {
        const rows =
            store.liveStreams() as unknown as readonly LiveVersionRow[];
        const byId = new Map<string, LiveVersionRow>();
        for (const row of rows) {
            const id = String(row.xtream_id);
            if (!byId.has(id)) byId.set(id, row);
        }
        return byId;
    });
    /**
     * C336 a: the index the ⚠ are read on — « Tout »'s, each muted channel it
     * left out found again in the account's raw list, so what the switch hid
     * never changes which ⚠ it hides. A muted row is only looked up (`byId`):
     * as a version it never works, and a version that works is never muted,
     * so never hidden from « Tout ». The same index while none is missing
     * (the switch off).
     */
    const mutedVersions = computed(() => {
        const index = versions();
        const muted = ids();
        let byId: Map<string, LiveVersionRow> | null = null;
        if (muted)
            for (const id of muted) {
                if (index.byId.has(id)) continue;
                const row = rawById().get(id);
                if (!row) continue;
                byId ??= new Map(index.byId);
                byId.set(id, row);
            }
        return byId ? { ...index, byId } : index;
    });
    /** Checked of late with a clear answer, and not muted (C236 a's « works »). */
    const works = (xtreamId: number): boolean => {
        checker.version();
        const playlistId = store.currentPlaylist()?.id;
        return (
            !!playlistId &&
            !liveIds().has(xtreamId) &&
            checker.checked(playlistId, xtreamId)
        );
    };
    /**
     * C236 a (with the 1st window's T2): the ⚠ that stay — a muted channel
     * with a version of its own country that works shows none.
     */
    const shownIds = computed(() =>
        liveMutedStillShown(ids(), mutedVersions(), (row) =>
            works(row.xtream_id)
        )
    );
    // C336 a (Hugo, 4 Dec 2026 at 00:15: « (a) Seulement les ⚠ vus »): the
    // switch hides only the ⚠ shown, the grid's and the guide's alike — handed
    // to the store for the account shown (`idsOf` reads its list only); the
    // same ids again write nothing there.
    effect(() => {
        const playlistId = store.currentPlaylist()?.id;
        const shown = shownIds();
        if (!playlistId) return;
        const channelIds = new Set<number>();
        if (shown) for (const id of shown) channelIds.add(Number(id));
        untracked(() => store.setMutedLiveShown(playlistId, channelIds));
    });
    return {
        /**
         * The tiles' muted channels, as the grid reads ids; null fades none.
         * Raw: Direct never switches to a muted version (C236 a).
         */
        ids,
        shownIds,
        works,
        /**
         * C232 a′: the account's channels not checked yet (never asked, or
         * their last ask said nothing clear), as the grid reads ids.
         */
        uncheckedIds: computed<ReadonlySet<string> | null>(() => {
            checker.version();
            const playlistId = store.currentPlaylist()?.id;
            if (!playlistId) return null;
            const unchecked = new Set<string>();
            for (const id of versions().byId.keys())
                if (checker.unchecked(playlistId, Number(id)))
                    unchecked.add(id);
            return unchecked.size > 0 ? unchecked : null;
        }),
        /** C336 a: the toolbar's (N) — the ⚠ shown, as its switch hides. */
        count: computed(() => shownIds()?.size ?? 0),
        hidden: computed(() => muted.hiddenOn('live')),
        setHidden: (value: boolean) => muted.setEnabled(value, 'live'),
        /** The address refused while somebody else is on the account (C179). */
        accountInUse: accountInUse.asReadonly(),
        /** The grid's tiles on screen: asked first (R4). */
        onVisible: (items: readonly Record<string, unknown>[]) =>
            background.onVisible(items),
        /** The 50 tiles after the screen: asked next (C232 a′). */
        onAhead: (items: readonly Record<string, unknown>[]) =>
            background.onAhead(items),
        /** The channel stopped for good: ask its provider again. */
        stopped(
            account: MutedChannelAccount,
            channel: MutedChannel,
            streamUrl: string
        ): void {
            void ask(account, channelIdOf(channel), streamUrl, true);
        },
        /** Its picture came: a muted channel leaves the list, the account message goes. */
        playing(account: MutedChannelAccount, channel: MutedChannel) {
            accountInUse.set(null);
            const id = channelIdOf(channel);
            // R4: it answers — not asked again for 30 minutes.
            background.answered(account.id, id);
            if (muted.isMuted('live', id))
                muted.recordVerdict('live', account.id, id, false);
        },
    };
}
