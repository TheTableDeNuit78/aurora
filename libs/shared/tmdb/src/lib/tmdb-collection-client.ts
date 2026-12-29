import { TmdbApiClient } from './tmdb-api-client';
import { TmdbClientCache, TmdbClientRuntime } from './tmdb-client-contracts';
import { readTmdbCollection, TmdbCollection } from './tmdb-collection';
import type { TmdbCollectionRef } from './tmdb.types';

/**
 * How long a saga is kept: seven days, as the old Aurora kept it
 * (`TMDB_TTL`, src/main/tmdb/client.ts:13) — a saga changes when a film is
 * announced, rarely more often.
 */
export const TMDB_COLLECTION_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Idea 20: the saga of the open film, for its sheet. */
export class TmdbCollectionClient {
    constructor(
        private readonly runtime: TmdbClientRuntime,
        private readonly api: TmdbApiClient,
        private readonly cache: TmdbClientCache,
        private readonly report: (message: string) => void = () => undefined
    ) {}

    /**
     * `null` when TMDB is off, the film is in no saga, or nothing could be
     * read — the sheet then shows no saga. A stale answer outlives a failed
     * request, and a failure is never kept as « no saga ».
     */
    async getCollection(
        ref: TmdbCollectionRef | null | undefined
    ): Promise<TmdbCollection | null> {
        const id = ref?.id;
        if (
            !this.runtime.isEnabled() ||
            typeof id !== 'number' ||
            !Number.isInteger(id) ||
            id <= 0
        ) {
            return null;
        }
        const language = this.runtime.language();
        const lookupKey = `collection:${id}`;
        const cached = await this.cache
            .get('movie', lookupKey, language)
            .catch(() => null);
        const kept = parseCollection(cached?.payload, id);
        if (kept && this.cache.isFresh(cached, TMDB_COLLECTION_CACHE_TTL_MS)) {
            return kept;
        }
        try {
            const collection = readTmdbCollection(
                await this.api.getCollection(
                    id,
                    language,
                    this.runtime.apiKey()
                ),
                ref?.name
            );
            await this.cache
                .set({
                    mediaType: 'movie',
                    lookupKey,
                    language,
                    tmdbId: id,
                    payload: JSON.stringify(collection),
                })
                .catch(() => undefined);
            return collection;
        } catch {
            this.report('TMDB collection lookup failed.');
            return kept;
        }
    }
}

function parseCollection(
    payload: string | null | undefined,
    id: number
): TmdbCollection | null {
    if (!payload) return null;
    try {
        const value = JSON.parse(payload) as Partial<TmdbCollection> | null;
        return value && value.id === id && Array.isArray(value.parts)
            ? { id, name: value.name ?? null, parts: value.parts }
            : null;
    } catch {
        return null;
    }
}
