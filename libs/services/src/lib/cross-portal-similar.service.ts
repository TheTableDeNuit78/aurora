import {
    Injectable,
    type Signal,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import {
    CatalogTitleMatch,
    TmdbRecommendation,
} from '@iptvnator/shared/interfaces';
import {
    CatalogTitleMatchService,
    groupTitleMatchesByKey,
    matchQueryTitles,
    pickTitleMatch,
    titleAliases,
} from './catalog-title-match.service';
import { contentLanguageRevision } from './content-language-changes';

/** One TMDB recommendation found in an imported Xtream playlist */
export interface CrossPortalSimilarItem {
    title: string;
    posterUrl: string | null;
    year: number | null;
    /** Where to navigate: playlist + category + item in that portal */
    match: CatalogTitleMatch;
}

const DEFAULT_LIMIT = 12;

/**
 * Matches TMDB recommendations against ALL imported Xtream playlists via
 * one batched `matchTitles` call (DB-worker requests of ten titles) —
 * powers the "Similar" rail for portals
 * without a matchable local catalog (Stalker) and supplements the Xtream
 * rail with titles available in the user's other portals. Electron-only:
 * `isAvailable` is false in the PWA and every call resolves to [].
 */
@Injectable({ providedIn: 'root' })
export class CrossPortalSimilarService {
    private readonly titleMatch = inject(CatalogTitleMatchService);

    get isAvailable(): boolean {
        return this.titleMatch.isAvailable;
    }

    async matchRecommendations(
        recommendations: readonly TmdbRecommendation[] | undefined,
        type: 'movie' | 'series',
        options: { excludePlaylistId?: string; limit?: number } = {}
    ): Promise<CrossPortalSimilarItem[]> {
        if (!recommendations?.length || !this.isAvailable) {
            return [];
        }

        // The original titles too, as the portal's own Similar rail
        // (`tmdb-similar.util.ts`): « The Odyssey » for « L'Odyssée ».
        const matches = await this.titleMatch.matchTitles(
            matchQueryTitles(recommendations)
        );
        // Filter before grouping so a title also present in another
        // playlist survives the exclusion of the current one
        const grouped = groupTitleMatchesByKey(
            matches.filter(
                (match) =>
                    match.type === type &&
                    match.playlistId !== options.excludePlaylistId
            )
        );

        const limit = options.limit ?? DEFAULT_LIMIT;
        const seen = new Set<string>();
        const items: CrossPortalSimilarItem[] = [];
        for (const recommendation of recommendations) {
            if (items.length >= limit) {
                break;
            }
            const lookup = {
                type,
                titles: titleAliases(recommendation),
                year: recommendation.year,
            };
            const match = pickTitleMatch(lookup, grouped);
            if (!match) {
                continue;
            }
            const dedupeKey = `${match.playlistId}:${match.type}:${match.xtreamId}`;
            if (seen.has(dedupeKey)) {
                continue;
            }
            seen.add(dedupeKey);
            items.push({
                title: recommendation.title,
                posterUrl: recommendation.posterUrl,
                year: recommendation.year,
                match,
            });
        }
        return items;
    }

    /** `items` without a second card for a catalog row another one shows. */
    visible<T extends CrossPortalSimilarItem>(items: readonly T[]): T[] {
        const seen = new Set<string>();
        const visible: T[] = [];
        for (const item of items) {
            const { match } = item;
            const key = `${match.playlistId}:${match.type}:${match.xtreamId}`;
            if (seen.has(key)) {
                continue;
            }
            seen.add(key);
            visible.push(item);
        }
        return visible;
    }

    /** Route array for one match: the item's detail view in its portal */
    buildLink(item: Pick<CrossPortalSimilarItem, 'match'>): string[] {
        return [
            '/workspace/xtreams',
            item.match.playlistId,
            item.match.type === 'movie' ? 'vod' : 'series',
            String(item.match.categoryId),
            String(item.match.xtreamId),
        ];
    }
}

/** The title on screen, as the "Similar in your portals" rail reads it. */
export interface CrossPortalSimilarRequest {
    readonly recommendations: readonly TmdbRecommendation[] | null | undefined;
    readonly type: 'movie' | 'series';
    readonly excludePlaylistId?: string;
}

/**
 * The "Similar in your portals" matches of the title on screen, before the
 * one-card-per-row pass (`visible`). They load again when the title or the
 * excluded playlist changes — the cards of the title left go at once — and
 * when "Show French content only" changes: they were read under the other
 * value, and stay until the new ones come (Hugo, 17 Nov 2026 at 20:30:
 * « se met a jour direct » ; « partout »). Only the newest answer lands, so
 * a slow lookup for the title left never fills the rail of the one now on
 * screen. Call from an injection context.
 */
export function trackCrossPortalSimilar(
    service: CrossPortalSimilarService,
    request: () => CrossPortalSimilarRequest
): Signal<CrossPortalSimilarItem[]> {
    const matched = signal<CrossPortalSimilarItem[]>([]);
    let shown: CrossPortalSimilarRequest | null = null;
    let latest = 0;
    effect(() => {
        const { recommendations, type, excludePlaylistId } = request();
        contentLanguageRevision();
        untracked(() => {
            const sameTitle =
                shown !== null &&
                shown.recommendations === recommendations &&
                shown.type === type &&
                shown.excludePlaylistId === excludePlaylistId;
            shown = { recommendations, type, excludePlaylistId };
            const token = ++latest;
            if (
                !sameTitle ||
                !recommendations?.length ||
                !service.isAvailable
            ) {
                matched.set([]);
            }
            if (!recommendations?.length || !service.isAvailable) {
                return;
            }
            void service
                .matchRecommendations(recommendations, type, {
                    excludePlaylistId,
                })
                .then((items) => {
                    if (token === latest) {
                        matched.set(items);
                    }
                });
        });
    });
    return matched.asReadonly();
}
