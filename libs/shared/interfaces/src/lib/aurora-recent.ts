/**
 * 3R-TEL-ACCUEIL-NOUVEAUTES-F5 (Hugo, 10 Dec 2026 at 14:52: « j'ai pas nouvelle
 * série, nouveau film comme sur le PC »): the phone has no database of its own,
 * so its Home never had « Nouveaux films » nor « Nouvelles séries ». The PC puts
 * on its server the newest titles its own Home reads (`getGlobalRecentlyAdded`,
 * the same SQL rule), under « French only » and without it, whatever its own
 * box: the phone lists the pair its own box says. 46 KB with 24 of each on
 * Hugo's base (10 Dec 2026), read at each Home of the phone; nothing put yet:
 * `404`, and the phone's rows stay empty.
 */
export const AURORA_RECENT_PATH = '/v1/aurora/recent';

/** Rows per list: the Home's rows show 24 (`RAIL_ITEM_LIMIT`). */
export const AURORA_RECENT_LIMIT = 24;

/**
 * One title as the PC's database gives it for its own Home — `playlist_id`
 * already the server's id of the account (the phone's playlist id).
 */
export type AuroraRecentRow = Readonly<Record<string, unknown>> & {
    readonly playlist_id: string;
    readonly xtream_id: number;
    readonly title: string;
    readonly type: 'movie' | 'series';
};

export interface AuroraRecentLists {
    readonly movies: readonly AuroraRecentRow[];
    readonly series: readonly AuroraRecentRow[];
}

/** `version` changes with the lists; the PC puts it again only then. */
export interface AuroraRecent {
    readonly version: string;
    /** As the PC's Home reads them with « French only » ticked. */
    readonly french: AuroraRecentLists;
    /** As it reads them with the box unticked. */
    readonly all: AuroraRecentLists;
}

const isRow = (
    value: unknown,
    type: AuroraRecentRow['type']
): value is AuroraRecentRow => {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return false;
    const row = value as Record<string, unknown>;
    return (
        typeof row['playlist_id'] === 'string' &&
        row['playlist_id'].length > 0 &&
        Number.isSafeInteger(row['xtream_id']) &&
        typeof row['title'] === 'string' &&
        row['type'] === type
    );
};

const readRows = (
    value: unknown,
    type: AuroraRecentRow['type']
): AuroraRecentRow[] | null =>
    Array.isArray(value)
        ? value.filter((row) => isRow(row, type)).slice(0, AURORA_RECENT_LIMIT)
        : null;

const readLists = (value: unknown): AuroraRecentLists | null => {
    if (!value || typeof value !== 'object') return null;
    const lists = value as Record<string, unknown>;
    const movies = readRows(lists['movies'], 'movie');
    const series = readRows(lists['series'], 'series');
    return movies && series ? { movies, series } : null;
};

/**
 * The document read from the wire: its shape, or `null` (never a throw). A
 * row that is not a title of its list's type is dropped, never the rest.
 */
export function parseAuroraRecent(value: unknown): AuroraRecent | null {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return null;
    const recent = value as Record<string, unknown>;
    const version = recent['version'];
    const french = readLists(recent['french']);
    const all = readLists(recent['all']);
    return typeof version === 'string' && version.length > 0 && french && all
        ? { version, french, all }
        : null;
}
