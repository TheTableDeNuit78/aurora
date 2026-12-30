import { signal } from '@angular/core';
import type { EpgProgram } from '@iptvnator/shared/interfaces';
import type { EpgGuideChannel } from './epg-guide-source';

export type EpgGuideRowStatus =
    'idle' | 'loading' | 'loaded' | 'none' | 'error';
/** 'refreshing': shown, and read again behind; 'stale': that reading failed. */
type RowScheduleStatus = EpgGuideRowStatus | 'refreshing' | 'stale';
/** A row and its programmes; undefined when they could not be read. */
export type EpgGuideRowEntry = readonly [
    string,
    readonly EpgProgram[] | undefined,
];

const EMPTY: readonly EpgProgram[] = [];
const ROW_RETRY_MS = 30_000;

/** A channel is only ever requested when it carries a real, non-blank key. */
export function hasEpgKey(channel: EpgGuideChannel): boolean {
    return (
        typeof channel.epgKey === 'string' && channel.epgKey.trim().length > 0
    );
}

/** `rows` in requests of `size` at most. */
export function guideChunks(
    rows: readonly EpgGuideChannel[],
    size: number
): EpgGuideChannel[][] {
    const chunks: EpgGuideChannel[][] = [];
    for (let start = 0; start < rows.length; start += size)
        chunks.push(rows.slice(start, start + size));
    return chunks;
}

/** What the guide's rows show, and when each of them is read again. */
export class EpgGuideRows {
    private readonly programs = signal<
        ReadonlyMap<string, readonly EpgProgram[]>
    >(new Map());
    private readonly statuses = signal<ReadonlyMap<string, RowScheduleStatus>>(
        new Map()
    );
    private readonly expiry = new Map<string, number>();

    constructor(
        private readonly expiresAt: (channelId: string) => number | undefined
    ) {}

    programsFor(channelId: string): readonly EpgProgram[] {
        return this.programs().get(channelId) ?? EMPTY;
    }

    statusFor(channelId: string): EpgGuideRowStatus {
        const status = this.statuses().get(channelId);
        return status === 'stale' || status === 'refreshing'
            ? 'loaded'
            : (status ?? 'idle');
    }

    hasFailed(channelId: string): boolean {
        const status = this.statuses().get(channelId);
        return status === 'error' || status === 'stale';
    }

    /** Whether to ask for it; one that failed, only once it is `back`. */
    isDue(channel: EpgGuideChannel, now: number, back: boolean): boolean {
        const status = this.statuses().get(channel.id) ?? 'idle';
        return (
            hasEpgKey(channel) &&
            (status === 'idle' ||
                ((status === 'loaded' || status === 'stale') &&
                    (this.expiry.get(channel.id) ?? Infinity) <= now) ||
                (status === 'error' && back))
        );
    }

    /** They are asked for: a row that shows something keeps it meanwhile. */
    reading(channelIds: readonly string[]): void {
        const statuses = new Map(this.statuses());
        for (const id of channelIds) {
            const shown = this.statusFor(id) === 'loaded';
            statuses.set(id, shown ? 'refreshing' : 'loading');
        }
        this.statuses.set(statuses);
    }

    store(entries: readonly EpgGuideRowEntry[]): void {
        const next = new Map(this.programs());
        const statuses = new Map(this.statuses());
        for (const [id, programs] of entries) {
            if (programs) next.set(id, programs);
            const retry = !programs && this.expiry.has(id);
            const expiresAt = retry
                ? Date.now() + ROW_RETRY_MS
                : programs && this.expiresAt(id);
            if (expiresAt !== undefined) this.expiry.set(id, expiresAt);
            statuses.set(id, programs ? 'loaded' : retry ? 'stale' : 'error');
        }
        this.programs.set(next);
        this.statuses.set(statuses);
    }

    /** Nothing is read any more: a row still empty is asked for again. */
    interrupt(): void {
        const statuses = new Map(this.statuses());
        for (const [id, status] of this.statuses()) {
            if (status === 'loading' || status === 'error') statuses.delete(id);
            else if (status !== 'none') statuses.set(id, 'loaded');
        }
        this.statuses.set(statuses);
    }

    /** Another guide may have come meanwhile: the host says what is still good. */
    refreshExpiry(): void {
        for (const id of this.statuses().keys()) {
            const expiresAt = this.expiresAt(id);
            if (expiresAt !== undefined) this.expiry.set(id, expiresAt);
        }
    }

    /** Rows out of the rendered range. */
    forget(channelIds: readonly string[]): void {
        if (!channelIds.length) return;
        const programs = new Map(this.programs());
        const statuses = new Map(this.statuses());
        for (const id of channelIds) {
            programs.delete(id);
            if (statuses.get(id) !== 'none') statuses.delete(id);
            this.expiry.delete(id);
        }
        this.programs.set(programs);
        this.statuses.set(statuses);
    }

    /** Another day, scope or source: nothing shown is true any more. */
    reset(channels: readonly EpgGuideChannel[]): void {
        this.expiry.clear();
        this.programs.set(new Map());
        this.statuses.set(
            new Map(
                channels
                    .filter((channel) => !hasEpgKey(channel))
                    .map((channel) => [channel.id, 'none' as const])
            )
        );
    }
}
