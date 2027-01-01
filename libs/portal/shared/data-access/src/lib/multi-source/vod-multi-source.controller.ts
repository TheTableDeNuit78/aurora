import { computed, signal } from '@angular/core';
import type {
    VodSourceCandidate,
    VodSourceDescriptor,
    VodSourceProbeResult,
} from '@iptvnator/shared/interfaces';
import { bestCopyAfter } from './vod-source-failover-order';

/**
 * Per-movie multi-source session state.
 *
 * A plain class rather than a service: one instance belongs to one open movie,
 * mirroring `StalkerVodPlaybackController`. Holding this in a root-provided
 * service would leak `triedSourceIds` between films and quietly break the
 * anti-loop guarantee.
 *
 * It owns state and decisions only — no I/O. Discovery, resolution, probing
 * and persistence are injected by the host, which keeps this testable without
 * TestBed.
 */
export class VodMultiSourceController {
    private readonly _sources = signal<VodSourceCandidate[]>([]);
    private readonly _activeSourceId = signal<string | null>(null);
    private readonly _pinnedSourceId = signal<string | null>(null);
    private readonly _probes = signal<Record<string, VodSourceProbeResult>>({});

    /**
     * Sources already attempted in this session.
     *
     * The anti-loop guarantee: failover only ever considers sources absent
     * from this set, so a three-source movie can fail over at most twice and
     * then honestly gives up. Never cleared during a session — only a fresh
     * movie (a new controller) resets it.
     */
    private readonly tried = new Set<string>();

    /** Live playback position, carried across a source switch. */
    private resumeSeconds = 0;

    readonly activeSourceId = this._activeSourceId.asReadonly();
    /** Known before its row: the pin is read ahead of the discovery. */
    readonly pinnedSourceId = this._pinnedSourceId.asReadonly();

    /** Every known source, decorated with live session state. */
    readonly sources = computed<VodSourceDescriptor[]>(() => {
        const activeId = this._activeSourceId();
        const pinnedId = this._pinnedSourceId();
        const probes = this._probes();

        return this._sources().map((candidate) => ({
            ...candidate,
            isActive: candidate.id === activeId,
            isPinned: candidate.id === pinnedId,
            isTried: this.tried.has(candidate.id),
            probe: probes[candidate.id] ?? { status: 'idle' },
        }));
    });

    /** Sources other than the one playing — what the popover offers. */
    readonly alternatives = computed(() =>
        this.sources().filter((source) => !source.isActive)
    );

    setSources(sources: VodSourceCandidate[]) {
        this._sources.set(sources);
    }

    /**
     * Merge an updated candidate (e.g. after resolution upgraded its metadata
     * from `parsed` to `api`) without disturbing list order or identity.
     */
    updateSource(updated: VodSourceCandidate) {
        this._sources.update((sources) =>
            sources.map((source) =>
                source.id === updated.id ? updated : source
            )
        );
    }

    /**
     * Select a source WITHOUT spending its failover turn.
     *
     * Discovery selects the route's row the moment the page opens, and a pin
     * or the picker can select an alternative before anything plays. None of
     * those is an attempt: counting them means a later failure finds the
     * route source "tried" and skips a perfectly healthy fallback — or calls
     * the options exhausted while one is untouched.
     */
    setActiveSource(sourceId: string | null) {
        this._activeSourceId.set(sourceId);
    }

    /** Select a source AND spend its turn — playback is actually starting. */
    markPlaying(sourceId: string) {
        this.markTried(sourceId);
        this.setActiveSource(sourceId);
    }

    /**
     * Record an attempt that never became active — e.g. a source whose URL
     * could not be resolved at all. Without this, failover would keep
     * re-picking a source that already proved unusable and spin.
     */
    markTried(sourceId: string) {
        this.tried.add(sourceId);
        // `tried` is not a signal (it is per-session bookkeeping, not state
        // the view derives from directly), so nudge the derived list.
        this._sources.update((sources) => [...sources]);
    }

    setPinnedSource(sourceId: string | null) {
        this._pinnedSourceId.set(sourceId);
    }

    setProbe(sourceId: string, result: VodSourceProbeResult) {
        this._probes.update((probes) => ({ ...probes, [sourceId]: result }));
    }

    /** Position updates arrive continuously from the player. */
    setResumeSeconds(seconds: number) {
        if (Number.isFinite(seconds) && seconds >= 0) {
            this.resumeSeconds = seconds;
        }
    }

    /**
     * Seed from the PERSISTED position, so a switch made before playback ever
     * started still resumes.
     *
     * Nothing reports a live position until the player emits its first
     * timeupdate, so until then this is zero — and "Resume" through a pinned
     * source would silently restart the film. Deliberately one-way: once a
     * live position exists it wins, because the stored one lags it by up to
     * the persistence throttle and applying it would visibly rewind.
     */
    seedResumeSeconds(seconds: number) {
        if (this.resumeSeconds <= 0) {
            this.setResumeSeconds(seconds);
        }
    }

    getResumeSeconds(): number {
        return this.resumeSeconds;
    }

    findSource(sourceId: string): VodSourceCandidate | null {
        return this._sources().find((source) => source.id === sourceId) ?? null;
    }

    /**
     * The best source to fail over to, or null when the options are exhausted.
     *
     * Never one already tried this session: a hard filter, not a preference.
     * Among the others, the closest to the one on screen, which just failed:
     * `bestCopyAfter`.
     */
    pickFailoverTarget(): VodSourceDescriptor | null {
        const untried = this.sources().filter(
            (source) => !source.isActive && !source.isTried
        );
        return bestCopyAfter(
            this.findSource(this._activeSourceId() ?? ''),
            untried
        );
    }
}
