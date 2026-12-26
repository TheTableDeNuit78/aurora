import { loadTmdbMatcher } from './tmdb-matcher-loader';
import {
    CARD_TITLE_LOOKUP_PREFIX,
    TmdbMediaType,
} from '@iptvnator/shared/interfaces';
import { TmdbApiClient, isTmdbNotFound } from './tmdb-api-client';
import {
    keepTmdbRow,
    TmdbClientCache,
    TmdbClientRuntime,
} from './tmdb-client-contracts';
import { trimDetailsForCache } from './tmdb-cache-payload';
import { TMDB_DETAILS_CACHE_TTL_MS } from './tmdb-config';

import { TmdbIdResolver } from './tmdb-id-resolver';
import {
    detailsFallbackLanguage,
    fillDetailsFromFallback,
} from './tmdb-language-fallback';
import type { NamesakeDetails } from './tmdb-namesakes';
import {
    TmdbDetails,
    TmdbEnrichmentQuery,
    TmdbMovieDetails,
    TmdbTvDetails,
} from './tmdb.types';

const CLASSIFICATION_UPGRADE_RETRY_MS = 5 * 60 * 1000;
const CLASSIFICATION_RETRY_LIMIT = 300;

/** SONDE, jetable. */
const say = (what: string): void => {
    const page = globalThis as unknown as { auroraSonde?: string[] };
    page.auroraSonde = [
        ...(page.auroraSonde ?? []),
        `${Date.now()} app : ${what}`,
    ];
};

export class TmdbMetadataClient {
    private readonly classificationRetryAfter = new Map<string, number>();
    /** The detail pages being read or asked now, shared by whoever asks. */
    private readonly pagesAsked = new Map<
        string,
        Promise<TmdbDetails | null>
    >();

    constructor(
        private readonly runtime: TmdbClientRuntime,
        private readonly api: TmdbApiClient,
        private readonly cache: TmdbClientCache,
        private readonly idResolver: TmdbIdResolver,
        private readonly report: (message: string) => void = () => undefined
    ) {}
    isEnabled(): boolean {
        return this.runtime.isEnabled();
    }

    /**
     * Effective TMDB language ("en-US"). Exposed so consumers that cache
     * derived results (e.g. the dashboard recommendations rail) can key
     * them by the language the payloads were localized in.
     */
    language(): string {
        return this.runtime.language();
    }

    async enrichMovie(
        query: TmdbEnrichmentQuery
    ): Promise<TmdbMovieDetails | null> {
        return (await this.enrich('movie', query)) as TmdbMovieDetails | null;
    }

    async enrichTv(query: TmdbEnrichmentQuery): Promise<TmdbTvDetails | null> {
        return (await this.enrich('tv', query)) as TmdbTvDetails | null;
    }

    /** A user-selected identity bypasses title matching, while retaining opt-in and caching. */
    async getDetailsForMatch(
        mediaType: TmdbMediaType,
        tmdbId: number
    ): Promise<TmdbDetails | null> {
        if (!this.isEnabled() || !Number.isInteger(tmdbId) || tmdbId <= 0)
            return null;
        try {
            return await this.getDetails(mediaType, tmdbId);
        } catch {
            this.report(`TMDB ${mediaType} manual match unavailable.`);
            return null;
        }
    }

    private async enrich(
        mediaType: TmdbMediaType,
        query: TmdbEnrichmentQuery
    ): Promise<TmdbDetails | null> {
        if (!this.isEnabled()) {
            return null;
        }

        try {
            const { parseProviderTmdbId } = await loadTmdbMatcher();
            const providerId = parseProviderTmdbId(query.tmdbId);
            if (
                providerId !== null &&
                !(await this.idResolver.isKnownBadProviderId(
                    mediaType,
                    providerId
                ))
            ) {
                const details = await this.detailsForProviderId(
                    mediaType,
                    providerId,
                    query
                );
                if (details) {
                    return details;
                }
            }

            const own = this.providerShow(mediaType, query);
            let sure = false;
            const searched = this.searched(mediaType, query, () => sure);
            // Its failure counts only once the sheet waits for it, below.
            searched.catch(() => undefined);
            const show = await own;
            sure = show !== null;
            return show ?? (await searched);
        } catch (error) {
            say(
                `TMDB a raté pour « ${query.title} » : ${String(error).slice(0, 200)}`
            );
            this.report(`TMDB ${mediaType} enrichment failed.`);
            return null;
        }
    }

    /** The title search, then its page: neither once the show is `sure`. */
    private async searched(
        mediaType: TmdbMediaType,
        query: TmdbEnrichmentQuery,
        sure: () => boolean
    ): Promise<TmdbDetails | null> {
        const searchedId = await this.searchId(mediaType, query);
        say(`« ${query.title} » : numéro ${searchedId}`);
        if (searchedId === null || sure()) return null;
        if (mediaType === 'tv') query.onShowMatched?.(searchedId);
        return this.getDetails(mediaType, searchedId);
    }

    /**
     * 5-FICHE-SERIE-TMDB-CHERCHE-APRES-LE-FOURNISSEUR-F6: the show whose
     * number the provider's sheet gives, its page (and its season) asked
     * beside the search instead of after it. Shown only when that page bears
     * the very name and year asked; else `null`, and the search alone says.
     */
    private async providerShow(
        mediaType: TmdbMediaType,
        query: TmdbEnrichmentQuery
    ): Promise<TmdbDetails | null> {
        if (mediaType !== 'tv' || !query.providerShowId) return null;
        const { isShowAsked, parseProviderTmdbId } = await loadTmdbMatcher();
        const id = parseProviderTmdbId(query.providerShowId);
        if (id === null) return null;
        try {
            if (await this.idResolver.isKnownBadProviderId('tv', id))
                return null;
            query.onShowMatched?.(id);
            const page = await this.getDetails('tv', id);
            return page && isShowAsked(page, query) ? page : null;
        } catch (error) {
            // A dead number is not asked again; any other failure is the
            // moment's, and the search says it if it fails too.
            if (isTmdbNotFound(error))
                await this.idResolver
                    .rememberBadProviderId('tv', id)
                    .catch(() => undefined);
            return null;
        }
    }

    /**
     * Details for a provider-supplied `tmdb_id`, or `null` when the id is
     * unusable and the caller should fall back to the title search.
     *
     * Providers ship broken ids. A dead one used to short-circuit the
     * search and leave the item permanently unenriched; a stale-but-valid
     * one silently rendered another title's plot and cast. Both cases now
     * defer to the (confidence-gated) search — but only on evidence the id
     * is wrong, and only when the search actually produces something, so a
     * localized or stylized title never costs the user their metadata.
     */
    private async detailsForProviderId(
        mediaType: TmdbMediaType,
        providerId: number,
        query: TmdbEnrichmentQuery
    ): Promise<TmdbDetails | null> {
        const { assessProviderId } = await loadTmdbMatcher();
        let details: TmdbDetails | null;
        try {
            details = await this.getDetails(mediaType, providerId);
        } catch (error) {
            // Only a 404 proves the id is dead. Auth, rate-limit, 5xx and
            // offline failures are transient — remembering those would
            // disable a perfectly good id until the marker expires.
            if (isTmdbNotFound(error)) {
                await this.idResolver.rememberBadProviderId(
                    mediaType,
                    providerId
                );
                return null;
            }

            // Rethrow instead: `enrich` reads a null here as "try the
            // search", and searching during an outage or a rate limit just
            // adds a request that will fail too — or, worse, succeeds and
            // swaps a strong id for a title match. The id stays good for
            // the next attempt.
            throw error;
        }

        if (
            !details ||
            assessProviderId(details, query, mediaType) !== 'contradicted'
        ) {
            return details;
        }

        // The id resolves to a title whose release year contradicts the
        // provider's — the stale-id signature. Let the search try to beat
        // it; keep these details if it cannot.
        //
        // Deliberately NOT remembered: the id exists and may be correct for
        // a DIFFERENT item. The bad-id cache is keyed by id alone and shared
        // across playlists, so recording a per-item mismatch there would
        // deny the direct lookup to every other item that legitimately uses
        // the same id. The search verdict is cached anyway, so the repeat
        // cost is one details fetch.
        //
        // The search is best-effort here: offline, rate-limited or 5xx must
        // fall back to the details we already have, not discard them. Its
        // own gate needs a year, which this branch guarantees we have, so a
        // result that comes back is corroborated rather than merely named
        // alike.
        const searchedId = await this.searchId(mediaType, query).catch(
            () => null
        );
        if (searchedId === null || searchedId === providerId) {
            return details;
        }

        const searched = await this.getDetails(mediaType, searchedId).catch(
            () => null
        );
        return searched ?? details;
    }

    /**
     * The title search; C204 c: a query carrying the provider's sheet or
     * list poster also hands the resolver TMDB's kept file of each namesake,
     * so a tie can be parted. Without them the call is the one it always was.
     */
    private searchId(
        mediaType: TmdbMediaType,
        query: TmdbEnrichmentQuery
    ): Promise<number | null> {
        void this.askCardMatchAhead(mediaType, query);
        if (query.providerSheet === undefined && !query.providerPoster) {
            return this.idResolver.resolveBySearch(mediaType, query);
        }
        return this.idResolver.resolveBySearch(mediaType, query, (tmdbId) =>
            this.namesakeDetails(mediaType, tmdbId)
        );
    }

    /**
     * 5-FICHES-F4: the page of the number the title's card already has (the
     * French-names pass keeps it), asked beside the search. The search alone
     * decides what the sheet shows: the same number, its page is here or on
     * its way (`fetchDetails`); another, this one is only kept.
     */
    private async askCardMatchAhead(
        mediaType: TmdbMediaType,
        query: TmdbEnrichmentQuery
    ): Promise<void> {
        const title = query.matchIdentity?.title;
        if (!title) return;
        try {
            const card = await this.cache.get(
                mediaType,
                CARD_TITLE_LOOKUP_PREFIX + title,
                this.runtime.language()
            );
            if (!card?.tmdbId) return;
            if (mediaType === 'tv') query.onShowMatched?.(card.tmdbId);
            await this.getDetails(mediaType, card.tmdbId);
        } catch {
            // The search asks it again, and says what fails.
        }
    }

    /**
     * TMDB's file of one namesake (fetched once, then kept like any other
     * detail page) reduced to what parts namesakes: its directors, its
     * runtime. A failure throws; `partNamesakes` counts it as no agreement.
     */
    private async namesakeDetails(
        mediaType: TmdbMediaType,
        tmdbId: number
    ): Promise<NamesakeDetails | null> {
        const details = await this.getDetails(mediaType, tmdbId);
        if (!details) {
            return null;
        }
        const runtime =
            mediaType === 'movie'
                ? (details as TmdbMovieDetails).runtime
                : undefined;
        return {
            directors: (details.credits?.crew ?? [])
                .filter((member) => member.job === 'Director')
                .map((member) => member.name),
            runtimeMinutes: typeof runtime === 'number' ? runtime : null,
        };
    }

    private async getDetails(
        mediaType: TmdbMediaType,
        tmdbId: number
    ): Promise<TmdbDetails | null> {
        const details = await this.fetchDetails(
            mediaType,
            tmdbId,
            this.runtime.language()
        );
        if (!details) {
            return details;
        }

        // TMDB language-filters both text and videos: a Russian-only title
        // has an empty overview AND no trailer in en-US. Retry once in the
        // content's original language and fill only the missing fields.
        const fallbackLanguage = detailsFallbackLanguage(
            details,
            this.runtime.language()
        );
        if (!fallbackLanguage) {
            return details;
        }
        // Best-effort: a failing fallback fetch must never cost the
        // already-fetched primary payload (cast, artwork, trailer, ...)
        try {
            const fallback = await this.fetchDetails(
                mediaType,
                tmdbId,
                fallbackLanguage,
                true
            );
            return fillDetailsFromFallback(details, fallback);
        } catch {
            this.report('TMDB fallback-language fetch failed.');
            return details;
        }
    }

    /** One page read or asked once, however many ask it meanwhile. */
    private fetchDetails(
        mediaType: TmdbMediaType,
        tmdbId: number,
        language: string,
        original = false
    ): Promise<TmdbDetails | null> {
        const key = `${mediaType}|${tmdbId}|${language}`;
        const known = this.pagesAsked.get(key);
        if (known) return known;
        const asked = this.readOrAskDetails(
            mediaType,
            tmdbId,
            language,
            original
        ).finally(() => this.pagesAsked.delete(key));
        this.pagesAsked.set(key, asked);
        return asked;
    }

    private async readOrAskDetails(
        mediaType: TmdbMediaType,
        tmdbId: number,
        language: string,
        original: boolean
    ): Promise<TmdbDetails | null> {
        const { buildDetailsLookupKey } = await loadTmdbMatcher();
        const lookupKey = buildDetailsLookupKey(tmdbId);

        const cached = await this.cache.get(mediaType, lookupKey, language);
        let legacy: TmdbDetails | null = null;
        if (
            this.cache.isFresh(cached, TMDB_DETAILS_CACHE_TTL_MS) &&
            cached?.payload
        ) {
            try {
                const parsed = JSON.parse(cached.payload) as TmdbDetails;
                if (
                    parsed &&
                    typeof parsed === 'object' &&
                    !Array.isArray(parsed)
                ) {
                    // A payload cached before a capability was appended is
                    // upgraded once, in place: the age classification, then
                    // the textless backdrops, the second one since C261
                    // (`withTextlessBackdrop`).
                    const fields = [
                        mediaType === 'movie'
                            ? 'release_dates'
                            : 'content_ratings',
                        'textless_backdrop_path',
                        'textless_backdrop_path_2',
                    ];
                    if (
                        fields.every((field) =>
                            Object.prototype.hasOwnProperty.call(parsed, field)
                        )
                    )
                        return parsed;
                    legacy = parsed;
                }
            } catch {
                // Corrupt cache row — fall through to a fresh fetch
            }
        }

        const retryKey = JSON.stringify([mediaType, lookupKey, language]);
        if (
            legacy &&
            (this.classificationRetryAfter.get(retryKey) ?? 0) > Date.now()
        ) {
            return legacy;
        }
        this.classificationRetryAfter.delete(retryKey);

        const page: [] | [original: true] = original ? [true] : [];
        let details: TmdbDetails;
        try {
            details =
                mediaType === 'movie'
                    ? await this.api.getMovieDetails(
                          tmdbId,
                          language,
                          this.runtime.apiKey(),
                          ...page
                      )
                    : await this.api.getTvDetails(
                          tmdbId,
                          language,
                          this.runtime.apiKey(),
                          ...page
                      );
        } catch (error) {
            // A failed optional capability upgrade must not cost the fresh
            // metadata we already have. Never extend its freshness timestamp.
            if (legacy) {
                this.classificationRetryAfter.set(
                    retryKey,
                    Date.now() + CLASSIFICATION_UPGRADE_RETRY_MS
                );
                if (
                    this.classificationRetryAfter.size >
                    CLASSIFICATION_RETRY_LIMIT
                ) {
                    const oldest = this.classificationRetryAfter
                        .keys()
                        .next().value;
                    if (oldest !== undefined)
                        this.classificationRetryAfter.delete(oldest);
                }
                return legacy;
            }
            throw error;
        }

        keepTmdbRow(this.cache, {
            mediaType,
            lookupKey,
            language,
            tmdbId,
            payload: JSON.stringify(
                details === null ? null : trimDetailsForCache(details)
            ),
        });

        return details;
    }
}
