import { TmdbApiClient } from './tmdb-api-client';
import { readTmdbAiring, TmdbAiring } from './tmdb-airing';
import { TmdbClientCache, TmdbClientRuntime } from './tmdb-client-contracts';

/**
 * How long a show's next episode is kept. The full details stay cached
 * thirty days (`TMDB_DETAILS_CACHE_TTL_MS`) and also feed the dashboard
 * rails, so they cannot follow a show on air; this light answer is asked
 * again after six hours, as the old Aurora did (`agendaSerie`).
 */
export const TMDB_AIRING_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

/** How many shows' answers one session keeps in memory (C145 d2). */
export const TMDB_AIRING_RECENT = 200;

interface Recent {
    /** Stale from then on; while still asked, never. */
    until: number;
    airing: Promise<TmdbAiring | null>;
    /** The answer, once it is here. */
    settled?: { value: TmdbAiring | null };
}

/** Idea 9: a show's next episode and country, for the open series sheet. */
export class TmdbAiringClient {
    /**
     * This session's answers, by language and show, until they turn stale
     * (C145 d2): a sheet opened after its card was hovered reads neither
     * TMDB nor the disk again, and one opened while the hover still asks
     * shares that request instead of sending its own.
     */
    private readonly recent = new Map<string, Recent>();

    constructor(
        private readonly runtime: TmdbClientRuntime,
        private readonly api: TmdbApiClient,
        private readonly cache: TmdbClientCache,
        private readonly report: (message: string) => void = () => undefined
    ) {}

    /**
     * `null` when TMDB is off, the id is not one, or nothing could be read
     * — the sheet then shows no line. A stale answer outlives a failed
     * request: a known day is better than none.
     */
    async getAiring(
        tmdbId: number | null | undefined
    ): Promise<TmdbAiring | null> {
        if (
            !this.runtime.isEnabled() ||
            typeof tmdbId !== 'number' ||
            !Number.isInteger(tmdbId) ||
            tmdbId <= 0
        ) {
            return null;
        }
        const language = this.runtime.language();
        const key = `${language}|${tmdbId}`;
        const known = this.recent.get(key);
        if (known && known.until > Date.now()) return known.airing;
        const asked = {
            until: Number.POSITIVE_INFINITY,
        } as Recent;
        asked.airing = this.read(tmdbId, language).then(({ airing, until }) => {
            if (until !== null) {
                asked.until = until;
                asked.settled = { value: airing };
            } else if (this.recent.get(key) === asked) this.recent.delete(key);
            return airing;
        });
        this.recent.delete(key);
        this.recent.set(key, asked);
        if (this.recent.size > TMDB_AIRING_RECENT) {
            const oldest = this.recent.keys().next().value;
            if (oldest !== undefined) this.recent.delete(oldest);
        }
        return asked.airing;
    }

    /**
     * The answer this session holds already and still fresh, at once — the
     * sheet draws its line in its first frame (C145 d2); `undefined`: none
     * yet, ask `getAiring`.
     */
    peek(tmdbId: number | null | undefined): TmdbAiring | null | undefined {
        if (!this.runtime.isEnabled() || typeof tmdbId !== 'number')
            return undefined;
        const known = this.recent.get(`${this.runtime.language()}|${tmdbId}`);
        return known?.settled && known.until > Date.now()
            ? known.settled.value
            : undefined;
    }

    /** The TMDB cache was cleared: every show is asked afresh. */
    forget(): void {
        this.recent.clear();
    }

    /** The answer, and when it turns stale — `null`: ask again next time. */
    private async read(
        tmdbId: number,
        language: string
    ): Promise<{ airing: TmdbAiring | null; until: number | null }> {
        const lookupKey = `airing:${tmdbId}`;
        const cached = await this.cache
            .get('tv', lookupKey, language)
            .catch(() => null);
        const kept = parseAiring(cached?.payload);
        if (kept && this.cache.isFresh(cached, TMDB_AIRING_CACHE_TTL_MS)) {
            // Stale when the disk's copy is, not six hours from now.
            const at = Date.parse(cached?.fetchedAt ?? '');
            return {
                airing: kept,
                until: Number.isFinite(at)
                    ? at + TMDB_AIRING_CACHE_TTL_MS
                    : null,
            };
        }
        try {
            const airing = readTmdbAiring(
                await this.api.getTvAiring(
                    tmdbId,
                    language,
                    this.runtime.apiKey()
                )
            );
            await this.cache
                .set({
                    mediaType: 'tv',
                    lookupKey,
                    language,
                    tmdbId,
                    payload: JSON.stringify(airing),
                })
                .catch(() => undefined);
            return {
                airing,
                until: Date.now() + TMDB_AIRING_CACHE_TTL_MS,
            };
        } catch {
            this.report('TMDB airing lookup failed.');
            return { airing: kept, until: null };
        }
    }
}

function parseAiring(payload: string | null | undefined): TmdbAiring | null {
    if (!payload) return null;
    try {
        const value = JSON.parse(payload) as Partial<TmdbAiring> | null;
        return value && 'next' in value && 'country' in value
            ? { next: value.next ?? null, country: value.country ?? null }
            : null;
    } catch {
        return null;
    }
}
