import { and, asc, eq, gt, sql } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database.types';
import {
    checkpointOperation,
    chunkValues,
    type OperationControl,
} from './operation-control';
import { getAppState, setAppState } from './playlist.operations';

/**
 * C158 a (Hugo, 27 Nov 2026 at 16:16: « C158A »): the series imported before
 * H26 4-8 kept no backdrop of their list — an import writes into an empty
 * catalogue only (`saveContent`), and a completed catalogue is read from
 * SQLite, never asked again. Once per account, the main process asks the list
 * again and the worker writes each series' list backdrop where its row has
 * none; the detail's backdrop, already written, stays. Then the account is
 * marked done, as an import that kept the backdrops itself marks it.
 */
export const SERIES_BACKDROP_FILL_DONE = 'done';

/**
 * Rows written per transaction; the worker yields between two, so a request
 * of the screen (a sheet opened meanwhile) waits behind one batch at most.
 * Measured on a catalogue of Hugo's size (27 Nov 2026): 1 000 rows held the
 * worker 60-90 ms; 100 rows written by their id, a few.
 */
export const SERIES_BACKDROP_FILL_ROWS_PER_TRANSACTION = 100;

/** Rows read per step while looking for the series without a backdrop. */
export const SERIES_BACKDROP_FILL_ROWS_PER_READ = 2_000;

export function seriesBackdropFillKey(playlistId: string): string {
    return `xtream-series-backdrop-fill:${playlistId}`;
}

/**
 * H26 4-8 (27 Nov 2026): a series' list item sends its backdrop as its
 * detail does — `backdrop_path`, an array of addresses or one address — so
 * the sheet can show it before the detail comes (the web app does, from the
 * same field: `serial-details-preview.ts`). The first non-empty one: a blank
 * first entry would leave the sheet without one (the detail's patch takes the
 * first as it is, `xtream-content-metadata.util.ts`).
 */
export function seriesListBackdrop(value: unknown): string | undefined {
    const addresses = Array.isArray(value) ? value : [value];
    for (const address of addresses) {
        const trimmed = typeof address === 'string' ? address.trim() : '';
        if (trimmed) return trimmed;
    }
    return undefined;
}

/** Each listed series' id and first backdrop; the others are left out. */
export function seriesListBackdrops(
    list: readonly unknown[]
): [number, string][] {
    const pairs: [number, string][] = [];
    for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const source = item as { series_id?: unknown; backdrop_path?: unknown };
        const xtreamId = Number.parseInt(String(source.series_id ?? ''), 10);
        if (!Number.isSafeInteger(xtreamId) || xtreamId <= 0) continue;
        const backdrop = seriesListBackdrop(source.backdrop_path);
        if (backdrop) pairs.push([xtreamId, backdrop]);
    }
    return pairs;
}

export async function markSeriesBackdropsFilled(
    db: AppDatabase,
    playlistId: string
): Promise<void> {
    await setAppState(
        db,
        seriesBackdropFillKey(playlistId),
        SERIES_BACKDROP_FILL_DONE
    );
}

async function seriesCatalogueCompleted(
    db: AppDatabase,
    playlistId: string
): Promise<boolean> {
    return (
        (await getAppState(db, `xtream-import-status:${playlistId}:series`)) ===
        'completed'
    );
}

/** An account the fill asks the list of. */
export interface SeriesBackdropFillAccount {
    readonly playlistId: string;
    readonly serverUrl: string;
    readonly username: string;
    readonly password: string;
    /** The source's own user agent, as its catalog requests send it. */
    readonly userAgent: string | null;
}

/**
 * The Xtream accounts whose series still wait for their list's backdrops:
 * credentials kept, the series catalogue completed and not empty, not done.
 */
export async function accountsNeedingSeriesBackdrops(
    db: AppDatabase
): Promise<SeriesBackdropFillAccount[]> {
    const accounts = await db
        .select({
            id: schema.playlists.id,
            serverUrl: schema.playlists.serverUrl,
            username: schema.playlists.username,
            password: schema.playlists.password,
            userAgent: schema.playlists.userAgent,
        })
        .from(schema.playlists)
        .where(eq(schema.playlists.type, 'xtream'));

    const result: SeriesBackdropFillAccount[] = [];
    for (const account of accounts) {
        if (!account.serverUrl || !account.username || !account.password)
            continue;
        if (
            (await getAppState(db, seriesBackdropFillKey(account.id))) ===
            SERIES_BACKDROP_FILL_DONE
        )
            continue;
        if (!(await seriesCatalogueCompleted(db, account.id))) continue;
        const series = await db
            .select({ id: schema.content.id })
            .from(schema.content)
            .innerJoin(
                schema.categories,
                eq(schema.content.categoryId, schema.categories.id)
            )
            .where(
                and(
                    eq(schema.categories.playlistId, account.id),
                    eq(schema.categories.type, 'series'),
                    eq(schema.content.type, 'series')
                )
            )
            .limit(1);
        if (series.length === 0) continue;
        result.push({
            playlistId: account.id,
            serverUrl: account.serverUrl,
            username: account.username,
            password: account.password,
            userAgent: account.userAgent?.trim() || null,
        });
    }
    return result;
}

export interface SeriesBackdropFillResult {
    /** Rows that had no backdrop and got the list's. */
    readonly filled: number;
    /** Whether the account is marked done now. */
    readonly done: boolean;
}

/**
 * Writes the list's backdrops of `playlistId`'s series where a row has none,
 * then marks the account done. `answer` is the provider's `get_series`
 * answer as it came, read here, in the worker: the list never travels to the
 * renderer, and the main process only passes its bytes on. Nothing is marked
 * when the answer is not a list (an error page: asked again at the next
 * start), nor when the catalogue stops being
 * completed on the way (a refresh empties and imports it again; its import
 * keeps the backdrops and marks the account itself).
 */
export async function fillSeriesBackdrops(
    db: AppDatabase,
    playlistId: string,
    answer: Uint8Array | string,
    control?: OperationControl
): Promise<SeriesBackdropFillResult> {
    if (
        (await getAppState(db, seriesBackdropFillKey(playlistId))) ===
        SERIES_BACKDROP_FILL_DONE
    )
        return { filled: 0, done: true };
    let list: unknown;
    try {
        // The bytes as the provider sent them: decoded here, in the worker,
        // not on the main process's thread (a leading BOM is dropped).
        list = JSON.parse(
            typeof answer === 'string'
                ? answer
                : new TextDecoder().decode(answer)
        );
    } catch {
        return { filled: 0, done: false };
    }
    if (!Array.isArray(list)) return { filled: 0, done: false };
    const backdrops = new Map(seriesListBackdrops(list));

    // The account's series without a backdrop, read by id in short steps,
    // the worker yielding between two.
    const missing: [number, string][] = [];
    for (let after = 0; ;) {
        await checkpointOperation(control);
        if (!(await seriesCatalogueCompleted(db, playlistId)))
            return { filled: 0, done: false };
        const rows = await db
            .select({
                id: schema.content.id,
                xtreamId: schema.content.xtreamId,
            })
            .from(schema.content)
            .innerJoin(
                schema.categories,
                eq(schema.content.categoryId, schema.categories.id)
            )
            .where(
                and(
                    eq(schema.categories.playlistId, playlistId),
                    eq(schema.categories.type, 'series'),
                    eq(schema.content.type, 'series'),
                    gt(schema.content.id, after),
                    sql`(${schema.content.backdropUrl} IS NULL OR ${schema.content.backdropUrl} = '')`
                )
            )
            .orderBy(asc(schema.content.id))
            .limit(SERIES_BACKDROP_FILL_ROWS_PER_READ);
        for (const row of rows) {
            const backdrop = backdrops.get(row.xtreamId);
            if (backdrop) missing.push([row.id, backdrop]);
        }
        if (rows.length < SERIES_BACKDROP_FILL_ROWS_PER_READ) break;
        after = rows[rows.length - 1].id;
    }

    // Written by their id (AUTOINCREMENT: a refresh's rows never reuse one);
    // a backdrop a detail wrote meanwhile stays.
    // Drizzle's .set() takes no bare Placeholder (favorites.operations.ts).
    const fill = db
        .update(schema.content)
        .set({ backdropUrl: sql<string>`${sql.placeholder('backdrop')}` })
        .where(
            and(
                eq(schema.content.id, sql.placeholder('id')),
                sql`(backdrop_url IS NULL OR backdrop_url = '')`
            )
        )
        .prepare();

    let filled = 0;
    for (const chunk of chunkValues(
        missing,
        SERIES_BACKDROP_FILL_ROWS_PER_TRANSACTION
    )) {
        await checkpointOperation(control);
        if (!(await seriesCatalogueCompleted(db, playlistId)))
            return { filled, done: false };
        filled += await db.transaction(() => {
            let changed = 0;
            for (const [id, backdrop] of chunk) {
                changed += fill.run({ id, backdrop }).changes;
            }
            return changed;
        });
    }
    if (!(await seriesCatalogueCompleted(db, playlistId)))
        return { filled, done: false };
    await markSeriesBackdropsFilled(db, playlistId);
    return { filled, done: true };
}
