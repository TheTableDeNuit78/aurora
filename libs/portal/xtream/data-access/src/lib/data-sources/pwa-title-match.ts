import {
    normalizeTitleKeys,
    type CatalogTitleMatch,
} from '@iptvnator/shared/interfaces';

/**
 * 3R-TEL-ACCUEIL-TMDB-F5 — the phone's side of `DB_MATCH_TITLES`: which
 * titles of the catalogs this device keeps answer a TMDB title, by the PC's
 * own rule (`title-match.operations.ts`). A row answers when its normalized
 * title IS the query's, or when only its trailing year differs — that year
 * then rides along, so the caller rejects an incompatible one
 * (`pickTitleMatch`). Lists come already filtered: hidden categories and
 * « Show French content only » are the session lists' own rule
 * (`toPwaCatalogLists`).
 *
 * Unlike the PC's trigram search, a short title (« Up », « M ») still
 * matches: equality of the whole normalized title is the evidence, not
 * shared 3-letter pieces.
 */

/** Rows kept per title, as the PC's PER_TITLE_CANDIDATE_LIMIT. */
export const PWA_TITLE_MATCH_PER_TITLE = 24;
/** Distinct titles answered per call, as the PC's MAX_TITLES_PER_REQUEST. */
export const PWA_TITLE_MATCH_TITLE_LIMIT = 200;

/** One row of an account's list, what a match needs of it. */
export interface PwaTitleRow {
    readonly title: string;
    readonly xtreamId: number;
    readonly categoryId: number;
}

/** One account's titles of one type, keyed both ways. */
export interface PwaTitleIndex {
    readonly playlistId: string;
    readonly playlistName: string;
    readonly type: 'movie' | 'series';
    /** By the exact key (trailing year kept). */
    readonly exact: ReadonlyMap<string, readonly PwaTitleRow[]>;
    /** By the year-stripped key, only for rows that HAVE a trailing year. */
    readonly base: ReadonlyMap<string, readonly PwaTitleRow[]>;
    /** Its categories' names by id: they may say a row's language (4.34). */
    readonly categoryNames: ReadonlyMap<number, string>;
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
}

/** What an index reads of a list's row. */
interface PwaListedTitle {
    readonly title?: unknown;
    readonly xtream_id?: unknown;
    readonly category_id?: unknown;
}

/** An index still being built, a part of the list at a time. */
export interface PwaTitleIndexDraft extends PwaTitleIndex {
    readonly exact: Map<string, PwaTitleRow[]>;
    readonly base: Map<string, PwaTitleRow[]>;
    readonly categoryNames: Map<number, string>;
}

/** The index of one account's list; a row without title or ids is none. */
export function buildPwaTitleIndex(
    playlistId: string,
    playlistName: string,
    type: 'movie' | 'series',
    items: readonly PwaListedTitle[]
): PwaTitleIndexDraft {
    const index: PwaTitleIndexDraft = {
        playlistId,
        playlistName,
        type,
        exact: new Map(),
        base: new Map(),
        categoryNames: new Map(),
    };
    addPwaTitles(index, items);
    return index;
}

/** What an index reads of a category, the PC's or the provider's. */
interface PwaListedCategory {
    readonly category_id?: unknown;
    readonly category_name?: unknown;
    readonly id?: unknown;
    readonly name?: unknown;
}

export function addPwaCategoryNames(
    { categoryNames }: PwaTitleIndexDraft,
    categories: readonly PwaListedCategory[]
): void {
    for (const category of categories) {
        const name = category.category_name ?? category.name;
        if (typeof name === 'string')
            categoryNames.set(
                Number(category.category_id ?? category.id),
                name
            );
    }
}

export function addPwaTitles(
    { exact, base }: PwaTitleIndexDraft,
    items: readonly PwaListedTitle[]
): void {
    for (const item of items) {
        const xtreamId = Number(item.xtream_id);
        const categoryId = Number(item.category_id);
        if (
            typeof item.title !== 'string' ||
            !Number.isFinite(xtreamId) ||
            !Number.isFinite(categoryId)
        )
            continue;
        const keys = normalizeTitleKeys(item.title);
        if (!keys.exact) continue;
        const row: PwaTitleRow = { title: item.title, xtreamId, categoryId };
        push(exact, keys.exact, row);
        if (keys.base && keys.base !== keys.exact) push(base, keys.base, row);
    }
}

/**
 * Every row of every index that answers each title: exact ones first (the
 * stronger evidence), then year-stripped ones with their year, at most
 * PWA_TITLE_MATCH_PER_TITLE per title, in the indexes' and the catalogs'
 * order within a tier. A title that normalizes to nothing answers nothing:
 * no row is indexed under an empty key.
 */
export function matchPwaTitles(
    titles: readonly string[],
    indexes: readonly PwaTitleIndex[]
): CatalogTitleMatch[] {
    const unique = [
        ...new Set(
            titles.filter(
                (title) => typeof title === 'string' && title.trim() !== ''
            )
        ),
    ].slice(0, PWA_TITLE_MATCH_TITLE_LIMIT);
    const matches: CatalogTitleMatch[] = [];
    for (const queryTitle of unique) {
        const wanted = normalizeTitleKeys(queryTitle).exact;
        const found: CatalogTitleMatch[] = [];
        for (const tier of ['exact', 'base'] as const) {
            for (const index of indexes) {
                for (const row of index[tier].get(wanted) ?? []) {
                    found.push({
                        queryTitle,
                        playlistId: index.playlistId,
                        playlistName: index.playlistName,
                        categoryId: row.categoryId,
                        xtreamId: row.xtreamId,
                        type: index.type,
                        trailingYear:
                            tier === 'exact'
                                ? null
                                : normalizeTitleKeys(row.title).trailingYear,
                        catalogTitle: row.title,
                    });
                }
            }
        }
        matches.push(...found.slice(0, PWA_TITLE_MATCH_PER_TITLE));
    }
    return matches;
}
