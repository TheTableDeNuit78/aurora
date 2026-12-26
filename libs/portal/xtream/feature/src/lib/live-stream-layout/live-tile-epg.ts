import {
    computed,
    DestroyRef,
    effect,
    inject,
    Injector,
    signal,
    untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
    type GridTileProgram,
    TILE_PASSING_GAP_MS,
} from '@iptvnator/portal/shared/ui';
import { createLogger } from '@iptvnator/portal/shared/util';
import {
    EpgQueueService,
    type LiveLineRow,
    XtreamFullEpgService,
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
    isEpgProgramLongOver,
    pickAiringOrUpcomingEpgItem,
    toSharedEpgProgram,
} from '../portal-channels-list/epg-preview-program';
import { EpgRefillLimiter } from '../portal-channels-list/epg-refill-limiter.service';
import {
    epgQueueEntryFor,
    EpgRefreshContribution,
    EpgRefreshCoordinator,
    xtreamCredentialsOf,
} from '../portal-channels-list/epg-refresh-coordinator.service';
import { ThisPcGuide } from '../portal-channels-list/this-pc-guide';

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
    /**
     * The tiles a scroll is passing over (the grid's `tilesPassing`): what
     * this PC knows of them shows at once, and the provider is not asked
     * (5-DIRECT-TUILES-PROGRAMME-300-MS-F6).
     */
    readonly onPassing: (items: readonly Record<string, unknown>[]) => void;
    /**
     * The tile about to be opened (the grid's `tileAboutToOpen`): what this PC
     * has of its programmes is read before its click, the provider never
     * asked, as the list does for its rows: the guide is there in the player's
     * first image (5-DIRECT-OUVRIR-UNE-CHAINE-DES-TUILES-F4).
     */
    readonly onAboutToOpen: (item: Record<string, unknown>) => void;
}

/** The page's first tiles, as many as a list's first page. */
const DRAWN_AHEAD = 50;
/** In hundredths of a tile's bar, about a pixel. */
const BAR_STEP = 0.5;

/** The same title over the same bar: nothing of the tile would change. */
function drawsTheSame(
    held: GridTileProgram | undefined,
    next: GridTileProgram
): boolean {
    return (
        held !== undefined &&
        held.program.title === next.program.title &&
        held.program.startTimestamp === next.program.startTimestamp &&
        held.program.stopTimestamp === next.program.stopTimestamp &&
        // No bar yet is not a bar at its start.
        Math.abs((held.progress ?? -1) - (next.progress ?? -1)) < BAR_STEP
    );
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
 *
 * `list`: what the grid is about to draw. What this PC knows of its first
 * tiles is under them before they are drawn: told by `onVisible` alone, once
 * the grid is laid out, it had every tile drawn and laid out a second time
 * before Direct's first picture (5-DIRECT-OUVRIR-REMONTE-DEPUIS-LE-24-F1).
 */
export function injectLiveTileEpg(
    list: () => readonly Record<string, unknown>[] = () => []
): LiveTileEpg {
    const store = inject(XtreamStore);
    const queue = inject(EpgQueueService);
    const coordinator = inject(EpgRefreshCoordinator);
    const refill = inject(EpgRefillLimiter);
    const settings = inject(SettingsStore);
    const preferences = inject(EpgPreferencesService);
    const runtime = inject(RuntimeCapabilitiesService);
    const destroyRef = inject(DestroyRef);
    const injector = inject(Injector);
    const logger = createLogger('XtreamLiveTileEpg');

    const enabled = computed(
        () => preferences.enabled() && runtime.supportsProviderEpg
    );
    const shown = signal<ReadonlyMap<string, GridTileProgram>>(new Map());
    /** The tiles the provider was last asked for. */
    let visible: TileChannel[] = [];
    /** Those on screen now, a scroll under way or not. */
    let onScreen: TileChannel[] = [];
    /** Shown before the grid was drawn, not known to be on screen yet. */
    const drawnAhead = new Set<number>();

    const clockMs = (): number =>
        epgProviderClockMs(
            Date.now(),
            untracked(settings.resolvedEpgOffsetMinutes)
        );
    const playlist = () => untracked(store.currentPlaylist);
    const isOn = () => untracked(enabled);
    const lenderOf = (item: Record<string, unknown>): TileGuide | null =>
        untracked(() =>
            store.liveLines().guideLenderOf(item as unknown as LiveLineRow)
        );

    /**
     * The whole grid is checked again for each new map: none is made for what
     * its tiles show already. The queue says an old answer again while its
     * provider is asked, and the provider then says the same.
     */
    const set = (changes: Map<string, GridTileProgram | null>): void => {
        const current = untracked(shown);
        let next: Map<string, GridTileProgram> | null = null;
        for (const [key, value] of changes) {
            const held = current.get(key);
            if (value ? drawsTheSame(held, value) : !held) continue;
            next ??= new Map(current);
            if (value) next.set(key, value);
            else next.delete(key);
        }
        if (next) shown.set(next);
    };
    const entryFor = (program: EpgProgram): GridTileProgram => ({
        program,
        progress: epgProgramProgressPercent(program, clockMs()),
    });
    const entryOf = (streamId: number, item: EpgItem): GridTileProgram => {
        const program = toSharedEpgProgram(item);
        // A programme not run out proves the guide flows: the next gap on
        // this tile may be refilled straight away (as the list's rows).
        if (!hasEpgProgramEnded(program, clockMs())) {
            refill.release(playlist()?.id, streamId);
        }
        return entryFor(program);
    };
    const apply = (streamId: number, item: EpgItem): void =>
        set(new Map([[String(streamId), entryOf(streamId, item)]]));
    /** Nothing on its tile yet, or a programme that is over. */
    const lacks = (streamId: number): boolean => {
        const held = untracked(shown).get(String(streamId));
        return !held || hasEpgProgramEnded(held.program, clockMs());
    };
    // The list's `pickProgram`: never a programme that is over (#767).
    const pick = (items: EpgItem[]): EpgItem | null =>
        pickAiringOrUpcomingEpgItem(items, clockMs());
    /** All of them in one render, and none over a programme still on. */
    const show = (programs: ReadonlyMap<number, EpgItem[]>): boolean => {
        const changes = new Map<string, GridTileProgram>();
        for (const [streamId, items] of programs) {
            const item = lacks(streamId) ? pick(items) : null;
            if (item) changes.set(String(streamId), entryOf(streamId, item));
        }
        set(changes);
        return changes.size > 0;
    };
    const thisPcGuide = new ThisPcGuide<TileChannel>({
        queue,
        playlistId: () => (isOn() ? (playlist()?.id ?? null) : null),
        onScreen: () => onScreen,
        entryOf: (channel, playlistId) =>
            epgQueueEntryFor(channel, playlistId, channel.lender),
        // This PC's guide is read behind an old answer, drawn ahead or not.
        lacks: (streamId) => drawnAhead.has(streamId) || lacks(streamId),
        show,
        failed: (error) => logger.warn('Guide of this PC not read', error),
        gapMs: TILE_PASSING_GAP_MS,
    });
    destroyRef.onDestroy(() => thisPcGuide.stop());

    const request = (channels: TileChannel[], tiles: TileChannel[]) => {
        const account = playlist();
        // A tile this PC's guide already serves still wants its provider's.
        const wanted =
            channels.length > 0 ||
            tiles.some(({ xtream_id }) => queue.awaitsProvider(xtream_id));
        if (!account || !wanted) return;
        queue
            .enqueue(
                channels.map((channel) =>
                    epgQueueEntryFor(channel, account.id, channel.lender)
                ),
                new Set(tiles.map((channel) => channel.xtream_id)),
                xtreamCredentialsOf(account)
            )
            .catch((error) => {
                // An Xtream failure carries the stream URL, which holds the
                // username and password.
                logger.warn('EPG enqueue failed', error);
            });
    };

    const load = (channels: TileChannel[]): void => {
        const account = playlist();
        if (!isOn() || !account) return;
        queue.enterAccount(account.id);
        const known = new Map<number, EpgItem[]>();
        const uncached: TileChannel[] = [];
        for (const channel of channels) {
            const streamId = channel.xtream_id;
            let items = queue.getCached(streamId);
            const ahead = drawnAhead.delete(streamId);
            if (items === null && (ahead || lacks(streamId))) {
                uncached.push(channel);
                // Direct opened again after a film: what was heard last and is
                // still on shows in the first picture, and is asked again
                // (5-DIRECT-REVENU-EMISSIONS-DES-LA-1RE-IMAGE-F4).
                items = queue.recall(streamId);
            }
            if (items) known.set(streamId, items);
        }
        show(known);
        request(uncached, channels);
    };

    /** Nothing is asked for here: `load` does, for the tiles on screen. */
    const drawAhead = (items: readonly Record<string, unknown>[]): void => {
        const account = playlist();
        if (items.length === 0 || !isOn() || !account) return;
        queue.enterAccount(account.id);
        const known = new Map<number, EpgItem[]>();
        for (const item of items.slice(0, DRAWN_AHEAD)) {
            const streamId = Number(item['xtream_id']);
            if (!lacks(streamId)) continue;
            const heard = queue.getCached(streamId) ?? queue.recall(streamId);
            if (!heard) continue;
            known.set(streamId, heard);
            drawnAhead.add(streamId);
        }
        show(known);
    };

    const onResult = ({
        streamId,
        items,
    }: {
        streamId: number;
        items: EpgItem[];
    }): void => {
        if (!isOn()) return;
        const program = pick(items);
        if (program) apply(streamId, program);
    };

    /** On screen or not (the list's method of the same name). */
    const dropProgramsLongOver = (now: number): void => {
        const over = new Map<string, GridTileProgram | null>();
        const current = untracked(shown);
        // At rest, a tile is filled again below and its provider asked: only
        // those a scroll brought are passing, back where it began or not.
        const passing = new Set(onScreen.map(({ xtream_id }) => xtream_id));
        for (const { xtream_id } of visible) passing.delete(xtream_id);
        // Drawn ahead and not on screen, its bar would stand still: it fills
        // again, as the others, when its tile comes. Under a scroll, it moves.
        for (const streamId of drawnAhead) {
            const held = current.get(String(streamId));
            const kept = passing.has(streamId) && held;
            over.set(String(streamId), kept ? entryFor(kept.program) : null);
            if (!kept) drawnAhead.delete(streamId);
        }
        for (const [key, { program }] of current) {
            if (isEpgProgramLongOver(program, now)) over.set(key, null);
        }
        set(over);
    };

    // The minute tick (#767): an airing programme only moves its bar; a
    // finished one is replaced from what was heard last, however old, and
    // refetched once. When nothing has come after it, its tile is emptied.
    const collect = (): EpgRefreshContribution | null => {
        const now = clockMs();
        dropProgramsLongOver(now);
        const account = playlist();
        if (!isOn() || !account || visible.length === 0) return null;
        const wallClockNow = Date.now();
        const stale: TileChannel[] = [];
        const changes = new Map<string, GridTileProgram>();
        const current = untracked(shown);
        for (const channel of visible) {
            const key = String(channel.xtream_id);
            const held = current.get(key);
            if (held && !hasEpgProgramEnded(held.program, now)) {
                changes.set(key, entryFor(held.program));
                continue;
            }
            const cached = queue.getCached(channel.xtream_id);
            const replacement = pickAiringOrUpcomingEpgItem(
                cached ?? queue.recall(channel.xtream_id) ?? [],
                now
            );
            if (replacement) apply(channel.xtream_id, replacement);
            if (cached === null) {
                stale.push(channel);
                continue;
            }
            if (replacement) continue;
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
        drawnAhead.clear();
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
    // After the one above, which empties the tiles of another account. An
    // effect of the page runs before the grid under it is drawn.
    effect(() => {
        const items = list();
        untracked(() => drawAhead(items));
    });

    return {
        programs: () => (enabled() ? shown() : null),
        onVisible(items) {
            visible = onScreen = tileChannels(items, lenderOf);
            thisPcGuide.rested();
            load(visible);
        },
        onPassing(items) {
            onScreen = tileChannels(items, lenderOf);
            thisPcGuide.follow();
        },
        onAboutToOpen(item) {
            const account = playlist();
            const [channel] = tileChannels([item], lenderOf);
            if (!isOn() || !account || !channel) return;
            const { streamId, epgChannelId } = epgQueueEntryFor(
                channel,
                account.id,
                channel.lender
            );
            void injector
                .get(XtreamFullEpgService)
                .readAhead(account.id, streamId, epgChannelId);
        },
    };
}
