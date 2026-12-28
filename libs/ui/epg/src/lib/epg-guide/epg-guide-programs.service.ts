import {
    computed,
    DestroyRef,
    effect,
    inject,
    Injectable,
    signal,
    untracked,
} from '@angular/core';
import { createDevLogger, EpgProgram } from '@iptvnator/shared/interfaces';
import {
    changedCoverage,
    createCoverageRefreshBudget,
    NO_PROGRAMMES,
    type CoverageCheck,
    type CoverageScan,
} from './epg-guide-coverage-refresh';
import { EpgGuideKnownReading } from './epg-guide-known-reading';
import {
    type EpgGuideRowEntry,
    EpgGuideRows,
    type EpgGuideRowStatus,
    hasEpgKey,
} from './epg-guide-rows';
import {
    EPG_GUIDE_SOURCE,
    EpgGuideChannel,
    EpgGuideWindow,
} from './epg-guide-source';

/** Channels per `loadPrograms` call (the programme IPC caps at 100 keys). */
export const EPG_GUIDE_LOAD_CHUNK = 100;
/**
 * Channels per `loadCoverage` call. Deliberately half the IPC's 2000-key cap:
 * it leaves headroom for the host to append keys to the same request (e.g. a
 * scope change mid-flight) without immediately needing a second chunk and a
 * new round-trip contract.
 */
export const EPG_GUIDE_COVERAGE_CHUNK = 1000;

const COVERAGE_BATCH_MS = 200;

const debugEpgGuidePrograms = createDevLogger('EpgGuideProgramsService');

/**
 * Per-day programme cache for the guide. Programmes load lazily for the rows
 * the viewport asks about. Coverage checks the whole scope, on demand for
 * per-stream providers. Window, scope and source changes abort old reads.
 */
@Injectable()
export class EpgGuideProgramsService {
    private readonly source = inject(EPG_GUIDE_SOURCE);

    private readonly rows = new EpgGuideRows((id) =>
        this.source.programsExpireAt?.(id)
    );
    private readonly coverage = signal<ReadonlyMap<
        string,
        CoverageCheck
    > | null>(null);

    private range: { fromMs: number; toMs: number } | null = null;
    private readonly programRequests = new Map<
        AbortController,
        EpgGuideChannel[]
    >();
    private coverageRequest?: CoverageScan;
    private coverageRequested = false;
    private readonly failedCoverage = new Set<string>();
    private readonly coverageRefresh = createCoverageRefreshBudget(
        this.failedCoverage
    );
    private visibleRows = new Set<string>();
    /** The guide is closed and kept built: nothing is asked for it. */
    private isResting = false;
    readonly knownReading = new EpgGuideKnownReading(
        (id) => this.visibleRows.has(id) && this.statusFor(id) === 'loading',
        (rows) => this.source.orderPrograms?.(rows.map(({ id }) => id))
    );
    /** Last channel reference seen by the constructor effect (see below). */
    private seenChannels: readonly EpgGuideChannel[] | null = null;
    private seenRevision: unknown;

    readonly coverageLoaded = computed(() => this.coverage() !== null);
    readonly coverageStatus = signal<'idle' | 'loading' | 'error'>('idle');

    constructor() {
        inject(DestroyRef).onDestroy(() => {
            this.cancelProgramRequests();
            this.cancelCoverageRequest();
            this.knownReading.reset();
        });
        // A new channel set (scope change) invalidates everything, including
        // coverage: the toggle must be answered for the new rows. The first
        // effect run must NOT invalidate: a host can call `setWindow` (and
        // thus `ensureLoaded`) before the initial change-detection flush, and
        // invalidating here would bump the generation and drop that
        // in-flight request's answer along with any coverage it kicked off.
        effect(() => {
            const next = this.source.channels();
            const revision = this.source.revision?.();
            if (next === this.seenChannels && revision === this.seenRevision)
                return;
            const first = this.seenChannels === null;
            this.seenChannels = next;
            this.seenRevision = revision;
            if (first) return;
            this.invalidate();
            this.requestCoverage();
        });
        if (this.source.recoveredPrograms) {
            effect(() => {
                const id = this.source.activeChannelId();
                if (!this.canRecover(id) || !id || !this.range) return;
                const recovered = this.source.recoveredPrograms?.(this.range);
                if (recovered)
                    untracked(() => this.storePrograms([[id, recovered]]));
            });
        }
    }

    setCoverageRequested(requested: boolean): void {
        if (
            !this.source.deferredCoverage ||
            requested === this.coverageRequested
        )
            return;
        this.coverageRequested = requested;
        if (requested) this.requestCoverage();
        else {
            this.cancelCoverageRequest();
            this.coverageStatus.set('idle');
        }
    }

    setWindow(fromMs: number, toMs: number): void {
        if (this.range?.fromMs === fromMs && this.range?.toMs === toMs) return;
        this.range = { fromMs, toMs };
        this.invalidate();
        this.requestCoverage();
    }

    programsFor(channelId: string): readonly EpgProgram[] {
        return this.rows.programsFor(channelId);
    }

    statusFor(channelId: string): EpgGuideRowStatus {
        return this.rows.statusFor(channelId);
    }

    private canRecover(id: string | null): boolean {
        return !!id && this.rows.hasFailed(id) && this.visibleRows.has(id);
    }

    /** Unknown (coverage not loaded yet, or a chunk failed) counts as covered
     * so rows never blink. */
    isCovered(channelId: string): boolean {
        return this.coverage()?.get(channelId)?.hasPrograms !== false;
    }

    refreshExpiredCoverage(nowMs: number): void {
        const checks = this.coverage();
        if (!this.coverageRequested || this.coverageRequest || !checks) return;
        const scope = this.source.channels();
        const expired = this.coverageRefresh.collect(nowMs, scope, checks);
        if (expired.length) this.requestCoverage(expired);
    }

    rest(): void {
        this.isResting = true;
        this.cancelProgramRequests();
        // The host stopped reading before the guide knew: some rows may have
        // failed for it already.
        this.rows.interrupt();
    }

    resume(): void {
        this.isResting = false;
        this.rows.refreshExpiry();
    }

    /** Closed, its rows are full of what the host already read, no more. */
    showAtRest(channels: readonly EpgGuideChannel[]): void {
        if (!this.range || !this.isResting) return;
        this.visibleRows = new Set(channels.map(({ id }) => id));
        this.showKnown(channels, this.range, Date.now());
    }

    /** Request programmes for rows that are idle, discarding obsolete per-stream work. */
    ensureLoaded(channels: readonly EpgGuideChannel[]): void {
        const range = this.range;
        if (!range || this.isResting) return;
        const previousRows = this.visibleRows;
        const visible = new Set(channels.map((channel) => channel.id));
        this.visibleRows = visible;
        if (this.source.programBatchSize) {
            for (const [request, rows] of this.programRequests) {
                if (rows.some((row) => visible.has(row.id))) continue;
                request.abort();
                this.programRequests.delete(request);
            }
            this.rows.forget(
                [...previousRows].filter((id) => !visible.has(id))
            );
        }
        const now = Date.now();
        const isDue = (channel: EpgGuideChannel) =>
            this.rows.isDue(channel, now, !previousRows.has(channel.id));
        this.showKnown(channels.filter(isDue), range, now);
        const pending = channels.filter(isDue);
        if (!pending.length) return;
        this.rows.reading(pending.map(({ id }) => id));
        this.readKnown(pending, range);
        const batchSize = this.source.programBatchSize ?? EPG_GUIDE_LOAD_CHUNK;
        for (let start = 0; start < pending.length; start += batchSize) {
            const chunk = pending.slice(start, start + batchSize);
            const request = new AbortController();
            this.programRequests.set(request, chunk);
            this.loadChunk(
                { channels: chunk, ...range, signal: request.signal },
                request
            );
        }
        this.knownReading.orderIfStill(channels);
    }

    /**
     * 5-GUIDE-ROUVERT-LIGNES-VIDES-F5 — the rows whose programmes the host
     * already read are full from the first image: the guide opened again, a
     * row back on screen, another day. An old answer says nothing of the
     * coverage: the one that replaces it does.
     */
    private showKnown(
        channels: readonly EpgGuideChannel[],
        range: Pick<EpgGuideWindow, 'fromMs' | 'toMs'>,
        now: number
    ): void {
        const known: EpgGuideRowEntry[] = [];
        for (const { id } of channels) {
            if (this.statusFor(id) === 'loaded') continue;
            const programs = this.source.knownPrograms?.(id, range);
            if (programs) known.push([id, programs]);
        }
        if (!known.length) return;
        const isCurrent = (id: string) =>
            (this.source.programsExpireAt?.(id) ?? Infinity) > now;
        this.storePrograms(
            known,
            known.filter(([id]) => isCurrent(id))
        );
    }

    /**
     * 5-GUIDE-LIGNES-DU-PC-DERRIERE-LE-FOURNISSEUR-F5 — what the host has of
     * the rows asked for, in one reading ahead of their answers. A source
     * that reads one channel at a time kept those it has waiting behind those
     * it asks its provider for.
     */
    private readKnown(
        channels: readonly EpgGuideChannel[],
        range: Pick<EpgGuideWindow, 'fromMs' | 'toMs'>
    ): void {
        const read = this.source.readKnownPrograms?.bind(this.source);
        if (!read) return;
        this.knownReading.ask(
            channels,
            (rows) => read(rows, range),
            (rows) => this.showRead(rows, range)
        );
    }

    private showRead(
        channels: readonly EpgGuideChannel[],
        range: Pick<EpgGuideWindow, 'fromMs' | 'toMs'>
    ): void {
        if (this.isResting) return;
        const rows = channels.filter(({ id }) => this.visibleRows.has(id));
        const awaited = rows
            .map(({ id }) => id)
            .filter((id) => this.statusFor(id) === 'loading');
        this.showKnown(rows, range, Date.now());
        // Their answer is on its way: it replaces this, and is not asked twice.
        const shown = awaited.filter((id) => this.statusFor(id) === 'loaded');
        if (shown.length) this.rows.reading(shown);
    }

    private loadChunk(
        request: EpgGuideWindow,
        controller: AbortController
    ): void {
        this.source
            .loadPrograms(request)
            .catch(() => {
                if (!controller.signal.aborted)
                    debugEpgGuidePrograms('loadPrograms failed for a chunk', {
                        channelCount: request.channels.length,
                    });
                return null;
            })
            .then((result) => {
                this.programRequests.delete(controller);
                if (controller.signal.aborted) return;
                this.storePrograms(
                    request.channels
                        .filter(
                            ({ id }) =>
                                !this.source.programBatchSize ||
                                this.visibleRows.has(id)
                        )
                        .map(({ id }) => [id, result?.get(id)]),
                    result ?? []
                );
            });
    }

    private storePrograms(
        entries: readonly EpgGuideRowEntry[],
        coverageEntries: Iterable<EpgGuideRowEntry> = entries
    ): void {
        this.rows.store(entries);
        if (!this.source.deferredCoverage) return;
        const checks = this.coverage();
        const scan = this.coverageRequest;
        let updated: Map<string, CoverageCheck> | undefined;
        for (const [id, programs] of coverageEntries) {
            if (!programs) continue;
            const hasPrograms = programs.length > 0;
            if (scan?.progress) {
                this.reportCoverage(scan, id, hasPrograms);
            } else if (checks) {
                if (this.failedCoverage.delete(id) && !this.failedCoverage.size)
                    this.coverageStatus.set('idle');
                const check = changedCoverage(
                    checks.get(id),
                    hasPrograms,
                    this.source.programsExpireAt?.(id) ?? Infinity
                );
                if (check) (updated ??= new Map(checks)).set(id, check);
            }
        }
        if (updated) this.coverage.set(updated);
    }

    private reportCoverage(
        scan: CoverageScan,
        id: string,
        hasPrograms: boolean | null
    ): void {
        const progress = scan.progress;
        if (!progress) return;
        if (hasPrograms === null) {
            if (progress.confirmed.has(id)) return;
            this.failedCoverage.add(id);
            if (!progress.checks.delete(id)) return;
        } else {
            progress.confirmed.add(id);
            this.failedCoverage.delete(id);
            const check = changedCoverage(
                progress.checks.get(id),
                hasPrograms,
                this.source.programsExpireAt?.(id) ?? Infinity
            );
            if (!check) return;
            progress.checks.set(id, check);
        }
        progress.timer ??= setTimeout(() => {
            progress.timer = undefined;
            this.coverage.set(new Map(progress.checks));
        }, COVERAGE_BATCH_MS);
    }

    private requestCoverage(recheck?: readonly EpgGuideChannel[]): void {
        const range = this.range;
        if (!range || (this.source.deferredCoverage && !this.coverageRequested))
            return;
        const request = new AbortController();
        const scan: CoverageScan = { controller: request };
        if (this.source.deferredCoverage) {
            scan.progress = {
                confirmed: new Set(),
                checks: new Map(recheck ? this.coverage() : null),
            };
            if (!recheck) this.coverage.set(null);
        }
        this.coverageRequest = scan;
        this.coverageStatus.set('loading');
        const channels = recheck ?? this.source.channels();
        const keyed = channels.filter(hasEpgKey);
        const chunks: EpgGuideChannel[][] = [];
        for (
            let start = 0;
            start < keyed.length;
            start += EPG_GUIDE_COVERAGE_CHUNK
        ) {
            chunks.push(keyed.slice(start, start + EPG_GUIDE_COVERAGE_CHUNK));
        }
        Promise.all(
            chunks.map((channels) =>
                this.source
                    .loadCoverage(
                        { channels, ...range, signal: request.signal },
                        (id, programs) => {
                            if (request.signal.aborted) return;
                            this.reportCoverage(
                                scan,
                                id,
                                programs && programs.length > 0
                            );
                            if (programs && this.canRecover(id))
                                this.storePrograms([[id, programs]]);
                        }
                    )
                    .catch(() => {
                        if (!request.signal.aborted)
                            for (const { id } of channels)
                                this.reportCoverage(scan, id, null);
                        return null;
                    })
            )
        ).then((sets) => {
            if (request.signal.aborted) return;
            this.coverageRequest = undefined;
            clearTimeout(scan.progress?.timer);
            if (sets.some((set) => set === null)) {
                if (scan.progress) this.coverage.set(scan.progress.checks);
                debugEpgGuidePrograms(
                    'loadCoverage failed for a chunk; leaving coverage unknown',
                    { chunkCount: sets.length }
                );
                this.coverageStatus.set('error');
                return;
            }
            const merged = new Set<string>();
            for (const set of sets) set?.forEach((id) => merged.add(id));
            const checks =
                scan.progress?.checks ?? new Map<string, CoverageCheck>();
            for (const { id } of channels) {
                if (scan.progress?.confirmed.has(id)) continue;
                if (merged.has(id)) checks.delete(id);
                else checks.set(id, NO_PROGRAMMES);
            }
            this.coverage.set(checks);
            this.coverageStatus.set(
                this.failedCoverage.size ? 'error' : 'idle'
            );
        });
    }

    private invalidate(): void {
        this.cancelProgramRequests();
        this.visibleRows.clear();
        this.knownReading.reset();
        this.cancelCoverageRequest();
        this.coverageStatus.set('idle');
        this.rows.reset(this.source.channels());
        this.coverage.set(null);
    }

    private cancelCoverageRequest(): void {
        this.coverageRequest?.controller.abort();
        clearTimeout(this.coverageRequest?.progress?.timer);
        this.coverageRequest = undefined;
        this.coverageRefresh.reset();
        this.failedCoverage.clear();
    }

    private cancelProgramRequests(): void {
        this.programRequests.forEach((_rows, controller) => controller.abort());
        this.programRequests.clear();
    }
}
