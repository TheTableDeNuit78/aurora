import { loadTmdbMatcher } from './tmdb-matcher-loader';
import { loadTmdbNamesakes } from './tmdb-namesakes-loader';
import {
    releaseTagYear,
    TmdbCacheEntry,
    TmdbMediaType,
} from '@iptvnator/shared/interfaces';
import { TmdbApiClient } from './tmdb-api-client';
import {
    keepTmdbRow,
    TmdbClientCache,
    TmdbClientRuntime,
} from './tmdb-client-contracts';
import {
    TMDB_MATCH_CACHE_TTL_MS,
    TMDB_NEGATIVE_MATCH_CACHE_TTL_MS,
    tmdbSearchLanguagesForTitle,
} from './tmdb-config';
import type { SearchTitleVariant } from './tmdb-matcher';
import type { NamesakeDetailsLookup } from './tmdb-namesakes';
import { TmdbEnrichmentQuery, TmdbSearchResult } from './tmdb.types';

/**
 * "This id is wrong" verdicts are about the provider's data, not about a
 * translation, so they are cached under one language-independent row.
 */
const BAD_ID_CACHE_LANGUAGE = 'any';

/**
 * C204 c: how one provider's sheet parts the namesakes a search leaves
 * tied. `keySuffix` names every fact that may part them, so a parted
 * verdict is only ever shared by sheets stating the same facts. `settled`
 * is false when a namesake's TMDB file failed to load: that verdict stands
 * for this opening but is not kept, as a failed detail fetch caches nothing.
 */
interface NamesakeParting {
    keySuffix: string;
    part(
        results: TmdbSearchResult[],
        wanted: { title: string; year: number | null },
        mediaType: TmdbMediaType
    ): Promise<{ pick: TmdbSearchResult | null; settled: boolean }>;
}

/**
 * C204 c (Hugo, 29 Nov 2026 at 18:48: « c, puis d »): what the provider's
 * sheet and list poster state that could part namesakes. Null when they
 * state nothing — the search then runs exactly as without them.
 */
async function namesakeParting(
    query: TmdbEnrichmentQuery,
    detailsOf: NamesakeDetailsLookup
): Promise<NamesakeParting | null> {
    const [namesakes, { tmdbPosterFile }] = await Promise.all([
        loadTmdbNamesakes(),
        loadTmdbMatcher(),
    ]);
    const facts = namesakes.providerSheetFacts(query.providerSheet);
    // Provider data: never trust the type of what it handed over.
    const poster =
        typeof query.providerPoster === 'string' ? query.providerPoster : null;
    const listPoster = tmdbPosterFile(poster);
    if (
        facts.tmdbId === null &&
        facts.directors.length === 0 &&
        facts.durationSecs === null &&
        facts.posterFile === null &&
        listPoster === null
    ) {
        return null;
    }
    const stated = [
        facts.tmdbId,
        facts.directors,
        facts.durationSecs,
        facts.posterFile,
        listPoster,
    ];
    return {
        keySuffix: `|sheet:${JSON.stringify(stated)}`,
        part: async (results, wanted, mediaType) => {
            const tied = namesakes.tiedNamesakes(results, wanted, mediaType);
            // Only a tie is parted: one or no candidate is the matcher's
            // own verdict, and « plutôt rien qu'un faux ».
            if (tied.length < 2) {
                return { pick: null, settled: true };
            }
            let settled = true;
            const lookup: NamesakeDetailsLookup = (tmdbId) =>
                Promise.resolve()
                    .then(() => detailsOf(tmdbId))
                    .catch((error: unknown) => {
                        settled = false;
                        throw error;
                    });
            const pick = await namesakes.partNamesakes(
                tied,
                facts,
                lookup,
                poster
            );
            return { pick, settled };
        },
    };
}

/** The id a cached search verdict names; null for a miss or no row. */
function verdictId(entry: TmdbCacheEntry | null): number | null {
    return entry?.tmdbId ?? null;
}

/**
 * The sheet's own row: the search key with the sheet's facts set before its
 * version tag (`…|year:2026|sheet:[…]|v5`), so the cleanup that one day
 * drops a retired version (`lookup_key LIKE 'title:%|year:%|v5'`, see
 * `LEGACY_TMDB_SEARCH_CACHE_CLEANUPS`) drops these rows with it.
 */
function sheetLookupKey(lookupKey: string, keySuffix: string): string {
    const version = /\|v\d+$/.exec(lookupKey);
    return version
        ? lookupKey.slice(0, version.index) + keySuffix + version[0]
        : lookupKey + keySuffix;
}

/** SONDE, jetable. */
const say = (what: string): void => {
    const page = globalThis as unknown as { auroraSonde?: string[] };
    page.auroraSonde = [
        ...(page.auroraSonde ?? []),
        `${Date.now()} app : ${what}`,
    ];
};

/**
 * Resolves a provider item to a TMDB id: the confidence-gated title search
 * plus the negative cache for provider-supplied ids we have proven wrong.
 * Extracted from the enrichment orchestrator so both concerns stay
 * testable and the facade keeps its size in check.
 */
export class TmdbIdResolver {
    constructor(
        private readonly runtime: TmdbClientRuntime,
        private readonly api: TmdbApiClient,
        private readonly cache: TmdbClientCache
    ) {}

    /**
     * Resolve a title/year to a TMDB id via /search with the confidence
     * gate. Every attempted variant is cached under its own key — hits for
     * 30 days, misses for 7 — because a verdict belongs to the search that
     * produced it, not to the item that asked: two items sharing an
     * original title but not a display title walk different variant lists,
     * and a row keyed on the first variant alone would hand the second item
     * the first one's answer, or its cached miss.
     *
     * C204 c: with `detailsOf` (TMDB's file of one namesake) and a query
     * carrying the provider's sheet or list poster, a tie is parted in
     * Hugo's order — the sheet, then the poster, else nothing — under a key
     * of its own; the simple key keeps the plain search's verdict.
     *
     * 3R-AUSSI-EN-FRANCAIS-TITRE-TMDB: once every variant missed, a title
     * labelled in another language is searched in it too, as its card is
     * (« DE - Gipfel der Götter »: « Le Sommet des dieux »).
     */
    async resolveBySearch(
        mediaType: TmdbMediaType,
        query: TmdbEnrichmentQuery,
        detailsOf?: NamesakeDetailsLookup
    ): Promise<number | null> {
        // Try the original title, the display title, then language-prefix-
        // stripped fallbacks; the first confident match wins.
        const { buildSearchTitleVariants } = await loadTmdbMatcher();
        const variants = buildSearchTitleVariants(
            query.title,
            query.originalTitle
        );
        // S2-17: the provider's release tag (« (2020) »), never a year of the
        // name (« Wonder Woman 1984 »), which no candidate's date admits.
        const year = query.year ?? releaseTagYear(query.title);
        const parting = detailsOf
            ? await namesakeParting(query, detailsOf)
            : null;

        for (const variant of variants) {
            const resolved = await this.resolveVariant(
                mediaType,
                variant,
                year,
                parting
            );
            if (resolved !== null) {
                return resolved;
            }
        }

        const { titleLanguagesAbroad } =
            await import('./tmdb-card-title-abroad');
        const abroad = titleLanguagesAbroad(
            query.matchIdentity?.title ?? query.title
        );
        for (const variant of abroad ? variants : []) {
            const resolved = await this.resolveVariant(
                mediaType,
                variant,
                year,
                parting,
                abroad
            );
            if (resolved !== null) {
                return resolved;
            }
        }
        return null;
    }

    /** One variant's cached or freshly searched verdict; null on a miss. */
    private async resolveVariant(
        mediaType: TmdbMediaType,
        variant: SearchTitleVariant,
        year: number | null,
        parting: NamesakeParting | null,
        abroad: readonly string[] | null = null
    ): Promise<number | null> {
        const usual = tmdbSearchLanguagesForTitle(
            variant.normalized,
            this.runtime.appLanguage()
        );
        const languages = abroad
            ? abroad.filter((language) => !usual.includes(language))
            : usual;
        for (const language of languages) {
            const resolved = await this.resolveVariantInLanguage(
                mediaType,
                variant,
                year,
                language,
                parting
            );
            if (resolved !== null) {
                return resolved;
            }
        }
        return null;
    }

    /** Cache each language independently, including confirmed misses. */
    private async resolveVariantInLanguage(
        mediaType: TmdbMediaType,
        variant: SearchTitleVariant,
        year: number | null,
        language: string,
        parting: NamesakeParting | null
    ): Promise<number | null> {
        const { buildSearchLookupKey, pickConfidentMatch } =
            await loadTmdbMatcher();
        const lookupKey = buildSearchLookupKey(variant.query, year);

        const cached = await this.cache.get(mediaType, lookupKey, language);
        // C204 c: a fresh miss may be a tie this sheet can part — it only
        // ends the search when there is no sheet to try.
        if (
            this.isFreshVerdict(cached) &&
            (parting === null || verdictId(cached) !== null)
        ) {
            say(`« ${lookupKey} » ${language} : déjà su, ${verdictId(cached)}`);
            return verdictId(cached);
        }
        // The sheet's verdict lives under its own key, never the simple one.
        const sheetKey = parting
            ? sheetLookupKey(lookupKey, parting.keySuffix)
            : null;
        if (sheetKey !== null) {
            const kept = await this.cache.get(mediaType, sheetKey, language);
            if (this.isFreshVerdict(kept)) {
                return verdictId(kept);
            }
        }

        // Search by title only: TMDB's year params filter strictly; the
        // ±1/season tolerance lives in pickConfidentMatch instead. The wire
        // query is the provider's own spelling (`variant.query`), never the
        // folded comparison key: TMDB does not fold Cyrillic "й" the way
        // the key does, and a folded query finds nothing.
        const results =
            mediaType === 'movie'
                ? await this.api.searchMovie(
                      variant.query,
                      null,
                      language,
                      this.runtime.apiKey()
                  )
                : await this.api.searchTv(
                      variant.query,
                      null,
                      language,
                      this.runtime.apiKey()
                  );

        const wanted = { title: variant.normalized, year };
        const match = pickConfidentMatch(results, wanted, mediaType);
        say(
            `« ${lookupKey} » ${language} : ${results.length} trouvé(s), ${JSON.stringify(results[0] ?? null).slice(0, 130)}, pris ${match?.id ?? 'aucun'}`
        );

        keepTmdbRow(this.cache, {
            mediaType,
            lookupKey,
            language,
            tmdbId: match?.id ?? null,
            payload: null,
        });
        if (match || parting === null || sheetKey === null) {
            return match?.id ?? null;
        }

        const { pick, settled } = await parting.part(
            results,
            wanted,
            mediaType
        );
        if (settled) {
            keepTmdbRow(this.cache, {
                mediaType,
                lookupKey: sheetKey,
                language,
                tmdbId: pick?.id ?? null,
                payload: null,
            });
        }
        return pick?.id ?? null;
    }

    /** A verdict still trusted: a hit for 30 days, a miss for 7. */
    private isFreshVerdict(entry: TmdbCacheEntry | null): boolean {
        return this.cache.isFresh(
            entry,
            verdictId(entry) !== null
                ? TMDB_MATCH_CACHE_TTL_MS
                : TMDB_NEGATIVE_MATCH_CACHE_TTL_MS
        );
    }

    /**
     * True when this id is known NOT TO EXIST on TMDB. Without this a dead
     * id costs one wasted 404 on every single detail open, forever —
     * failed detail fetches cache nothing.
     *
     * The verdict is deliberately about the ID, not about the item that
     * supplied it: the row is keyed by id alone and shared across
     * playlists, so only "TMDB returned 404 for this id" may be recorded
     * here. A per-item mismatch is never cached — see
     * `TmdbEnrichmentService.detailsForProviderId`.
     */
    async isKnownBadProviderId(
        mediaType: TmdbMediaType,
        tmdbId: number
    ): Promise<boolean> {
        const { buildBadProviderIdLookupKey } = await loadTmdbMatcher();
        const cached = await this.cache.get(
            mediaType,
            buildBadProviderIdLookupKey(tmdbId),
            BAD_ID_CACHE_LANGUAGE
        );
        return this.cache.isFresh(cached, TMDB_NEGATIVE_MATCH_CACHE_TTL_MS);
    }

    async rememberBadProviderId(
        mediaType: TmdbMediaType,
        tmdbId: number
    ): Promise<void> {
        const { buildBadProviderIdLookupKey } = await loadTmdbMatcher();
        keepTmdbRow(this.cache, {
            mediaType,
            lookupKey: buildBadProviderIdLookupKey(tmdbId),
            language: BAD_ID_CACHE_LANGUAGE,
            tmdbId: null,
            payload: null,
        });
    }
}
