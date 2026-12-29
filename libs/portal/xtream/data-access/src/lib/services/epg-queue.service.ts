import { inject, Injectable, OnDestroy } from '@angular/core';
import { Subject } from 'rxjs';
import {
    EpgItem,
    windowEpgItemsAtProviderClock,
} from '@iptvnator/shared/interfaces';
import {
    EpgPreferencesService,
    EpgSourceSettingsService,
    SettingsStore,
} from '@iptvnator/services';
import {
    type EpgQueueEntry,
    programmeOf,
    programmesOnThisPc,
    resolveManualMappings,
} from './epg-queue-this-pc';
import { XtreamApiService, XtreamCredentials } from './xtream-api.service';
import { XtreamXmltvFallbackService } from './xtream-xmltv-fallback.service';
import { createLogger } from '@iptvnator/portal/shared/util/logger';

export type { EpgQueueEntry } from './epg-queue-this-pc';

interface CacheEntry {
    data: EpgItem[];
    timestamp: number;
}

/**
 * Throttled EPG request queue with concurrency control, inter-request
 * delay, and in-memory caching.  Prevents Xtream providers from
 * rate-limiting / banning the client when scrolling through large
 * channel lists.
 *
 * On each `enqueue()`, the service first batch-fetches the locally
 * parsed XMLTV current-program for every entry that has an
 * `epgChannelId` (one IPC, one SQL query). Hits are shown at once: as
 * the answer when `preferUploadedEpgOverXtream` is on, otherwise until
 * the per-stream Xtream API call answers — and for good when it returns
 * no programs.
 *
 * Because the XMLTV pre-fetch is async, two overlapping `enqueue` calls
 * (e.g. fast viewport scroll) could otherwise interleave and let an
 * older call commit stale queue state. A generation counter gates every
 * shared-state write behind a "still latest" check so only the most
 * recent call's results are applied.
 */
@Injectable({ providedIn: 'root' })
export class EpgQueueService implements OnDestroy {
    private readonly apiService = inject(XtreamApiService);
    private readonly fallbackService = inject(XtreamXmltvFallbackService);
    private readonly settingsStore = inject(SettingsStore);
    private readonly epgPreferences = inject(EpgPreferencesService);
    private readonly sources = inject(EpgSourceSettingsService);
    private readonly sourceSubscription = this.sources.changed$.subscribe(
        () => {
            this.enqueueGeneration++;
            this.queue = [];
            for (const id of new Set([
                ...this.cache.keys(),
                ...this.inFlight,
                ...this.visibleSet,
            ])) {
                this.invalidate(id);
                this.epgResult$.next({ streamId: id, items: [] });
            }
            // Off the screen: nobody to tell, but their guide has changed too.
            for (const id of [...this.awaitingProvider]) this.invalidate(id);
        }
    );
    /**
     * A source's programmes are in: « nothing on this channel », answered or
     * on its way, may be wrong now. The programmes known stay.
     */
    private readonly importSubscription = this.sources.imported$.subscribe(
        () => {
            for (const id of new Set([
                ...this.cache.keys(),
                ...this.inFlight,
            ])) {
                if (!this.cache.get(id)?.data.length) this.invalidate(id);
            }
        }
    );
    private readonly logger = createLogger('EpgQueueService');
    private readonly previewLimit = 3;

    private readonly cache = new Map<number, CacheEntry>();
    private queue: number[] = [];
    private readonly inFlight = new Set<number>();
    /** Bumped by invalidate() so a stale in-flight result is discarded. */
    private readonly invalidationEpoch = new Map<number, number>();
    private readonly epgChannelByStreamId = new Map<number, string>();
    private readonly xmltvPreviewByStreamId = new Map<number, EpgItem>();
    /** Shown from this PC's guide, the provider's answer still to come. */
    private readonly awaitingProvider = new Set<number>();
    private visibleSet = new Set<number>();
    private processing = false;
    private enqueueGeneration = 0;
    private readonly failureTimestamps = new Map<number, number>();
    /** Display offset every per-stream memory below was recorded under. */
    private stateOffsetMinutes = this.epgOffsetMinutes();

    private readonly maxConcurrency = 2;
    private readonly delayMs = 200;
    private readonly cacheTtlMs = 5 * 60 * 1000; // 5 minutes
    private readonly failureCooldownMs = 60 * 1000;

    /** Emits EPG results as they arrive. */
    readonly epgResult$ = new Subject<{ streamId: number; items: EpgItem[] }>();

    getCached(streamId: number): EpgItem[] | null {
        if (!this.epgPreferences.enabled()) return null;
        this.retireStateOfPreviousOffset();
        const entry = this.cache.get(streamId);
        if (!entry) return null;
        if (Date.now() - entry.timestamp > this.cacheTtlMs) {
            this.cache.delete(streamId);
            return null;
        }
        return entry.data;
    }

    private epgOffsetMinutes(): number {
        return this.settingsStore.resolvedEpgOffsetMinutes();
    }

    /**
     * Every per-stream memory here — cut windows, cached empty results and
     * failure cooldowns — answers "what is on at the provider clock", so a
     * changed display offset retires all of it at once instead of letting
     * one map or another keep steering the reload. Run on every entry point
     * (`enqueue`, `getCached`, `fetchEpg`); in-flight requests are retired by
     * `fetchEpg` itself when they land.
     */
    private retireStateOfPreviousOffset(): void {
        const current = this.epgOffsetMinutes();
        if (current === this.stateOffsetMinutes) {
            return;
        }
        this.stateOffsetMinutes = current;
        this.cache.clear();
        this.failureTimestamps.clear();
        this.awaitingProvider.clear();
    }

    /**
     * Drop every cached artifact for a stream so the next enqueue refetches
     * it. Used when a manual EPG mapping for the stream changes, since the
     * cached preview/resolution was computed for the previous mapping.
     *
     * Also bumps an invalidation epoch and clears `inFlight`: a request that
     * was already running when the mapping changed carries the pre-change
     * resolution, so its result is discarded (epoch mismatch in `fetchEpg`)
     * and clearing `inFlight` lets the immediate re-enqueue schedule a fresh
     * fetch through the mapping-aware `enqueue()` path.
     */
    invalidate(streamId: number): void {
        this.cache.delete(streamId);
        this.failureTimestamps.delete(streamId);
        this.epgChannelByStreamId.delete(streamId);
        this.xmltvPreviewByStreamId.delete(streamId);
        this.awaitingProvider.delete(streamId);
        this.inFlight.delete(streamId);
        this.invalidationEpoch.set(streamId, this.epochOf(streamId) + 1);
    }

    private isFailureCoolingDown(streamId: number): boolean {
        const timestamp = this.failureTimestamps.get(streamId);
        if (timestamp == null) {
            return false;
        }

        if (Date.now() - timestamp > this.failureCooldownMs) {
            this.failureTimestamps.delete(streamId);
            return false;
        }

        return true;
    }

    private shouldFetch(streamId: number): boolean {
        return (
            this.epgPreferences.enabled() &&
            this.getCached(streamId) === null &&
            !this.isFailureCoolingDown(streamId) &&
            !this.inFlight.has(streamId)
        );
    }

    /** Shown from this PC's guide, its provider still to be asked. */
    awaitsProvider(streamId: number): boolean {
        return (
            this.awaitingProvider.has(streamId) && this.shouldFetch(streamId)
        );
    }

    /**
     * What this PC knows of rows just arrived on screen: the answer still
     * kept, or its own guide, read once for them all. The provider is not
     * asked here: `enqueue` does it once the list stands still
     * (5-DIRECT-LIGNES-PROGRAMME-300-MS-F6). Handed back rather than emitted:
     * a list draws its rows once, not once a row.
     */
    async showFromThisPc(
        rows: ReadonlyArray<EpgQueueEntry>
    ): Promise<ReadonlyMap<number, EpgItem[]>> {
        const shown = new Map<number, EpgItem[]>();
        if (!this.epgPreferences.enabled()) return shown;
        this.retireStateOfPreviousOffset();
        const offsetMinutes = this.epgOffsetMinutes();
        const epochs = rows.map(({ streamId }) => this.epochOf(streamId));
        const entries = rows.map((row) => ({ ...row }));
        await resolveManualMappings(entries);
        const programmes = await programmesOnThisPc(
            this.fallbackService,
            entries
        );

        // Read at the clock of another display offset: not what is on now.
        if (offsetMinutes !== this.epgOffsetMinutes()) return shown;
        for (const [index, entry] of entries.entries()) {
            const { streamId } = entry;
            // Its guide changed while this one was read.
            if (this.epochOf(streamId) !== epochs[index]) continue;
            const known = this.getCached(streamId);
            if (known) {
                shown.set(streamId, known);
                continue;
            }
            // Nothing read is nothing learnt: `enqueue` will tell.
            const item = programmeOf(entry, programmes);
            if (!item) continue;
            this.rememberThisPc(entry, programmes);
            shown.set(streamId, [item]);
            if (this.prefersThisPc()) this.keepAnswer(streamId, [item]);
            else this.awaitingProvider.add(streamId);
        }
        return shown;
    }

    /**
     * Enqueue stream IDs for EPG fetching.
     *
     * Accepts the legacy `number[]` shape (without `epgChannelId`) for
     * backward compatibility — those entries skip the XMLTV fallback.
     */
    async enqueue(
        streams: ReadonlyArray<EpgQueueEntry | number>,
        visibleIds: Set<number>,
        credentials: XtreamCredentials
    ): Promise<void> {
        if (!this.epgPreferences.enabled()) return;
        this.retireStateOfPreviousOffset();
        const generation = ++this.enqueueGeneration;

        const normalized: EpgQueueEntry[] = streams.map((entry) =>
            typeof entry === 'number' ? { streamId: entry } : { ...entry }
        );

        // Resolve manual EPG mappings before building the per-EPG-id index.
        // When the user has right-clicked a channel and created a mapping,
        // the stored key is the playlist-scoped Xtream key, not the
        // provider's epg_channel_id.  By resolving upfront we get the
        // correct EPG channel ID for the XMLTV batch call that follows.
        // Guarded so environments without the bridge (PWA) skip the await
        // entirely and the enqueue keeps its original microtask timing.
        if (typeof window.electron?.getEpgMappingsBatch === 'function') {
            await resolveManualMappings(normalized);
        }

        // Make the latest viewport visible to any currently running queue
        // before the async XMLTV prefetch returns, so stale queued provider
        // requests are dropped immediately on fast scroll.
        this.visibleSet = new Set(visibleIds);
        this.queue = [];

        const programmes = await programmesOnThisPc(
            this.fallbackService,
            normalized
        );

        if (generation !== this.enqueueGeneration) return;

        // Atomic commit block — no awaits below.
        this.pruneEphemeralMaps(this.visibleSet);

        for (const entry of normalized) this.rememberThisPc(entry, programmes);

        const preferUploaded = this.prefersThisPc();

        const ids = new Set<number>();
        const onThisPc: { streamId: number; items: EpgItem[] }[] = [];
        for (const { streamId } of normalized) {
            if (!this.shouldFetch(streamId)) continue;

            const xmltv = this.xmltvPreviewByStreamId.get(streamId);
            if (xmltv && preferUploaded) {
                this.recordSuccess(streamId, [xmltv]);
                continue;
            }
            if (xmltv) onThisPc.push({ streamId, items: [xmltv] });

            ids.add(streamId);
        }
        // A row already showing this PC's guide looks answered to its list,
        // which asks for the others only: on screen, it is queued; gone from
        // it, it waits here to be asked if it comes back.
        for (const streamId of this.awaitingProvider) {
            if (this.visibleSet.has(streamId) && this.shouldFetch(streamId)) {
                ids.add(streamId);
            }
        }

        this.queue = [...ids];

        // The provider is asked two channels at a time, 0.2 s apart; what
        // this PC's guide says for all of them is here now
        // (5-DIRECT-PROGRAMMES-GUIDE-DU-PC-F3).
        for (const preview of onThisPc) {
            this.awaitingProvider.add(preview.streamId);
            this.epgResult$.next(preview);
        }

        if (!this.processing) {
            this.processQueue(credentials);
        }
    }

    /** Which guide a stream reads, and what it says now. */
    private rememberThisPc(
        entry: EpgQueueEntry,
        programmes: ReadonlyMap<string, EpgItem>
    ): void {
        const { streamId } = entry;
        const id = entry.epgChannelId?.trim();
        if (id) this.epgChannelByStreamId.set(streamId, id);
        else this.epgChannelByStreamId.delete(streamId);
        const item = programmeOf(entry, programmes);
        if (item) this.xmltvPreviewByStreamId.set(streamId, item);
        else this.xmltvPreviewByStreamId.delete(streamId);
    }

    /** « Préférer le guide importé »: it is the answer, no provider asked. */
    private prefersThisPc(): boolean {
        return this.settingsStore.preferUploadedEpgOverXtream?.() ?? false;
    }

    private epochOf(streamId: number): number {
        return this.invalidationEpoch.get(streamId) ?? 0;
    }

    /**
     * A list that leaves the screen — Direct's tiles when the page closes —
     * takes its channels out of the viewport: what it queued is dropped, never
     * asked for a page gone (its guide requests kept leaving one by one after
     * Direct closed, R3, 29 Nov 2026). Those already on their way still land
     * in the cache; another list's channels stay queued.
     */
    forgetVisible(streamIds: Iterable<number>): void {
        const gone = new Set(streamIds);
        if (gone.size === 0) return;
        this.visibleSet = new Set(
            [...this.visibleSet].filter((id) => !gone.has(id))
        );
        this.queue = this.queue.filter((id) => !gone.has(id));
    }

    private pruneEphemeralMaps(visibleIds: Set<number>): void {
        for (const id of [...this.epgChannelByStreamId.keys()]) {
            // getCached() honors TTL and lazily evicts expired entries;
            // a raw cache.has() would keep stale previews alive forever.
            // Those waiting for their provider stand in for an empty answer.
            if (
                !visibleIds.has(id) &&
                !this.awaitingProvider.has(id) &&
                this.getCached(id) === null
            ) {
                this.epgChannelByStreamId.delete(id);
                this.xmltvPreviewByStreamId.delete(id);
            }
        }
    }

    private async processQueue(credentials: XtreamCredentials): Promise<void> {
        this.processing = true;

        while (this.queue.length > 0) {
            if (this.inFlight.size >= this.maxConcurrency) {
                await this.delay(this.delayMs);
                continue;
            }

            const streamId = this.queue.shift();
            if (streamId == null) {
                continue;
            }

            if (!this.visibleSet.has(streamId)) continue;
            if (!this.shouldFetch(streamId)) continue;

            this.inFlight.add(streamId);
            this.fetchEpg(credentials, streamId);

            await this.delay(this.delayMs);
        }

        this.processing = false;
    }

    private async fetchEpg(
        credentials: XtreamCredentials,
        streamId: number
    ): Promise<void> {
        const startEpoch = this.epochOf(streamId);
        const isStale = (): boolean => this.epochOf(streamId) !== startEpoch;
        // Captured before the request so the result can be told apart from
        // the offset current when it lands.
        this.retireStateOfPreviousOffset();
        const offsetMinutes = this.epgOffsetMinutes();
        const outcome = await this.requestPreviewWindow(
            credentials,
            streamId,
            offsetMinutes
        );
        try {
            // A mapping change during the request invalidated this result.
            if (isStale()) {
                return;
            }

            // The setting changed while the request was on the wire, so this
            // window — or its failure — belongs to the previous provider
            // clock. The reload the change triggered skipped the stream
            // because it was in flight, so retire the request whatever its
            // outcome and fetch again if the row is still visible.
            if (offsetMinutes !== this.epgOffsetMinutes()) {
                this.supersedeForOffsetChange(
                    credentials,
                    streamId,
                    startEpoch
                );
                return;
            }

            if ('error' in outcome) {
                this.failureTimestamps.set(streamId, Date.now());
                this.logger.error(
                    `Failed to load EPG for stream ${streamId}`,
                    outcome.error
                );
                return;
            }

            if (outcome.items.length > 0) {
                this.recordSuccess(streamId, outcome.items);
                return;
            }

            const xmltv = this.xmltvPreviewByStreamId.get(streamId);
            this.recordSuccess(streamId, xmltv ? [xmltv] : []);
        } finally {
            // Only release the in-flight marker if this request still owns it.
            // When invalidate() cleared it mid-flight, a later re-enqueue may
            // already have started a new request for the same stream; an
            // unconditional delete here would drop that request's marker and
            // let a third concurrent fetch start.
            if (!isStale()) {
                this.inFlight.delete(streamId);
            }
        }
    }

    /**
     * The provider round-trip for one stream, settled into a value so the
     * caller decides once — for success and failure alike — whether the
     * result is still wanted. Without an offset the cheap short EPG is
     * enough; with one, the short EPG cannot reach the programme on air
     * (it starts at the provider's own "now"), so the same window is cut
     * from the full guide at the provider clock
     * (`windowEpgItemsAtProviderClock`).
     */
    private async requestPreviewWindow(
        credentials: XtreamCredentials,
        streamId: number,
        offsetMinutes: number
    ): Promise<{ items: EpgItem[] } | { error: unknown }> {
        try {
            if (offsetMinutes === 0) {
                return {
                    items: await this.apiService.getShortEpg(
                        credentials,
                        streamId,
                        this.previewLimit,
                        { suppressErrorLog: true }
                    ),
                };
            }
            return {
                items: windowEpgItemsAtProviderClock(
                    await this.apiService.getFullEpg(credentials, streamId, {
                        suppressErrorLog: true,
                    }),
                    offsetMinutes,
                    this.previewLimit
                ),
            };
        } catch (error) {
            return { error };
        }
    }

    /**
     * Retire the in-flight request of `streamId` whose window predates an
     * offset change and queue a fresh fetch. Bumping the epoch first makes the
     * old request's `finally` leave the marker alone, so the replacement it
     * starts here cannot lose its own in-flight marker.
     */
    private supersedeForOffsetChange(
        credentials: XtreamCredentials,
        streamId: number,
        epoch: number
    ): void {
        this.invalidationEpoch.set(streamId, epoch + 1);
        this.inFlight.delete(streamId);
        if (!this.visibleSet.has(streamId) || this.queue.includes(streamId)) {
            return;
        }
        this.queue.push(streamId);
        if (!this.processing) {
            this.processQueue(credentials);
        }
    }

    private recordSuccess(streamId: number, items: EpgItem[]): void {
        const previous = this.cache.get(streamId)?.data;
        this.keepAnswer(streamId, items);

        if (previous && previous.length === 0 && items.length === 0) {
            return;
        }
        this.epgResult$.next({ streamId, items });
    }

    private keepAnswer(streamId: number, items: EpgItem[]): void {
        this.cache.set(streamId, { data: items, timestamp: Date.now() });
        this.failureTimestamps.delete(streamId);
        this.awaitingProvider.delete(streamId);
    }

    private delay(ms: number): Promise<void> {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    ngOnDestroy(): void {
        this.sourceSubscription.unsubscribe();
        this.importSubscription.unsubscribe();
        this.epgResult$.complete();
    }
}
