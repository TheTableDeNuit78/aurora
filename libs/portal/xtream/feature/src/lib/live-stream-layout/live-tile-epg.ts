import {
    computed,
    DestroyRef,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { GridTileProgram } from '@iptvnator/portal/shared/ui';
import { createLogger } from '@iptvnator/portal/shared/util';
import {
    EpgQueueService,
    type LiveLineRow,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    EpgPreferencesService,
    EpgSourceSettingsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import {
    EpgItem,
    EpgProgram,
    epgProviderClockMs,
} from '@iptvnator/shared/interfaces';
import {
    epgProgramProgressPercent,
    hasEpgProgramEnded,
    pickAiringOrUpcomingEpgItem,
    pickEpgPreviewItem,
    toSharedEpgProgram,
} from '../portal-channels-list/epg-preview-program';
import { EpgRefillLimiter } from '../portal-channels-list/epg-refill-limiter.service';
import {
    epgQueueEntryFor,
    EpgRefreshContribution,
    EpgRefreshCoordinator,
    xtreamCredentialsOf,
} from '../portal-channels-list/epg-refresh-coordinator.service';

interface TileChannel {
    readonly xtream_id: number;
    readonly epg_channel_id?: string | null;
    /** The version whose guide the tile shows, having none (idea 44). */
    readonly lender: TileGuide | null;
}
type TileGuide = Pick<TileChannel, 'xtream_id' | 'epg_channel_id'>;

export interface LiveTileEpg {
    /** Per `String(xtream_id)`, for the grid; null while the guide is off. */
    readonly programs: () => ReadonlyMap<string, GridTileProgram> | null;
    /** The grid's tiles on screen (its `visibleItemsChange`). */
    onVisible(items: readonly Record<string, unknown>[]): void;
}

/** The tiles the queue can ask for: a provider stream id, a positive integer. */
function tileChannels(
    items: readonly Record<string, unknown>[],
    lenderOf: (item: Record<string, unknown>) => TileGuide | null
): TileChannel[] {
    const channels: TileChannel[] = [];
    for (const item of items) {
        const id = Number(item['xtream_id']);
        if (!Number.isSafeInteger(id) || id <= 0) continue;
        const epgChannelId = item['epg_channel_id'];
        channels.push({
            xtream_id: id,
            epg_channel_id:
                typeof epgChannelId === 'string' ? epgChannelId : null,
            lender: lenderOf(item),
        });
    }
    return channels;
}

/**
 * C88 A (Hugo, 19 Nov 2026 at 19:12, « C88 A »): the programme on air and its
 * bar on Direct's tiles — the old app's `TuileChaine` with `NowNext` in
 * `avancement` mode (`notes/ecrans-ancien/direct.md` § 2) — asked for the
 * tiles on screen only. IPTVnator's channel list does it for its rows
 * (`portal-channels-list.component.ts:394-655`); the tiles take the same
 * road: the same `EpgQueueService` (its cache, a request for the tiles on
 * screen, `epgResult$`), the same minute tick (`EpgRefreshCoordinator`,
 * which merges every mounted list's request) and refill allowance, the same
 * picks (a programme on air or the next; never walking a tile back to a
 * finished one, #767), in the provider's clock with the display offset. The
 * guide turned off in the settings asks for nothing.
 */
export function injectLiveTileEpg(): LiveTileEpg {
    const store = inject(XtreamStore);
    const queue = inject(EpgQueueService);
    const coordinator = inject(EpgRefreshCoordinator);
    const refill = inject(EpgRefillLimiter);
    const settings = inject(SettingsStore);
    const preferences = inject(EpgPreferencesService);
    const runtime = inject(RuntimeCapabilitiesService);
    const destroyRef = inject(DestroyRef);
    const logger = createLogger('XtreamLiveTileEpg');

    const enabled = computed(
        () => preferences.enabled() && runtime.supportsProviderEpg
    );
    const shown = signal<ReadonlyMap<string, GridTileProgram>>(new Map());
    let visible: TileChannel[] = [];

    const clockMs = (): number =>
        epgProviderClockMs(
            Date.now(),
            untracked(settings.resolvedEpgOffsetMinutes)
        );
    const playlist = () => untracked(store.currentPlaylist);
    const isOn = () => untracked(enabled);

    const set = (changes: Map<string, GridTileProgram | null>): void => {
        if (changes.size === 0) return;
        shown.update((current) => {
            const next = new Map(current);
            for (const [key, value] of changes) {
                if (value) next.set(key, value);
                else next.delete(key);
            }
            return next;
        });
    };
    const entryFor = (program: EpgProgram): GridTileProgram => ({
        program,
        progress: epgProgramProgressPercent(program, clockMs()),
    });
    const apply = (streamId: number, item: EpgItem): void => {
        const program = toSharedEpgProgram(item);
        set(new Map([[String(streamId), entryFor(program)]]));
        // A programme not run out proves the guide flows: the next gap on
        // this tile may be refilled straight away (as the list's rows).
        if (!hasEpgProgramEnded(program, clockMs())) {
            refill.release(playlist()?.id, streamId);
        }
    };
    const has = (streamId: number) => untracked(shown).has(String(streamId));

    const request = (channels: TileChannel[], onScreen: TileChannel[]) => {
        const account = playlist();
        if (!account || channels.length === 0) return;
        queue
            .enqueue(
                channels.map((channel) =>
                    epgQueueEntryFor(channel, account.id, channel.lender)
                ),
                new Set(onScreen.map((channel) => channel.xtream_id)),
                xtreamCredentialsOf(account)
            )
            .catch((error) => {
                // An Xtream failure carries the stream URL, which holds the
                // username and password.
                logger.warn('EPG enqueue failed', error);
            });
    };

    const load = (channels: TileChannel[]): void => {
        if (!isOn() || !playlist()) return;
        const uncached: TileChannel[] = [];
        for (const channel of channels) {
            const cached = queue.getCached(channel.xtream_id);
            if (cached === null) {
                if (!has(channel.xtream_id)) uncached.push(channel);
                continue;
            }
            const preview = pickEpgPreviewItem(cached, clockMs());
            if (preview && !has(channel.xtream_id)) {
                apply(channel.xtream_id, preview);
            }
        }
        request(uncached, channels);
    };

    const onResult = ({
        streamId,
        items,
    }: {
        streamId: number;
        items: EpgItem[];
    }): void => {
        if (!isOn()) return;
        // The earliest-item fallback only for a tile that shows nothing yet
        // (the list's `pickProgramFor`, #767).
        const program = has(streamId)
            ? pickAiringOrUpcomingEpgItem(items, clockMs())
            : pickEpgPreviewItem(items, clockMs());
        if (program) apply(streamId, program);
    };

    // The minute tick (#767): an airing programme only moves its bar; a
    // finished one is replaced from the cache, or refetched once.
    const collect = (): EpgRefreshContribution | null => {
        const account = playlist();
        if (!isOn() || !account || visible.length === 0) return null;
        const now = clockMs();
        const wallClockNow = Date.now();
        const stale: TileChannel[] = [];
        const changes = new Map<string, GridTileProgram | null>();
        const current = untracked(shown);
        for (const channel of visible) {
            const key = String(channel.xtream_id);
            const held = current.get(key);
            if (held && !hasEpgProgramEnded(held.program, now)) {
                changes.set(key, entryFor(held.program));
                continue;
            }
            const cached = queue.getCached(channel.xtream_id);
            if (cached === null) {
                stale.push(channel);
                continue;
            }
            const replacement = pickAiringOrUpcomingEpgItem(cached, now);
            if (replacement) {
                apply(channel.xtream_id, replacement);
                continue;
            }
            // The provider has nothing for it and said so: asked again only
            // once that answer expires.
            if (cached.length === 0) continue;
            if (!refill.claim(account.id, channel.xtream_id, wallClockNow)) {
                continue;
            }
            queue.invalidate(channel.xtream_id);
            stale.push(channel);
        }
        refill.forgetExpired(wallClockNow);
        set(changes);
        if (stale.length === 0) return null;
        return {
            playlistId: account.id,
            credentials: xtreamCredentialsOf(account),
            visibleStreamIds: visible.map((channel) => channel.xtream_id),
            staleEntries: stale.map((channel) =>
                epgQueueEntryFor(channel, account.id, channel.lender)
            ),
        };
    };
    // As the list (`portal-channels-list.component.ts:394`): no provider
    // guide in this runtime (the web build), no subscription and no timer.
    if (runtime.supportsProviderEpg) {
        queue.epgResult$
            .pipe(takeUntilDestroyed(destroyRef))
            .subscribe(onResult);
        destroyRef.onDestroy(coordinator.register(collect));
        // Direct closed: its tiles' guide requests still queued stay unsent.
        destroyRef.onDestroy(() =>
            queue.forgetVisible(visible.map((channel) => channel.xtream_id))
        );
    }

    // A new display offset or guide source moves "now" or the answers: the
    // tiles on screen are picked again; another account, other ids.
    const repick = () => {
        shown.set(new Map());
        load(visible);
    };
    const sources = inject(EpgSourceSettingsService);
    sources.changed$.pipe(takeUntilDestroyed(destroyRef)).subscribe(repick);
    // A source's programmes are in: the tiles still empty ask again (the
    // queue, told first, has dropped their empty answers).
    sources.imported$
        .pipe(takeUntilDestroyed(destroyRef))
        .subscribe(() => load(visible));
    let applied: string | null = null;
    effect(() => {
        const key = JSON.stringify([
            settings.resolvedEpgOffsetMinutes(),
            store.currentPlaylist()?.id ?? null,
            enabled(),
        ]);
        if (applied === null || applied === key) {
            applied = key;
            return;
        }
        applied = key;
        untracked(repick);
    });

    return {
        programs: () => (enabled() ? shown() : null),
        onVisible(items) {
            const { guideLenderOf } = untracked(store.liveLines);
            visible = tileChannels(items, (item) =>
                untracked(() => guideLenderOf(item as unknown as LiveLineRow))
            );
            load(visible);
        },
    };
}
