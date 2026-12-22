import { loadTmdbMatcher } from './tmdb-matcher-loader';
import { TmdbApiClient } from './tmdb-api-client';
import {
    keepTmdbRow,
    TmdbClientCache,
    TmdbClientRuntime,
} from './tmdb-client-contracts';
import { TMDB_DETAILS_CACHE_TTL_MS } from './tmdb-config';
import {
    fillSeasonFromFallback,
    seasonNeedsTextFallback,
} from './tmdb-language-fallback';
import { TmdbDetails, TmdbSeasonDetails } from './tmdb.types';

/** The seasons asked ahead and not taken yet, kept at most. */
const SEASONS_AHEAD_KEPT = 10;

function aheadKey(tmdbId: number, seasonNumber: number, language: string) {
    return `${tmdbId}|${seasonNumber}|${language}`;
}

/** Lazy, language-scoped season metadata; failures never discard provider episodes. */
export class TmdbSeasonClient {
    /** The seasons asked ahead, each taken once by `getSeason`. */
    private readonly ahead = new Map<
        string,
        Promise<TmdbSeasonDetails | null>
    >();
    /** The seasons being read or asked now, shared by whoever asks. */
    private readonly going = new Map<
        string,
        Promise<TmdbSeasonDetails | null>
    >();

    constructor(
        private readonly runtime: TmdbClientRuntime,
        private readonly api: TmdbApiClient,
        private readonly cache: TmdbClientCache,
        private readonly report: (message: string) => void = () => undefined
    ) {}

    /**
     * 5-FICHES-F4: a season asked beside its show, not after it. The next
     * `getSeason` of it takes this answer, on its way or here; one that failed
     * before is forgotten, so that call asks again as it always did. The text
     * its language lacks is filled by `getSeason`, once the show is known.
     */
    askAhead(tmdbId: number, seasonNumber: number): void {
        if (!this.runtime.isEnabled()) return;
        const language = this.runtime.language();
        const key = aheadKey(tmdbId, seasonNumber, language);
        if (this.ahead.has(key)) return;
        const asked = this.fetchSeason(tmdbId, seasonNumber, language);
        this.ahead.set(key, asked);
        void asked.then((season) => {
            if (!season && this.ahead.get(key) === asked)
                this.ahead.delete(key);
        });
        if (this.ahead.size <= SEASONS_AHEAD_KEPT) return;
        const oldest = this.ahead.keys().next().value;
        if (oldest !== undefined) this.ahead.delete(oldest);
    }

    async getSeason(
        tmdbId: number,
        seasonNumber: number
    ): Promise<TmdbSeasonDetails | null> {
        if (!this.runtime.isEnabled()) return null;
        const key = aheadKey(tmdbId, seasonNumber, this.runtime.language());
        const ahead = this.ahead.get(key);
        this.ahead.delete(key);
        const season = await (ahead ??
            this.fetchSeason(tmdbId, seasonNumber, this.runtime.language()));
        if (!season || !seasonNeedsTextFallback(season)) return season;
        try {
            const { buildDetailsLookupKey } = await loadTmdbMatcher();
            const cached = await this.cache.get(
                'tv',
                buildDetailsLookupKey(tmdbId),
                this.runtime.language()
            );
            const details = cached?.payload
                ? (JSON.parse(cached.payload) as TmdbDetails)
                : null;
            const language = details?.original_language?.trim();
            if (
                !language ||
                this.runtime
                    .language()
                    .toLowerCase()
                    .startsWith(language.toLowerCase())
            )
                return season;
            return fillSeasonFromFallback(
                season,
                await this.fetchSeason(tmdbId, seasonNumber, language)
            );
        } catch {
            return season;
        }
    }

    /**
     * 5-FICHES-SAISON-CHOISIE-AVANT-LE-CLIC-F4: a season chosen while its
     * hover still asks for it takes that answer, never a second request.
     */
    private fetchSeason(
        tmdbId: number,
        seasonNumber: number,
        language: string
    ): Promise<TmdbSeasonDetails | null> {
        const key = aheadKey(tmdbId, seasonNumber, language);
        const going = this.going.get(key);
        if (going) return going;
        const asked = this.readSeason(tmdbId, seasonNumber, language).finally(
            () => this.going.delete(key)
        );
        this.going.set(key, asked);
        return asked;
    }

    private async readSeason(
        tmdbId: number,
        seasonNumber: number,
        language: string
    ): Promise<TmdbSeasonDetails | null> {
        try {
            const lookupKey = `id:${tmdbId}|season:${seasonNumber}`;
            const cached = await this.cache.get('tv', lookupKey, language);
            if (
                this.cache.isFresh(cached, TMDB_DETAILS_CACHE_TTL_MS) &&
                cached?.payload
            ) {
                try {
                    return JSON.parse(cached.payload) as TmdbSeasonDetails;
                } catch {
                    /* Refetch corrupt rows. */
                }
            }
            const season = await this.api.getSeasonDetails(
                tmdbId,
                seasonNumber,
                language,
                this.runtime.apiKey()
            );
            keepTmdbRow(this.cache, {
                mediaType: 'tv',
                lookupKey,
                language,
                tmdbId,
                payload: JSON.stringify(season),
            });
            return season;
        } catch {
            this.report('TMDB season enrichment failed.');
            return null;
        }
    }
}
