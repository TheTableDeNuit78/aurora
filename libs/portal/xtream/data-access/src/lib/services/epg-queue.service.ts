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
import { hasRunOut, KeptEpgAnswers } from './epg-kept-answers';
import {
    askedFirst,
    type EpgQueueEntry,
    programmeOf,
    programmesOnThisPc,
    resolveManualMappings,
} from './epg-queue-this-pc';
import { XtreamApiService, XtreamCredentials } from './xtream-api.service';
import { XtreamXmltvFallbackService } from './xtream-xmltv-fallback.service';
import { createLogger } from '@iptvnator/portal/shared/util/logger';

export type { EpgQueueEntry } from './epg-queue-this-pc';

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
 * An answer is good for five minutes. Past that the provider is asked again,
 * and what the answer has on air shows until it says
 * (`recall`, 5-DIRECT-REVENU-EMISSIONS-DES-LA-1RE-IMAGE-F4).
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
            for (const streamId of this.forgetEverything()) {
                this.epgResult$.next({ streamId, items: [] });
            }
        }
    );
    /**
     * A channel's link made by hand, or this PC's guide cleared, from any
     * page: no answer from before is shown again. The rows keep theirs.
     */
    private readonly editSubscription = this.sources.edited$.subscribe(() =>
        this.answers.forgetAll()
    );
    /**
     * A source's programmes are in: « nothing on this channel », answered or
     * on its way, may be wrong now, and so may a guide that has stopped. The
     * programmes on or to come stay.
     */
    private readonly importSubscription = this.sources.imported$.subscribe(
        () => {
            const offsetMinutes = this.epgOffsetMinutes();
            for (const id of new Set([
                ...this.answers.streamIds(),
                ...this.inFlight,
            ])) {
                const items = this.answers.last(id) ?? [];
                if (hasRunOut(items, offsetMinutes)) this.invalidate(id);
            }
        }
    );
    private readonly logger = createLogger('EpgQueueService');
    private readonly previewLimit = 3;

    private readonly answers = new KeptEpgAnswers();
    private queue: number[] = [];
    private readonly inFlight = new Set<number>();
    /** Bumped by invalidate() so a stale in-flight result is discarded. */
    private readonly invalidationEpoch = new Map<number, number>();
    /**
     * The version asked in a stream's place (`EpgQueueEntry.guideStreamId`).
     * Never pruned: a row that shows its old answer again (`recall`) is asked
     * for without its entry, and its own version has no guide.
     */
    private readonly guideStreams = new Map<number, number>();
    private readonly xmltvPreviewByStreamId = new Map<number, EpgItem>();
    /**
     * Shown from this PC's guide, or from the answer before, the provider's
     * still to come.
     */
    private readonly awaitingProvider = new Set<number>();
    private visibleSet = new Set<number>();
    private processing = false;
    private enqueueGeneration = 0;
    /** The playlist everything here is about: see `enterAccount`. */
    private account: string | null = null;
    /** Those of the last request: a queue still running follows them. */
    private credentials: XtreamCredentials | null = null;
    private readonly failureTimestamps = new Map<number, number>();
    /** Display offset every per-stream memory below was recorded under. */
    private stateOffsetMinutes = this.epgOffsetMinutes();

    private readonly maxConcurrency = 2;
    private readonly delayMs = 200;
    private readonly failureCooldownMs = 60 * 1000;

    /** Emits EPG results as they arrive. */
    readonly epgResult$ = new Subject<{ streamId: number; items: EpgItem[] }>();

    getCached(streamId: number): EpgItem[] | null {
        if (!this.epgPreferences.enabled()) return null;
        this.retireStateOfPreviousOffset();
        return this.answers.good(streamId);
    }

    /**
     * For a row or a tile with nothing to show: the answer before, too old to
     * be one, while a programme of it is on. Its provider is asked all the
     * same, once the list stands still (`awaitsProvider`).
     */
    recall(streamId: number): EpgItem[] | null {
        if (!this.epgPreferences.enabled()) return null;
        this.retireStateOfPreviousOffset();
        const items = this.answers.onAir(streamId, this.epgOffsetMinutes());
        if (items) this.awaitingProvider.add(streamId);
        return items;
    }

    /**
     * Told by a list before it reads anything here. A stream id only means
     * something inside its own account: once another one opens, nothing heard
     * for the one before shows, and nothing still on its way lands.
     */
    enterAccount(playlistId: string): void {
        if (playlistId === this.account) return;
        if (this.account !== null) this.forgetEverything();
        this.account = playlistId;
    }

    /** The channels it knew something of, or was asking for. */
    private forgetEverything(): ReadonlySet<number> {
        this.enqueueGeneration++;
        this.queue = [];
        const known = new Set([
            ...this.answers.streamIds(),
            ...this.inFlight,
            ...this.visibleSet,
            ...this.awaitingProvider,
        ]);
        for (const id of known) this.invalidate(id);
        this.failureTimestamps.clear();
        return known;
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
        this.answers.forgetAll();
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
        this.answers.forget(streamId);
        this.failureTimestamps.delete(streamId);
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

    /** Shown before its provider has said anything, and still to be asked. */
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
        const account = this.account;
        const offsetMinutes = this.epgOffsetMinutes();
        const epochs = rows.map(({ streamId }) => this.epochOf(streamId));
        const entries = rows.map((row) => ({ ...row }));
        await resolveManualMappings(entries);
        const programmes = await programmesOnThisPc(
            this.fallbackService,
            entries
        );

        // Read for another account, or at the clock of another display
        // offset: not what is on now.
        if (account !== this.account) return shown;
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

        // The latest viewport at once, before anything is awaited: a running
        // queue drops the rows scrolled past, and a list that closes while its
        // request still waits below stays closed (`forgetVisible`). Set once
        // the mappings were back, it returned the tiles of a Direct just left,
        // and each was asked for; an older request, back last, emptied the
        // queue of the newer one.
        this.visibleSet = new Set(visibleIds);
        this.queue = [];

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
        const shown: { streamId: number; items: EpgItem[] }[] = [];
        for (const { streamId } of normalized) {
            if (!this.shouldFetch(streamId)) continue;

            const xmltv = this.xmltvPreviewByStreamId.get(streamId);
            if (xmltv && preferUploaded) {
                this.recordSuccess(streamId, [xmltv]);
                continue;
            }
            // What was heard last first: this PC's guide in between would
            // change the title twice.
            const items =
                this.answers.onAir(streamId, this.epgOffsetMinutes()) ??
                (xmltv ? [xmltv] : null);
            if (items) shown.push({ streamId, items });

            ids.add(streamId);
        }
        // A row already showing something looks answered to its list, which
        // asks for the others only: on screen, it is queued; gone from it, it
        // waits here to be asked if it comes back.
        for (const streamId of this.awaitingProvider) {
            if (this.visibleSet.has(streamId) && this.shouldFetch(streamId)) {
                ids.add(streamId);
            }
        }

        for (const { streamId } of shown) this.awaitingProvider.add(streamId);
        // Each one asked before a row that waits keeps it empty 0.2 s more
        // (5-DIRECT-TUILES-VIDES-NOM-DE-GUIDE-D-ABORD-F8).
        this.queue = askedFirst(ids, normalized, this.awaitingProvider);

        // The provider is asked two channels at a time, 0.2 s apart; what
        // is known of all of them is here now
        // (5-DIRECT-PROGRAMMES-GUIDE-DU-PC-F3).
        for (const preview of shown) {
            this.epgResult$.next(preview);
        }

        this.credentials = credentials;
        if (!this.processing) this.processQueue();
    }

    /** Which guide a stream reads, and what it says now. */
    private rememberThisPc(
        entry: EpgQueueEntry,
        programmes: ReadonlyMap<string, EpgItem>
    ): void {
        const { streamId, guideStreamId } = entry;
        if (guideStreamId) this.guideStreams.set(streamId, guideStreamId);
        else this.guideStreams.delete(streamId);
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
        for (const id of [...this.xmltvPreviewByStreamId.keys()]) {
            // getCached() honors TTL: a too old answer keeps no preview alive.
            // Those waiting for their provider stand in for an empty answer.
            if (
                !visibleIds.has(id) &&
                !this.awaitingProvider.has(id) &&
                this.getCached(id) === null
            ) {
                this.xmltvPreviewByStreamId.delete(id);
            }
        }
    }

    private async processQueue(): Promise<void> {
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
            if (!this.shouldFetch(streamId) || !this.credentials) continue;

            this.inFlight.add(streamId);
            this.fetchEpg(this.credentials, streamId);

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
            this.guideStreams.get(streamId) ?? streamId,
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

            // Run out, this PC's guide stands in, as in Favorites.
            const { items } = outcome;
            const xmltv = this.xmltvPreviewByStreamId.get(streamId);
            this.recordSuccess(
                streamId,
                xmltv && hasRunOut(items, offsetMinutes) ? [xmltv] : items
            );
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
        this.credentials = credentials;
        if (!this.processing) this.processQueue();
    }

    private recordSuccess(streamId: number, items: EpgItem[]): void {
        const previous = this.answers.last(streamId);
        this.keepAnswer(streamId, items);

        if (previous && previous.length === 0 && items.length === 0) {
            return;
        }
        this.epgResult$.next({ streamId, items });
    }

    private keepAnswer(streamId: number, items: EpgItem[]): void {
        this.answers.keep(streamId, items);
        this.failureTimestamps.delete(streamId);
        this.awaitingProvider.delete(streamId);
    }

    private delay(ms: number): Promise<void> {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    ngOnDestroy(): void {
        this.sourceSubscription.unsubscribe();
        this.importSubscription.unsubscribe();
        this.editSubscription.unsubscribe();
        this.epgResult$.complete();
    }
}
