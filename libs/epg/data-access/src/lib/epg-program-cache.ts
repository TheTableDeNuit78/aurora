import { MonoTypeOperatorFunction, Observable, of } from 'rxjs';
import { finalize, shareReplay, tap } from 'rxjs/operators';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { normalizeEpgUrls } from '@iptvnator/shared/m3u-utils';

export interface CachedProgram {
    program: EpgProgram | null;
    /** When it was asked: the answer is true of that minute. */
    askedAtMs: number;
    /** Display offset the "now" verdict was computed with; a changed setting invalidates the entry. */
    offsetMinutes: number;
}

/**
 * What a verdict is worth, taken by `startLookup()` before the request leaves
 * and handed back to `set` with the answer.
 */
export interface EpgLookupStart {
    readonly askedAtMs: number;
    readonly offsetMinutes: number;
    /** How many times the memory had been cleared by then. */
    readonly clears: number;
}

const MINUTE_MS = 60_000;

/**
 * Programmes change on the minute, so an answer is worth the clock minute it
 * was asked in (5-EMISSION-SUIVANTE-A-L-HEURE-F8). Kept for 60 s, the
 * programme that had just ended was served for up to one minute more.
 */
function isSameMinute(askedAtMs: number, nowMs: number): boolean {
    return Math.floor(askedAtMs / MINUTE_MS) === Math.floor(nowMs / MINUTE_MS);
}

/**
 * The one-minute "currently airing" memory behind every lookup in `EpgService`,
 * plus the in-flight requests sharing one answer.
 *
 * Owning it here keeps one rule in one place: an entry answers "what is on
 * at the provider clock, in this source scope", so the scope and the display
 * offset are both part of its identity. A lookup issued after the offset
 * changed must neither read the previous entry nor join a request still in
 * flight for it.
 *
 * Clearing is the other half of that rule: it forgets the requests in flight
 * but cannot stop them, so an answer read before the clear (an empty one,
 * asked just before a guide import ended) must not be written after it.
 *
 * Deliberately not `@Injectable`: it has no dependencies of its own, it
 * takes the two facts it cannot know (the current offset, and the operator
 * that retires work across an EPG source change) from its owner.
 */
export class EpgProgramCache {
    private readonly programs = new Map<string, CachedProgram>();
    private readonly inFlight = new Map<
        string,
        Observable<EpgProgram | null>
    >();
    private readonly inFlightBatches = new Map<
        string,
        Observable<Map<string, EpgProgram | null>>
    >();
    private clears = 0;

    constructor(
        private readonly offsetMinutes: () => number,
        private readonly guard: <T>() => MonoTypeOperatorFunction<T>
    ) {}

    /** Cache and in-flight identity of a single-channel lookup. */
    keyFor(channelId: string, sourceUrls: string[] = []): string {
        const normalizedSourceUrls = normalizeEpgUrls(sourceUrls);
        const key =
            normalizedSourceUrls.length === 0
                ? channelId
                : `source:${channelId}:${JSON.stringify(normalizedSourceUrls)}`;
        const offsetMinutes = this.offsetMinutes();
        return offsetMinutes === 0 ? key : `${key}|offset:${offsetMinutes}`;
    }

    /** Identity of a batch request; order-insensitive in the channel ids. */
    batchKeyFor(
        channelIds: string[],
        sourceUrls: string[],
        fallbackSourceUrls: string[]
    ): string {
        return JSON.stringify({
            channelIds: [...channelIds].sort(),
            sourceUrls: normalizeEpgUrls(sourceUrls),
            fallbackSourceUrls: normalizeEpgUrls(fallbackSourceUrls),
            offsetMinutes: this.offsetMinutes(),
        });
    }

    /** A live entry, or `undefined` once it expired or the offset moved. */
    get(cacheKey: string): CachedProgram | undefined {
        const cached = this.programs.get(cacheKey);
        if (!cached) {
            return undefined;
        }

        if (
            !isSameMinute(cached.askedAtMs, Date.now()) ||
            cached.offsetMinutes !== this.offsetMinutes()
        ) {
            this.programs.delete(cacheKey);
            return undefined;
        }

        return cached;
    }

    /** Call it before the request leaves, never when its answer lands. */
    startLookup(): EpgLookupStart {
        return {
            askedAtMs: Date.now(),
            offsetMinutes: this.offsetMinutes(),
            clears: this.clears,
        };
    }

    /**
     * `start` is what was true when the verdict was asked for, not what is
     * true when the answer lands: one asked before the last `clear()` is
     * still good for whoever waits for it, but is not remembered.
     */
    set(
        cacheKey: string,
        program: EpgProgram | null,
        start: EpgLookupStart
    ): void {
        if (start.clears !== this.clears) {
            return;
        }

        this.programs.set(cacheKey, {
            program,
            askedAtMs: start.askedAtMs,
            offsetMinutes: start.offsetMinutes,
        });
    }

    /** Unexpired entry without the scope/offset checks `get` applies. */
    getFresh(cacheKey: string, now: number): CachedProgram | undefined {
        const cached = this.programs.get(cacheKey);
        return cached && isSameMinute(cached.askedAtMs, now)
            ? cached
            : undefined;
    }

    /** The cached answer, an in-flight one, else one started from `fetch`. */
    getOrFetch(
        cacheKey: string,
        fetchProgram: () => Observable<EpgProgram | null>
    ): Observable<EpgProgram | null> {
        const cached = this.get(cacheKey);
        if (cached) {
            return of(cached.program);
        }

        const existingRequest = this.inFlight.get(cacheKey);
        if (existingRequest) {
            return existingRequest;
        }

        const start = this.startLookup();
        const request$ = fetchProgram().pipe(
            this.guard<EpgProgram | null>(),
            tap((program) => this.set(cacheKey, program, start)),
            finalize(() => {
                if (this.inFlight.get(cacheKey) === request$)
                    this.inFlight.delete(cacheKey);
            }),
            shareReplay({ bufferSize: 1, refCount: false })
        );
        this.inFlight.set(cacheKey, request$);
        return request$;
    }

    batchInFlight(
        batchCacheKey: string
    ): Observable<Map<string, EpgProgram | null>> | undefined {
        return this.inFlightBatches.get(batchCacheKey);
    }

    registerBatch(
        batchCacheKey: string,
        request$: Observable<Map<string, EpgProgram | null>>
    ): void {
        this.inFlightBatches.set(batchCacheKey, request$);
    }

    /** Only the request that owns the slot may release it. */
    releaseBatch(
        batchCacheKey: string,
        request$: Observable<Map<string, EpgProgram | null>>
    ): void {
        if (this.inFlightBatches.get(batchCacheKey) === request$) {
            this.inFlightBatches.delete(batchCacheKey);
        }
    }

    clear(): void {
        this.clears++;
        this.programs.clear();
        this.inFlight.clear();
        this.inFlightBatches.clear();
    }
}
