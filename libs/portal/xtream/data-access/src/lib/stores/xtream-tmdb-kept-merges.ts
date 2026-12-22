import type {
    TmdbEnrichmentService,
    TmdbMatchIdentity,
} from '@iptvnator/services';
import {
    KeptXtreamDetailAnswer,
    XtreamDetailAnswerWrite,
    XtreamSerieEpisode,
    XtreamVodDetails,
    XtreamVodInfo,
    getXtreamVodInfo,
} from '@iptvnator/shared/interfaces';
import {
    createXtreamDetailsAnswerCache,
    xtreamDetailsAnswerKey,
} from './xtream-details-request-guard';
import { keptOnDisk, restoreKeptValues } from './xtream-kept-sheets-disk';
import {
    XTREAM_SHEET_MERGES_AHEAD_CHARS,
    XTREAM_SHEETS_AHEAD,
    sheetsAheadView,
    withSheetsAhead,
} from './xtream-sheets-ahead';
import {
    keptSeasonsOf,
    withKeptTmdbSeasons,
    type KeptTmdbSeason,
    type KeptTmdbSeasons,
} from './xtream-tmdb-kept-seasons';

type SelectionRecord = { readonly [key: string]: unknown };

/**
 * C145 d1 bis (Hugo, 25 Nov 2026 at 21:00): the last TMDB merge of each
 * sheet, kept for the session, so a sheet opened again is drawn merged in the
 * same task — no poster, rating or overview changing ~60 ms after it shows
 * (measured on 6 sheets in the 21:05 build). Each entry is the JSON of
 * `{ provider, language, version, info }`: served only while the provider's
 * sheet, the TMDB language and the title's match are the same as then.
 */
export interface XtreamKeptTmdbMerges {
    readonly cache: {
        get(key: string): string | undefined;
        set(key: string, value: string): void;
        delete(key: string): void;
    };
    matches: {
        version(identity: TmdbMatchIdentity): number;
        /** The title's match choice, kept across restarts (C145 d1). */
        read?(identity: TmdbMatchIdentity): unknown;
    } | null;
}

/** How a sheet's TMDB pass reads and keeps its merge (C145 d1 bis). */
export interface XtreamTmdbMergeMemory {
    readonly kept: XtreamKeptTmdbMerges;
    readonly key: string;
    /** The provider's own sheet, before any merge drawn with it. */
    readonly providerInfo: object | null;
    /**
     * The title's match identity, whose choice is kept with the merge; the
     * TMDB pass gives it its list name (C204 d), the key of every copy's.
     */
    identity?: TmdbMatchIdentity;
    /** A series' episodes as the provider sent them (C145 d, its seasons). */
    providerEpisodes?: Readonly<Record<string, readonly XtreamSerieEpisode[]>>;
}

interface KeptMerge {
    readonly provider: string;
    readonly language: string;
    /** The session's match version: `version` restarts at 0 each run. */
    readonly version: number;
    /** The match choice as JSON (C145 d1): what a restart compares. */
    readonly match?: string;
    /**
     * C204 d: the list name the choice was read under — a choice made on
     * another copy of the title then stops the merge from being served.
     */
    readonly title?: string | null;
    readonly info: unknown;
    /** A series' seasons TMDB filled (C145 d). */
    readonly seasons?: KeptTmdbSeasons;
}

/** A title's match choice as kept with its merge. */
function matchChoiceText(
    matches: XtreamKeptTmdbMerges['matches'],
    identity: TmdbMatchIdentity
): string {
    return JSON.stringify(matches?.read?.(identity) ?? null);
}

function readKeptMerge(
    kept: XtreamKeptTmdbMerges,
    key: string
): KeptMerge | null {
    const text = kept.cache.get(key);
    if (text === undefined) return null;
    try {
        return JSON.parse(text) as KeptMerge;
    } catch {
        kept.cache.delete(key);
        return null;
    }
}

/** C204 d: the identity with the list name its merge was kept under. */
function titled(
    identity: TmdbMatchIdentity,
    merge: Pick<KeptMerge, 'title'>
): TmdbMatchIdentity {
    return merge.title ? { ...identity, title: merge.title } : identity;
}

type KeptMergeLookup = {
    readonly kept: XtreamKeptTmdbMerges;
    readonly key: string;
    readonly identity: TmdbMatchIdentity | undefined;
};

/** The kept merge the provider's sheet may be drawn with, or null. */
function servableMerge(
    providerInfo: object | null,
    { kept, key, identity }: KeptMergeLookup,
    enrichment: Pick<TmdbEnrichmentService, 'isEnabled' | 'language'>
): KeptMerge | null {
    if (!providerInfo || !identity || !kept.matches || !enrichment.isEnabled())
        return null;
    const merge = readKeptMerge(kept, key);
    if (
        !merge ||
        merge.language !== enrichment.language() ||
        merge.version !== kept.matches.version(titled(identity, merge)) ||
        merge.provider !== JSON.stringify(providerInfo)
    )
        return null;
    return merge;
}

/**
 * The provider's sheet drawn with the TMDB merge kept for it, in the same
 * task; null when none may be: TMDB off, another language, the title matched
 * again since, or a provider sheet that changed.
 */
export function withKeptTmdbMerge<TItem extends SelectionRecord>(
    selection: TItem,
    providerInfo: object | null,
    memory: KeptMergeLookup,
    enrichment: Pick<TmdbEnrichmentService, 'isEnabled' | 'language'>
): TItem | null {
    const merge = servableMerge(providerInfo, memory, enrichment);
    return merge ? ({ ...selection, info: merge.info } as TItem) : null;
}

/**
 * Keeps a sheet's fresh merge for its next opening; returns the merge to
 * draw, or null when the sheet on screen already shows it.
 */
export function keepTmdbMerge(
    memory: XtreamTmdbMergeMemory | undefined,
    providerInfo: object,
    version: number | undefined,
    enrichment: Pick<TmdbEnrichmentService, 'language'>,
    merged: unknown,
    shown: unknown
): unknown | null {
    if (memory && version !== undefined) {
        const before = readKeptMerge(memory.kept, memory.key);
        // The seasons of the same TMDB show stay with it (C145 d).
        const seasons =
            before?.language === enrichment.language()
                ? keptSeasonsOf(
                      before.seasons,
                      (merged as { tmdb_id?: unknown } | null)?.tmdb_id
                  )
                : undefined;
        memory.kept.cache.set(
            memory.key,
            JSON.stringify({
                provider: JSON.stringify(providerInfo),
                language: enrichment.language(),
                version,
                ...(memory.identity
                    ? {
                          match: matchChoiceText(
                              memory.kept.matches,
                              memory.identity
                          ),
                          title: memory.identity.title ?? null,
                      }
                    : {}),
                info: merged,
                ...(seasons ? { seasons } : {}),
            })
        );
    }
    return JSON.stringify(merged) === JSON.stringify(shown) ? null : merged;
}

/**
 * Keeps a season TMDB filled with its series' merge (C145 d), for the next
 * opening: only on the merge of the same TMDB show, in the same language.
 */
export function keepTmdbSeason(
    memory: XtreamTmdbMergeMemory | undefined,
    seasonKey: string,
    season: KeptTmdbSeason | null,
    enrichment: Pick<TmdbEnrichmentService, 'language'>
): void {
    const merge =
        memory && season ? readKeptMerge(memory.kept, memory.key) : null;
    if (
        !memory ||
        !season ||
        !merge ||
        merge.language !== enrichment.language() ||
        (merge.info as { tmdb_id?: unknown } | null)?.tmdb_id !== season.tmdbId
    )
        return;
    memory.kept.cache.set(
        memory.key,
        JSON.stringify({
            ...merge,
            seasons: { ...merge.seasons, [seasonKey]: season },
        })
    );
}

/**
 * Is the sheet on screen the kept merge? Then a fresh TMDB answer merges on
 * the provider's sheet, as on a first opening, not on the merge of an older
 * answer.
 */
export function showsKeptTmdbMerge(
    memory: XtreamTmdbMergeMemory | undefined,
    shownInfo: unknown
): boolean {
    const merge = memory ? readKeptMerge(memory.kept, memory.key) : null;
    return !!merge && JSON.stringify(merge.info) === JSON.stringify(shownInfo);
}

function xtreamMatchIdentity(
    kind: 'series' | 'vod',
    playlistId: string,
    id: string | number
): TmdbMatchIdentity {
    return {
        provider: 'xtream',
        playlistId,
        mediaType: kind === 'vod' ? 'movie' : 'tv',
        itemId: String(id),
    };
}

/**
 * The store's side: for one opening of a sheet, its drawing with the kept
 * merge and the memory its TMDB pass reads and writes. 200 sheets at most,
 * about 8 MB. With `keep`, each new merge is also kept on disk (C145 d1), and
 * `restore` puts the merges read back from it in the session's memory.
 * `ahead` is the same for a sheet asked before its card is clicked (C145
 * d2): its merge is kept apart, in memory only, until the sheet opens.
 */
export function createXtreamTmdbMergeKeeper(
    enrichment: Pick<TmdbEnrichmentService, 'isEnabled' | 'language'>,
    keep?: (entry: XtreamDetailAnswerWrite) => void
) {
    const cache = createXtreamDetailsAnswerCache(200, 4_000_000);
    const onDisk = keptOnDisk(cache, keep, 'merge');
    const aheadCache = createXtreamDetailsAnswerCache(
        XTREAM_SHEETS_AHEAD,
        XTREAM_SHEET_MERGES_AHEAD_CHARS
    );
    const kept: XtreamKeptTmdbMerges = {
        cache: withSheetsAhead(onDisk, aheadCache),
        matches: null,
    };
    // The titles' matches are the session's, asked ahead or opened.
    const keptAhead: XtreamKeptTmdbMerges = {
        cache: sheetsAheadView(onDisk, aheadCache),
        get matches() {
            return kept.matches;
        },
        set matches(matches) {
            kept.matches = matches;
        },
    };
    /** The series sheet opened last, whose seasons TMDB fills (C145 d). */
    let lastSeries: XtreamTmdbMergeMemory | undefined;
    const sheetIn =
        (store: XtreamKeptTmdbMerges, opening: boolean) =>
        (
            kind: 'series' | 'vod',
            playlistId: string,
            id: string | number,
            providerInfo: object | null
        ) => {
            const identity = xtreamMatchIdentity(kind, playlistId, id);
            const memory: XtreamTmdbMergeMemory = {
                kept: store,
                key: xtreamDetailsAnswerKey(kind, playlistId, id),
                providerInfo,
                identity,
            };
            const lookup = { kept: store, key: memory.key, identity };
            return {
                memory,
                /** The sheet drawn merged in the same task, when it may be. */
                draw: <TItem extends SelectionRecord>(
                    selection: TItem
                ): TItem =>
                    withKeptTmdbMerge(
                        selection,
                        providerInfo,
                        lookup,
                        enrichment
                    ) ?? selection,
                /**
                 * A series sheet drawn merged with its kept seasons (C145 d);
                 * `seasons`: those drawn whole, or null without a kept merge.
                 */
                drawSeries: <TItem extends SelectionRecord>(
                    selection: TItem
                ): { item: TItem; seasons: readonly string[] | null } => {
                    memory.providerEpisodes = selection[
                        'episodes'
                    ] as XtreamTmdbMergeMemory['providerEpisodes'];
                    if (opening) lastSeries = memory;
                    const merge = servableMerge(
                        providerInfo,
                        lookup,
                        enrichment
                    );
                    if (!(merge?.info as { tmdb_id?: unknown } | null)?.tmdb_id)
                        return { item: selection, seasons: null };
                    return withKeptTmdbSeasons(
                        { ...selection, info: merge?.info },
                        merge?.seasons
                    );
                },
            };
        };
    /** The memory of the series sheet opened last, if it is this one. */
    const opened = (
        playlistId: string,
        id: string | number | undefined
    ): XtreamTmdbMergeMemory | undefined =>
        id !== undefined &&
        lastSeries?.key === xtreamDetailsAnswerKey('series', playlistId, id)
            ? lastSeries
            : undefined;
    /**
     * C145 d1: the merges kept on disk, served while the title's match choice
     * is the one they were drawn with; the session's version is taken now.
     */
    const restore = (
        playlistId: string,
        rows: readonly KeptXtreamDetailAnswer[],
        matches: NonNullable<XtreamKeptTmdbMerges['matches']>
    ): void => {
        kept.matches ??= matches;
        restoreKeptValues(
            cache,
            rows,
            (row) => xtreamDetailsAnswerKey(row.kind, playlistId, row.itemId),
            (row) => {
                if (!row.merge) return null;
                try {
                    const merge = JSON.parse(row.merge) as KeptMerge;
                    const identity = titled(
                        xtreamMatchIdentity(row.kind, playlistId, row.itemId),
                        merge
                    );
                    if (merge.match !== matchChoiceText(matches, identity))
                        return null;
                    return JSON.stringify({
                        ...merge,
                        version: matches.version(identity),
                    });
                } catch {
                    return null;
                }
            }
        );
    };
    return Object.assign(sheetIn(kept, true), {
        restore,
        opened,
        ahead: sheetIn(keptAhead, false),
    });
}

/**
 * The provider's movie sheet or, when the provider sent none (`info: []`), a
 * blank one carrying the title the catalog shows — the answer a real panel
 * gives for its newest films (5 of 20 sampled films without artwork, 17 Nov
 * 2026). TMDB then still finds the film (its search also tries the title
 * without a "AR - " style language prefix) and fills the sheet, which would
 * otherwise stay on the "metadata unavailable" fallback. Null without any
 * title to search.
 */
export function vodInfoForEnrichment(
    item: SelectionRecord | null
): XtreamVodInfo | null {
    const info = getXtreamVodInfo(item as unknown as XtreamVodDetails | null);
    if (info || !item) {
        return info;
    }
    const movieData = item['movie_data'] as { name?: unknown } | undefined;
    const name = [movieData?.name, item['name'], item['title']]
        .find(
            (value): value is string =>
                typeof value === 'string' && value.trim().length > 0
        )
        ?.trim();
    return name ? blankXtreamVodInfo(name) : null;
}

function blankXtreamVodInfo(name: string): XtreamVodInfo {
    return {
        kinopoisk_url: '',
        tmdb_id: '',
        name,
        o_name: '',
        cover_big: '',
        movie_image: '',
        releasedate: '',
        episode_run_time: 0,
        youtube_trailer: '',
        director: '',
        actors: '',
        cast: '',
        description: '',
        plot: '',
        age: '',
        mpaa_rating: '',
        rating_count_kinopoisk: 0,
        country: '',
        genre: '',
        backdrop_path: [],
        duration_secs: 0,
        duration: '',
        video: [],
        audio: [],
        bitrate: 0,
        rating: '',
    };
}
