import type { XtreamCatalogUpdateOutcome } from '@iptvnator/shared/interfaces';

/**
 * 3R-NOUVEAUTES-ECRAN (C369 3 B, C371 1 A and 2 b; Hugo, 5 Dec 2026 at 20:59:
 * « je valide ta maquette ,2: B », his go at 21:03): the titles the new
 * titles' message says, for the « Nouveautés » page « Voir » opens. Kept
 * until the next update that brings new ones — after its cross, after a
 * relaunch —; a pass whose titles join a message still waiting or on screen
 * adds them. Pure, as `xtream-new-titles.ts`: nothing of Angular.
 */

/** Where the list lives (the renderer's `localStorage`). */
export const XTREAM_NEW_TITLES_LIST_KEY = 'xtream-new-titles-list';

/** Sent on `globalThis` once the list changed: the dashboard's link follows. */
export const XTREAM_NEW_TITLES_LIST_EVENT = 'xtream-new-titles-list';

/** Per account and kind: the page reads each title from the database. */
export const XTREAM_NEW_TITLES_LIST_MAX = 300;

/** The provider's ids of the films and series an update added. */
export interface XtreamNewTitleIds {
    readonly movies: readonly number[];
    readonly series: readonly number[];
}

export interface XtreamNewTitlesAccount extends XtreamNewTitleIds {
    readonly playlistId: string;
}

export interface XtreamNewTitlesList {
    /** When the last update that brought new titles ended (ms). */
    readonly at: number;
    readonly accounts: readonly XtreamNewTitlesAccount[];
}

type ListStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** The titles `countXtreamNewTitles` counts, by their provider's ids. */
export function xtreamNewTitleIds(
    outcome: XtreamCatalogUpdateOutcome
): XtreamNewTitleIds {
    const movies: number[] = [];
    const series: number[] = [];
    for (const type of outcome.types) {
        if (!type.downloaded || !type.applied || !(type.added > 0)) continue;
        const ids = type.addedIds ?? [];
        if (type.type === 'movie') movies.push(...ids);
        else if (type.type === 'series') series.push(...ids);
    }
    return { movies, series };
}

function idList(value: unknown): number[] | null {
    return Array.isArray(value) &&
        value.every((id) => typeof id === 'number' && Number.isFinite(id))
        ? (value as number[])
        : null;
}

function account(value: unknown): XtreamNewTitlesAccount | null {
    if (!value || typeof value !== 'object') return null;
    const { playlistId, movies, series } = value as Record<string, unknown>;
    const movieIds = idList(movies);
    const seriesIds = idList(series);
    return typeof playlistId === 'string' && movieIds && seriesIds
        ? { playlistId, movies: movieIds, series: seriesIds }
        : null;
}

/** The kept list; null when there is none, or it cannot be read. */
export function readXtreamNewTitlesList(
    storage: ListStorage | null | undefined
): XtreamNewTitlesList | null {
    try {
        const raw = storage?.getItem(XTREAM_NEW_TITLES_LIST_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        if (
            typeof parsed?.['at'] !== 'number' ||
            !Array.isArray(parsed['accounts'])
        )
            return null;
        const accounts = (parsed['accounts'] as unknown[]).map(account);
        return accounts.every((item) => item !== null)
            ? {
                  at: parsed['at'],
                  accounts: accounts as XtreamNewTitlesAccount[],
              }
            : null;
    } catch {
        return null;
    }
}

/** The newer ids first, each once, at most {@link XTREAM_NEW_TITLES_LIST_MAX}. */
function joinIds(newer: readonly number[], older: readonly number[]): number[] {
    return [...new Set([...newer, ...older])].slice(
        0,
        XTREAM_NEW_TITLES_LIST_MAX
    );
}

/**
 * Keeps a pass's new titles: `joined` — they join the message still waiting
 * or on screen — adds them to the list, newest first; else they replace it.
 * An account without ids (an older main process) keeps nothing. Never
 * throws: a full or refused storage keeps the list as it was.
 */
export function keepXtreamNewTitles(
    storage: ListStorage | null | undefined,
    pass: readonly XtreamNewTitlesAccount[],
    joined: boolean,
    at = Date.now()
): void {
    const fresh = pass.filter(
        (item) => item.movies.length + item.series.length > 0
    );
    if (!storage || fresh.length === 0) return;
    const before = joined
        ? (readXtreamNewTitlesList(storage)?.accounts ?? [])
        : [];
    const accounts = new Map<string, XtreamNewTitlesAccount>();
    for (const item of [...fresh, ...before]) {
        const kept = accounts.get(item.playlistId);
        accounts.set(item.playlistId, {
            playlistId: item.playlistId,
            movies: joinIds(kept?.movies ?? [], item.movies),
            series: joinIds(kept?.series ?? [], item.series),
        });
    }
    const list: XtreamNewTitlesList = { at, accounts: [...accounts.values()] };
    try {
        storage.setItem(XTREAM_NEW_TITLES_LIST_KEY, JSON.stringify(list));
    } catch {
        // A full storage: the page shows the list kept before.
        return;
    }
    if (typeof Event === 'function')
        globalThis.dispatchEvent?.(new Event(XTREAM_NEW_TITLES_LIST_EVENT));
}
