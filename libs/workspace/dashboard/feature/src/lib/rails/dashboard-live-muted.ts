import {
    DestroyRef,
    Injector,
    computed,
    effect,
    inject,
    signal,
    untracked,
    type Signal,
} from '@angular/core';
import {
    RELEASED_STREAM_GRACE_MS,
    XtreamApiService,
    XtreamUrlService,
} from '@iptvnator/portal/xtream/data-access';
import {
    LiveMutedSweep,
    keepMutedVerdict,
    nothingReadsOnAccount,
    ourStreamsOnAccount,
    probeMutedTitle,
    readLiveAccount,
    readMutedTitleIds,
    readRefusalVerdict,
    runLiveAsk,
} from '@iptvnator/portal/xtream/muted-titles';
import { DownloadsService, StreamProbeService } from '@iptvnator/services';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { PlayingStreamsService } from '@iptvnator/ui/playback';

/** A live channel a home rail shows: its account and its stream id. */
export interface DashboardLiveChannel {
    readonly playlist_id: string;
    /** Unset (an M3U or Stalker channel): left out. */
    readonly xtream_id?: string | number | null;
}

type XtreamAccount = PlaylistMeta & {
    readonly serverUrl: string;
    readonly username: string;
    readonly password: string;
};

const isXtreamAccount = (
    playlist: PlaylistMeta | undefined
): playlist is XtreamAccount =>
    !!playlist?.serverUrl &&
    !!playlist.username &&
    !!playlist.password &&
    !playlist.macAddress;

const channelId = (channel: DashboardLiveChannel): number => {
    const id = Number(channel.xtream_id);
    return Number.isSafeInteger(id) && id > 0 ? id : 0;
};

/**
 * R4 (C208 b, Hugo, 29 Nov 2026 at 20:15: « l'accueil aussi »): the home
 * page's Xtream channels — his recent and favourite ones — asked in the
 * background like Direct's (`LiveMutedSweep`), one account at a time each on
 * its own, so a dead one has its ⚠ before he clicks it. They share Direct's
 * list (`keepMutedVerdict`, kind `live`): a ⚠ seen here is the one Direct
 * shows, and the reverse. Same guards as Direct: nothing of the app reads,
 * the window shows, nothing downloads from the account, a free place; one
 * probe at a time on an account (`runLiveAsk`); a verdict read while a
 * playback started is dropped.
 */
export function injectDashboardLiveMuted(
    channels: () => readonly DashboardLiveChannel[],
    playlists: () => readonly PlaylistMeta[]
): {
    /** `${playlist_id}::${xtream_id}` of each muted channel shown. */
    readonly muted: Signal<ReadonlySet<string>>;
} {
    // Its services are taken when a round comes, never before (as Direct's).
    const injector = inject(Injector);
    const api = () => injector.get(XtreamApiService);
    const urls = () => injector.get(XtreamUrlService);
    const probes = () => injector.get(StreamProbeService);
    const playing = () => injector.get(PlayingStreamsService);
    const downloads = () => injector.get(DownloadsService);
    // Bumped after each verdict kept: the lists are read again.
    const written = signal(0);
    const sweeps = new Map<string, LiveMutedSweep>();
    const formats = new Map<string, string[] | undefined>();

    const accounts = computed(() => {
        const byId = new Map<string, XtreamAccount>();
        for (const playlist of playlists())
            if (isXtreamAccount(playlist)) byId.set(playlist._id, playlist);
        return byId;
    });
    /** Each account's channels on the rails, in their order. */
    const byAccount = computed(() => {
        const known = accounts();
        const grouped = new Map<string, number[]>();
        for (const channel of channels()) {
            const id = channelId(channel);
            if (!id || !known.has(channel.playlist_id)) continue;
            const list = grouped.get(channel.playlist_id) ?? [];
            if (!list.includes(id)) list.push(id);
            grouped.set(channel.playlist_id, list);
        }
        return grouped;
    });
    const mutedOf = (playlistId: string) =>
        readMutedTitleIds(playlistId, 'live');

    const muted = computed<ReadonlySet<string>>(() => {
        written();
        const keys = new Set<string>();
        for (const [playlistId, ids] of byAccount()) {
            const list = mutedOf(playlistId);
            for (const id of ids)
                if (list.has(id)) keys.add(`${playlistId}::${id}`);
        }
        return keys;
    });

    const credentials = (account: XtreamAccount) => ({
        serverUrl: account.serverUrl,
        username: account.username,
        password: account.password,
        userAgent: account.userAgent?.trim() || undefined,
    });
    /** Its downloads pulling now: Direct's rule (`downloadsPulling`). */
    const pullingFrom = (playlistId: string) =>
        untracked(downloads().downloads).filter(
            (item) =>
                item.playlistId === playlistId && item.status === 'downloading'
        ).length;
    const idle = (account: XtreamAccount) =>
        (typeof document === 'undefined' ||
            document.visibilityState !== 'hidden') &&
        nothingReadsOnAccount(
            // A plain method (no signal): read as it is now.
            playing().playingUrls(),
            account,
            mutedOf(account._id)
        ) &&
        pullingFrom(account._id) === 0;

    const sweepFor = (playlistId: string) => {
        const account = () => untracked(accounts).get(playlistId) ?? null;
        return new LiveMutedSweep({
            playlistId: () =>
                account() && untracked(byAccount).has(playlistId)
                    ? playlistId
                    : null,
            candidates: () => ({
                visible: untracked(byAccount).get(playlistId) ?? [],
                extras: [],
                rest: [],
            }),
            muted: () => mutedOf(playlistId),
            idle: () => {
                const current = account();
                return !!current && idle(current);
            },
            hasRoom: async () => {
                const current = account();
                if (!current) return false;
                const read = await readLiveAccount(api(), credentials(current));
                formats.set(playlistId, read.allowedOutputFormats);
                return read.room;
            },
            probe: (id, streamId) =>
                runLiveAsk(id, async () => {
                    const current = account();
                    if (!current) return;
                    const streamUrl = urls().constructLiveUrl(
                        {
                            ...credentials(current),
                            allowedOutputFormats: formats.get(id),
                        },
                        streamId
                    );
                    if (!streamUrl) return;
                    const verdict = await probeMutedTitle(
                        probes(),
                        streamUrl,
                        {
                            userAgent: current.userAgent,
                            referer: current.referrer,
                            origin: current.origin,
                        },
                        async () =>
                            (await readRefusalVerdict(
                                api(),
                                credentials(current),
                                ourStreamsOnAccount(
                                    {
                                        playingUrls: playing().playingUrls(),
                                        stoppedRecently:
                                            playing().stoppedWithin(
                                                RELEASED_STREAM_GRACE_MS,
                                                Date.now()
                                            ),
                                        pulling: pullingFrom(current._id),
                                    },
                                    current,
                                    streamUrl
                                )
                            )) === 'channel'
                    );
                    // A playback that started meanwhile may have cut it.
                    if (verdict === null || !idle(current)) return;
                    keepMutedVerdict(id, 'live', streamId, verdict);
                    written.update((count) => count + 1);
                }),
        });
    };

    // One sweep per account shown; gone with its last channel.
    effect(() => {
        const shown = byAccount();
        untracked(() => {
            for (const [playlistId, sweep] of sweeps)
                if (!shown.has(playlistId)) {
                    sweep.dispose();
                    sweeps.delete(playlistId);
                }
            for (const playlistId of shown.keys()) {
                let sweep = sweeps.get(playlistId);
                if (!sweep) {
                    sweep = sweepFor(playlistId);
                    sweeps.set(playlistId, sweep);
                }
                sweep.poke();
            }
        });
    });
    inject(DestroyRef).onDestroy(() => {
        for (const sweep of sweeps.values()) sweep.dispose();
        sweeps.clear();
    });

    return { muted };
}
