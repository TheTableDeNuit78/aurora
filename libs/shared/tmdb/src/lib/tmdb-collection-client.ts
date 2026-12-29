import { TmdbApiClient } from './tmdb-api-client';
import { TmdbAskedAhead } from './tmdb-asked-ahead';
import {
    keepTmdbRow,
    TmdbClientCache,
    TmdbClientRuntime,
} from './tmdb-client-contracts';
import { readTmdbCollection, TmdbCollection } from './tmdb-collection';
import type { TmdbCollectionRef } from './tmdb.types';

/**
 * How long a saga is kept: seven days, as the old Aurora kept it
 * (`TMDB_TTL`, src/main/tmdb/client.ts:13) — a saga changes when a film is
 * announced, rarely more often.
 */
export const TMDB_COLLECTION_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** The sagas asked ahead and not taken yet, kept at most. */
const SAGAS_AHEAD_KEPT = 5;

/** Idea 20: the saga of the open film, for its sheet. */
export class TmdbCollectionClient {
    /** The sagas asked ahead, each taken once by `getCollection`. */
    private readonly ahead = new TmdbAskedAhead<TmdbCollection>(
        SAGAS_AHEAD_KEPT
    );

    constructor(
        private readonly runtime: TmdbClientRuntime,
        private readonly api: TmdbApiClient,
        private readonly cache: TmdbClientCache,
        private readonly report: (message: string) => void = () => undefined
    ) {}

    /**
     * 5-FICHES-SAGA-AVANT-LE-CLIC-F4: a film's saga asked before the click
     * that opens its sheet. The next `getCollection` takes this answer, on
     * its way or here; one that failed is forgotten.
     */
    askAhead(ref: TmdbCollectionRef | null | undefined): void {
        const id = this.idToAsk(ref);
        if (id === null) return;
        const language = this.runtime.language();
        this.ahead.ask(`${id}|${language}`, () =>
            this.readCollection(id, language, ref?.name)
        );
    }

    /**
     * `null` when TMDB is off, the film is in no saga, or nothing could be
     * read — the sheet then shows no saga. A stale answer outlives a failed
     * request, and a failure is never kept as « no saga ».
     */
    async getCollection(
        ref: TmdbCollectionRef | null | undefined
    ): Promise<TmdbCollection | null> {
        const id = this.idToAsk(ref);
        if (id === null) return null;
        const language = this.runtime.language();
        const ahead = this.ahead.take(`${id}|${language}`);
        // One taken on its way that fails is asked again, as for a person.
        return (await ahead) ?? this.readCollection(id, language, ref?.name);
    }

    private idToAsk(ref: TmdbCollectionRef | null | undefined): number | null {
        const id = ref?.id;
        return this.runtime.isEnabled() &&
            typeof id === 'number' &&
            Number.isInteger(id) &&
            id > 0
            ? id
            : null;
    }

    private async readCollection(
        id: number,
        language: string,
        name: string | undefined
    ): Promise<TmdbCollection | null> {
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
                name
            );
            keepTmdbRow(this.cache, {
                mediaType: 'movie',
                lookupKey,
                language,
                tmdbId: id,
                payload: JSON.stringify(collection),
            });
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
