import { computed, Injectable, inject, signal } from '@angular/core';
import {
    CatalogTitleMatchService,
    TmdbEnrichmentService,
} from '@iptvnator/services';
import {
    CatalogTitleMatch,
    normalizeTitleKeys,
    withoutForeignLanguageTitles,
} from '@iptvnator/shared/interfaces';
import { DashboardDataService } from './dashboard-data.service';
import { hiddenTitleLookup } from './dashboard-hidden-titles.util';
import { libraryRevision } from './dashboard-library-revision';
import {
    DashboardKeptSeed,
    mostRecentSeeds,
    readKeptSeeds,
    toKeptSeed,
    writeKeptSeeds,
} from './dashboard-kept-seeds.util';
import {
    DashboardTmdbLookupItem,
    buildDashboardTmdbAttempts,
} from './dashboard-tmdb-lookup.util';
import {
    ExclusionIndex,
    RecommendationCandidate,
    buildLoadKey,
    buildRecommendationItems,
    candidateLookup,
    isExcludedCandidate,
    toCandidates,
    trustedReleaseYear,
} from './dashboard-recommendations.util';

export { DASHBOARD_KEPT_SEEDS_STORAGE_KEY } from './dashboard-kept-seeds.util';
export type { DashboardKeptSeed } from './dashboard-kept-seeds.util';

interface LoadedRecommendations {
    candidates: readonly RecommendationCandidate[];
    matches: readonly CatalogTitleMatch[];
}

const EMPTY_LOAD: LoadedRecommendations = { candidates: [], matches: [] };

interface SeedRecommendations {
    resolved: boolean;
    seedTitle: string;
    entries: RecommendationCandidate[];
}

/**
 * Fewer confident matches than this hides the rail entirely — a rail of
 * two cards reads worse than no rail.
 */
export const MIN_RECOMMENDATION_MATCHES = 5;
const MAX_ITEMS = 18;

/**
 * "Because you watched" dashboard rail data. TMDB has no account-free
 * "recommendations for you" endpoint, so the rail is seeded from the
 * user's most recently watched movies/series: each seed resolves through
 * the enrichment facade (items whose detail view was opened come straight
 * from the SQLite cache, where `recommendations` ride along with every
 * details payload), the per-seed lists are interleaved and deduplicated,
 * already watched/favorited titles are dropped, and ONE batched
 * `matchTitles` call keeps only titles that exist in an imported library.
 *
 * Requires the TMDB opt-in and the title matching: the Electron DB worker,
 * or a phone's kept catalogs (3R-TEL-ACCUEIL-TMDB-F5).
 * A load is keyed by the seed set AND the watched/favorited exclusion set,
 * so watching something new re-seeds the rail and favoriting a recommended
 * title removes it on the next dashboard visit; failed loads (TMDB
 * unreachable, the library not read) do not latch: they answer « failed »,
 * and the open Home asks again. A load requested while one
 * is in flight is queued and re-run afterwards, so a mid-flight history
 * change cannot strand a stale rail.
 */
@Injectable({ providedIn: 'root' })
export class DashboardRecommendationsService {
    private readonly enrichment = inject(TmdbEnrichmentService);
    private readonly titleMatch = inject(CatalogTitleMatchService);
    private readonly data = inject(DashboardDataService);

    /** The last load's candidates and ALL their catalog matches. */
    private readonly loaded = signal<LoadedRecommendations>(EMPTY_LOAD);
    /**
     * Every seed of the last load, most recent first. `seedTitles` keeps
     * those that contribute a card.
     */
    private readonly seedOrder = signal<readonly string[]>([]);
    /**
     * The cards, built from the last load's matches. Under the match
     * threshold the rail hides, as it does on load.
     */
    readonly items = computed(() => {
        const { candidates, matches } = this.loaded();
        // An account being deleted, or gone, leaves at once: its titles are
        // no card (3B-SUPPR-COMPTE-RAILS).
        const present = matches.filter((match) =>
            this.data.isPresentSource(match.playlistId)
        );
        // Nor is a title hidden by hand from Films or Series, until it is
        // shown again (3R-ACCUEIL-TMDB-TITRE-MASQUE-F3).
        const isHidden = hiddenTitleLookup(
            present,
            this.data.hiddenTitleKeys()
        );
        const visible = buildRecommendationItems(
            candidates.filter(
                (candidate) => !isHidden(candidateLookup(candidate))
            ),
            present,
            MAX_ITEMS
        );
        return visible.length < MIN_RECOMMENDATION_MATCHES ? [] : visible;
    });
    /** Seeds that contributed at least one visible card, most recent first */
    readonly seedTitles = computed(() => {
        const contributed = new Set(this.items().map((item) => item.seedTitle));
        return this.seedOrder().filter((title) => contributed.has(title));
    });
    /** A first load runs: its waiting row may show (never for a retry). */
    readonly loading = signal(false);

    private running: Promise<void | 'failed'> | null = null;
    private loadedKey: string | null = null;
    private rerunQueued = false;
    /** Titles taken out of « Reprendre », still seeds; most recent first. */
    private keptSeeds: DashboardKeptSeed[] = mostRecentSeeds(readKeptSeeds());

    /**
     * « Retirer » or « Tout retirer » of « Reprendre » takes titles out of
     * the history, which seeds this rail, and emptying « Reprendre » made it
     * go (Hugo, 18 Nov 2026 at 02:23: « les trucs dans reprendre ne doit pas
     * faire disparaitre la 4eme categorie »). The history itself seeds it
     * with those only hidden from the Home page (`watchedVodItems`): this
     * copy is for those it loses. Called before the removal, it
     * keeps them as seeds, here and across launches: at most `MAX_SEEDS`,
     * the most recently watched, pushed out by newer history as they would
     * have been in it. They stay watched too: no card recommends them. A
     * history emptied anywhere else still empties the rail.
     *
     * Returns what « Annuler » calls (Hugo, 24 Nov 2026 at 13:31): the titles
     * are back in the history, so the seeds go back to what they were — those
     * these pushed out included —, and those kept since stay.
     */
    keepAsSeeds(items: readonly DashboardKeptSeed[]): () => void {
        const before = this.keptSeeds;
        const added = new Set(items.map(toKeptSeed));
        this.saveKeptSeeds(mostRecentSeeds([...added, ...before]));
        return () =>
            this.saveKeptSeeds(
                mostRecentSeeds([
                    ...this.keptSeeds.filter((seed) => !added.has(seed)),
                    ...before,
                ])
            );
    }

    private saveKeptSeeds(kept: DashboardKeptSeed[]): void {
        this.keptSeeds = kept;
        writeKeptSeeds(kept);
    }

    /** The kept seeds « Show French content only » lets through. */
    private visibleKeptSeeds(): readonly DashboardKeptSeed[] {
        return this.keptSeeds.length === 0
            ? this.keptSeeds
            : withoutForeignLanguageTitles(
                  this.keptSeeds,
                  this.data.frenchContentOnly(),
                  (seed) => seed.title,
                  this.data.isHeardFrench
              );
    }

    get isAvailable(): boolean {
        return this.enrichment.isEnabled() && this.titleMatch.isAvailable;
    }

    load(retry = false): Promise<void | 'failed'> {
        if (this.running) {
            // Re-run after the active load settles — its result may be for
            // a seed/exclusion set that just went stale. Who asks now (the
            // Home left, then opened again) gets that run's answer.
            this.rerunQueued = true;
            return this.running;
        }
        this.running = this.loadUntilCurrent(retry);
        return this.running;
    }

    private async loadUntilCurrent(retry: boolean): Promise<void | 'failed'> {
        try {
            let answer = await this.loadOnce(retry);
            while (this.rerunQueued) {
                this.rerunQueued = false;
                answer = await this.loadOnce(false);
            }
            return answer;
        } finally {
            this.running = null;
        }
    }

    private async loadOnce(retry: boolean): Promise<void | 'failed'> {
        if (!this.isAvailable) {
            return;
        }
        const seeds = this.selectSeeds();
        if (seeds.length === 0) {
            // The service outlives the dashboard (root-provided), so a
            // cleared watch history must clear the rail too.
            this.loaded.set(EMPTY_LOAD);
            this.seedOrder.set([]);
            this.loadedKey = null;
            return;
        }
        const excluded = this.buildExclusionIndex();
        // The language is part of the identity: TMDB payloads (and thus
        // card titles) are localized, so a language change must reload —
        // the service outlives the dashboard and would otherwise keep
        // titles in the previous language all session.
        // So is "Show French content only": the library matches were read
        // under the other value (Hugo, 17 Nov 2026 at 20:30: « se met a
        // jour direct »), or, in the phone app, from older lists (3.51).
        const loadKey = `${this.enrichment.language()}//fr${libraryRevision()}//${buildLoadKey(
            seeds,
            excluded,
            this.catalogKey()
        )}`;
        if (loadKey === this.loadedKey) {
            return;
        }

        this.loading.set(!retry);
        let read = false;
        try {
            const perSeed = await Promise.all(
                seeds.map((seed) => this.recommendationsForSeed(seed))
            );
            const load = perSeed.some((seed) => seed.resolved)
                ? await this.attachMatches(
                      this.mergeCandidates(
                          perSeed.map((seed) => seed.entries),
                          excluded
                      )
                  )
                : null;
            // No seed resolved (TMDB is likely unreachable or every lookup
            // missed), or the library could not be read. Do NOT latch —
            // the open Home and its next visit ask again —
            // and do NOT blank the rail either: a failed refresh is not a
            // verdict that there is nothing to recommend, and removing
            // still-valid cards is the worse answer for an offline user.
            // Only the cards the user has meanwhile watched or favorited
            // are dropped, since those the failure cannot excuse.
            if (!load) {
                this.dropExcludedCards(excluded);
            } else {
                const matched = buildRecommendationItems(
                    load.candidates,
                    load.matches,
                    MAX_ITEMS
                );
                // Too few cards while a seed has no answer: that seed may
                // hold the others, so it is no verdict either.
                read =
                    matched.length >= MIN_RECOMMENDATION_MATCHES ||
                    perSeed.every((seed) => seed.resolved);
                if (matched.length >= MIN_RECOMMENDATION_MATCHES) {
                    this.loaded.set(load);
                    this.seedOrder.set(perSeed.map((seed) => seed.seedTitle));
                    // Latch only once EVERY seed answered. A seed that did
                    // not resolve may have failed transiently, and latching
                    // on its behalf would drop its recommendations for the
                    // rest of the session. A seed that simply has no TMDB
                    // match never resolves either, so this rail re-runs on
                    // each visit for that user — bounded work, since the
                    // enrichment misses are cached and the catalog match is
                    // one batched `matchTitles` call (worker requests of
                    // ten titles, other reads in between).
                    this.loadedKey = perSeed.every((seed) => seed.resolved)
                        ? loadKey
                        : null;
                } else {
                    // Below the threshold the rail is hidden — and NOT
                    // latched: the next visit re-runs it, cheaply (cached
                    // enrichment + one batched lookup).
                    // The PREVIOUS key must reset too: it described the
                    // rail that was just cleared, and returning to those
                    // exact inputs (say, un-favoriting again) would
                    // otherwise hit the equality guard and stay empty.
                    this.loaded.set(EMPTY_LOAD);
                    this.seedOrder.set([]);
                    this.loadedKey = null;
                }
            }
        } catch (error) {
            console.warn('Dashboard recommendations load failed:', error);
        } finally {
            this.loading.set(false);
        }
        return read ? undefined : 'failed';
    }

    /**
     * Re-filter the cards already on screen against a freshly built
     * exclusion index, used when a refresh could not reach TMDB. Keeps
     * the rail useful offline while making sure a title the user watched
     * or favorited since the last successful load cannot linger. Falling
     * under the match threshold hides the rail, as everywhere else.
     */
    private dropExcludedCards(excluded: ExclusionIndex): void {
        const { candidates, matches } = this.loaded();
        // A card whose playlist is gone would navigate to a dead route,
        // and the failed refresh is no excuse for keeping it — this is
        // the only path that can reach a deleted playlist without the
        // catalog key rebuilding the rail from scratch.
        const livePlaylists = new Set(
            this.data.playlists().map((playlist) => playlist._id)
        );
        const kept: LoadedRecommendations = {
            candidates: candidates.filter(
                (candidate) => !isExcludedCandidate(candidate, excluded)
            ),
            matches: matches.filter((match) =>
                livePlaylists.has(match.playlistId)
            ),
        };
        if (
            kept.candidates.length === candidates.length &&
            kept.matches.length === matches.length
        ) {
            return;
        }

        // What is on screen is no longer the result of any completed
        // load, so the saved key must stop describing it — otherwise
        // restoring those exact inputs (un-favoriting the title again)
        // would hit the equality guard and leave the rail as it is now.
        this.loadedKey = null;

        const cards = buildRecommendationItems(
            kept.candidates,
            kept.matches,
            MAX_ITEMS
        );
        if (cards.length < MIN_RECOMMENDATION_MATCHES) {
            this.loaded.set(EMPTY_LOAD);
            this.seedOrder.set([]);
            return;
        }

        this.loaded.set(kept);
    }

    /**
     * Identity of the imported-playlist set. Included in the load key so
     * importing or deleting a playlist re-runs the catalog matching —
     * without it a deleted playlist would leave cards linking nowhere and
     * a new import would stay invisible until the seeds changed. A
     * refreshed playlist keeps its id and is NOT detected (parity with
     * the trending rail's once-per-session load).
     */
    private catalogKey(): string {
        return this.data
            .playlists()
            .map((playlist) => playlist._id)
            .sort()
            .join(',');
    }

    /**
     * Most recent distinct watched VOD/series usable as TMDB lookups: the
     * history's, on the Home page or not, and those taken out of
     * « Reprendre » (`keepAsSeeds`). Before, only those the Home page shows:
     * « Vider » on the phone took this rail off the PC, and so did a copy
     * not yet on the disk when Aurora ended.
     */
    private selectSeeds(): DashboardTmdbLookupItem[] {
        return mostRecentSeeds<DashboardKeptSeed>([
            ...this.data.watchedVodItems(),
            ...this.visibleKeptSeeds(),
        ]);
    }

    private async recommendationsForSeed(
        seed: DashboardTmdbLookupItem
    ): Promise<SeedRecommendations> {
        for (const attempt of buildDashboardTmdbAttempts(seed)) {
            const query = {
                title: attempt.title,
                originalTitle: attempt.originalTitle,
                tmdbId: attempt.tmdbId,
                year: attempt.year,
            };
            const details =
                attempt.mediaType === 'tv'
                    ? await this.enrichment.enrichTv(query)
                    : await this.enrichment.enrichMovie(query);
            if (details) {
                return {
                    resolved: true,
                    seedTitle: attempt.title,
                    entries: toCandidates(
                        details.recommendations?.results ?? [],
                        attempt.mediaType,
                        attempt.title
                    ),
                };
            }
        }
        return { resolved: false, seedTitle: seed.title, entries: [] };
    }

    /**
     * Round-robin across the per-seed lists so one seed cannot crowd out
     * the others, dropping duplicates and anything the user has already
     * watched or favorited.
     */
    private mergeCandidates(
        lists: readonly RecommendationCandidate[][],
        excluded: ExclusionIndex
    ): RecommendationCandidate[] {
        const seen = new Set<string>();
        const merged: RecommendationCandidate[] = [];
        const longest = Math.max(0, ...lists.map((list) => list.length));
        for (let i = 0; i < longest; i++) {
            for (const list of lists) {
                const entry = list[i];
                if (!entry) {
                    continue;
                }
                // Deduplicated by TMDB identity only. Same-titled
                // remakes ("Dune" 1984 and 2021) are DIFFERENT films and
                // must both reach the catalog matching — collapsing them
                // here would let whichever arrived first fail the year
                // gate on behalf of the one the library actually holds.
                // Two candidates that end up on the same catalog row are
                // collapsed after matching instead.
                const idKey = `${entry.mediaType}:${entry.tmdbId}`;
                if (seen.has(idKey) || isExcludedCandidate(entry, excluded)) {
                    continue;
                }
                seen.add(idKey);
                merged.push(entry);
            }
        }
        return merged;
    }

    /**
     * What the user has already watched or favorited, keyed the way a
     * recommendation will be looked up.
     *
     * An activity row is indexed under more than its display title,
     * because two things about it can disagree with TMDB:
     *
     * - its TYPE is a routing verdict, not a media type. A Stalker
     *   embedded-VOD series routes into the VOD section and is stored as
     *   `'movie'`, while TMDB knows it as a show — so the show's
     *   recommendation would look up `series:` and sail past a
     *   `movie:`-only entry. The lookup builder already resolves the
     *   media type the detail view enriched under; that verdict is
     *   indexed alongside the routing one.
     * - its TITLE may be the original-language one (`info.o_name`) while
     *   the app requests TMDB in another language, so the candidate
     *   carries a translated title and no shared key.
     *
     * Only the PRIMARY attempt is indexed. The builder's second attempt
     * is a fallback guess for rows that state nothing, and indexing it
     * would let a watched film exclude the same-named show.
     */
    private buildExclusionIndex(): ExclusionIndex {
        const exact = new Map<string, (number | null)[]>();
        const baseYears = new Map<string, number[]>();

        const addTitle = (
            type: 'movie' | 'series',
            title: string | undefined,
            year: number | null
        ): void => {
            const keys = normalizeTitleKeys(title);
            if (!keys.exact) {
                return;
            }
            const exactKey = `${type}:${keys.exact}`;
            exact.set(exactKey, [...(exact.get(exactKey) ?? []), year]);
            // Providers routinely store titles with a trailing release
            // year ("Inception 2010") whose exact key can never equal the
            // canonical TMDB title. Record the base + year so the merge
            // can exclude the canonical form when the years agree.
            if (keys.trailingYear !== null) {
                const baseKey = `${type}:${keys.base}`;
                baseYears.set(baseKey, [
                    ...(baseYears.get(baseKey) ?? []),
                    keys.trailingYear,
                ]);
            }
        };

        const add = (item: DashboardTmdbLookupItem): void => {
            if (item.type !== 'movie' && item.type !== 'series') {
                return;
            }
            // Only a year the row STATES in a metadata field gates the
            // exact tier, so a watched 1954 "Godzilla" cannot exclude the
            // 2014 one — while "Blade Runner 2049", whose year is part of
            // the name, still excludes itself. `null` keeps the
            // conservative behaviour for rows that state no year.
            const year = trustedReleaseYear(item);
            const [primary] = buildDashboardTmdbAttempts(item);
            // The resolved media type REPLACES the routing one rather
            // than joining it: a Stalker embedded-VOD series routes as
            // 'movie' on positive series evidence, and keeping that key
            // would make the watched show exclude an unrelated film of
            // the same name. Rows the builder cannot classify at all keep
            // their routing type, which is then the only thing known.
            const type = primary
                ? primary.mediaType === 'tv'
                    ? 'series'
                    : 'movie'
                : item.type;

            addTitle(type, item.title, year);
            if (primary) {
                addTitle(type, primary.title, year);
                addTitle(type, primary.originalTitle, year);
            }
        };

        new Set([
            ...this.data.globalRecentItems(),
            ...this.data.watchedVodItems(),
        ]).forEach(add);
        this.data.globalFavoriteItems().forEach(add);
        // Taken out of « Reprendre », still watched.
        this.visibleKeptSeeds().forEach(add);
        return { exact, baseYears };
    }

    /** Null: the library could not be read. */
    private async attachMatches(
        candidates: readonly RecommendationCandidate[]
    ): Promise<LoadedRecommendations | null> {
        if (candidates.length === 0) {
            return EMPTY_LOAD;
        }
        // Both aliases go into the ONE batched `lookUpTitles` call; the index
        // lookup prefers the localized form. Built with a loop rather than
        // flatMap — the web app compiles this lib against `lib: es2018`,
        // which predates Array.prototype.flatMap.
        const queryTitles: string[] = [];
        for (const candidate of candidates) {
            queryTitles.push(candidate.title);
            if (candidate.originalTitle) {
                queryTitles.push(candidate.originalTitle);
            }
        }
        const matches = await this.titleMatch.lookUpTitles(queryTitles);
        return matches && { candidates, matches };
    }
}
