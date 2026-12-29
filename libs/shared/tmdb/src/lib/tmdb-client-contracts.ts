import {
    TmdbCacheEntry,
    TmdbCacheMediaType,
} from '@iptvnator/shared/interfaces';

/** Host-owned settings and storage; the metadata client has no framework/runtime dependency. */
export interface TmdbClientRuntime {
    isEnabled(): boolean;
    apiKey(): string;
    language(): string;
    appLanguage(): string;
}
export interface TmdbClientCache {
    get(
        type: TmdbCacheMediaType,
        key: string,
        language: string
    ): Promise<TmdbCacheEntry | null>;
    set(entry: TmdbCacheEntry): Promise<void>;
    isFresh(entry: TmdbCacheEntry | null, ttl: number): boolean;
}

/**
 * 5-FICHES-TMDB-SANS-ATTENDRE-LA-BASE-F4: TMDB's answer is shown as soon as it
 * is here, its row written behind it. A base busy with an import or a search
 * held the answer back as long, and a write it refused lost the answer. The
 * host's `get` gives back a row it is still writing.
 */
export function keepTmdbRow(
    cache: TmdbClientCache,
    entry: TmdbCacheEntry
): void {
    void Promise.resolve(cache.set(entry)).catch(() => undefined);
}
