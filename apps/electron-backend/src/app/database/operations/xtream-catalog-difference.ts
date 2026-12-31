import { and, eq } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { NamedTitle } from '@iptvnator/shared/interfaces/replaced-titles';
import type { AppDatabase } from '../database.types';
import { CONTENT_ROWS_PER_TRANSACTION } from './catalog-deletion';
import { contentPatchWriter, type ContentPatch } from './content-patch-writer';
import { toXtreamContentValue } from './content.operations';
import {
    checkpointOperation,
    chunkValues,
    type OperationControl,
} from './operation-control';
import {
    contentChunkWriter,
    INSERT_ROWS_PER_STATEMENT,
    normalizeXtreamContentValues,
    writeXtreamContentValues,
    type XtreamContentValue,
} from './xtream-content-operation-steps';
import type { NamedTitles } from './xtream-replaced-titles';

export type SyncType = 'live' | 'movie' | 'series';

/** A category, and the provider's number for it. */
export interface CategoryPlace {
    readonly id: number;
    readonly xtreamId: number;
}

/**
 * The provider's list against the kept rows, everything the update asks of
 * it. The update itself (`applyXtreamCatalog`) is written once; the list waits
 * in the PC's memory, or in the phone's base (`phone-waiting-list.ts`).
 */
export interface XtreamCatalogDifference {
    readonly keptCount: number;
    /** One per category and number, those of a listed category only. */
    readonly incomingCount: number;
    readonly kept: Pick<NamedTitles, 'numbered'>;
    readonly incoming: NamedTitles;
    readonly removed: readonly {
        readonly id: number;
        readonly xtreamId: number;
    }[];
    /** The new categories are written: their rows may be too. */
    placeNewCategories(written: readonly CategoryPlace[]): void;
    /** The provider's columns only; the numbers of the titles renamed. */
    writeChanged(
        control?: OperationControl
    ): Promise<{ updated: number; renamed: number[] }>;
    writeAdded(
        control?: OperationControl
    ): Promise<readonly { xtreamId: number; added: string | null }[]>;
}

/** Where the provider's titles wait for the update. */
export interface XtreamIncomingTitles {
    /** The provider lists no title at all: one of no listed category is one. */
    readonly none: boolean;
    /** A first import, inside its transaction; how many titles it holds. */
    writeAll(
        tx: Pick<AppDatabase, 'insert' | 'run' | 'get'>,
        written: readonly CategoryPlace[]
    ): number;
    /** `listed`: the provider's categories, those not written yet without an id. */
    compare(
        listed: readonly { id?: number; xtreamId: number }[]
    ): XtreamCatalogDifference;
}

/** The columns the provider's lists give, compared and written. */
const providerColumns = {
    id: schema.content.id,
    categoryId: schema.content.categoryId,
    xtreamId: schema.content.xtreamId,
    title: schema.content.title,
    rating: schema.content.rating,
    added: schema.content.added,
    posterUrl: schema.content.posterUrl,
    backdropUrl: schema.content.backdropUrl,
    epgChannelId: schema.content.epgChannelId,
    tvArchive: schema.content.tvArchive,
    tvArchiveDuration: schema.content.tvArchiveDuration,
    directSource: schema.content.directSource,
};

type KeptRow = {
    id: number;
    categoryId: number;
    xtreamId: number;
    title: string;
    rating: string | null;
    added: string | null;
    posterUrl: string | null;
    backdropUrl: string | null;
    epgChannelId: string | null;
    tvArchive: number | null;
    tvArchiveDuration: number | null;
    directSource: string | null;
};

/**
 * What the provider's row changes in the kept one, or null. A new title may
 * name another work (C145 d1): what was resolved for the old one (its TMDB
 * id, year, original title and a film's backdrop) is dropped with it, to be
 * resolved again when its sheet opens.
 */
function xtreamProviderPatch(
    row: KeptRow,
    value: XtreamContentValue,
    type: SyncType
): ContentPatch | null {
    const patch: ContentPatch = {};
    if (row.categoryId !== value.categoryId)
        patch.categoryId = value.categoryId;
    if (row.title !== value.title) {
        patch.title = value.title;
        patch.tmdbId = null;
        patch.releaseYear = null;
        patch.originalTitle = null;
        if (type === 'movie') patch.backdropUrl = null;
    }
    if ((row.rating ?? '') !== value.rating) patch.rating = value.rating;
    if ((row.added ?? '') !== value.added) patch.added = value.added;
    if ((row.posterUrl ?? '') !== value.posterUrl)
        patch.posterUrl = value.posterUrl;
    // A series' list backdrop (H26 4-8); without one, the account's fill keeps its own.
    if (
        type === 'series' &&
        value.backdropUrl &&
        row.backdropUrl !== value.backdropUrl
    )
        patch.backdropUrl = value.backdropUrl;
    if (type === 'live') {
        if (row.epgChannelId !== (value.epgChannelId ?? null))
            patch.epgChannelId = value.epgChannelId ?? null;
        if (row.tvArchive !== (value.tvArchive ?? null))
            patch.tvArchive = value.tvArchive ?? null;
        if (row.tvArchiveDuration !== (value.tvArchiveDuration ?? null))
            patch.tvArchiveDuration = value.tvArchiveDuration ?? null;
        if (row.directSource !== (value.directSource ?? null))
            patch.directSource = value.directSource ?? null;
    }
    return Object.keys(patch).length > 0 ? patch : null;
}

/**
 * One per category and number, the first, as an import keeps it. The name of
 * one left out is no row's: a favorite that followed it got another film.
 */
function oncePerPlace(
    values: readonly XtreamContentValue[]
): XtreamContentValue[] {
    const once = new Map<string, XtreamContentValue>();
    for (const value of values) {
        const key = placeKey(value);
        if (!once.has(key)) once.set(key, value);
    }
    return [...once.values()];
}

const placeKey = (row: { categoryId: number; xtreamId: number }) =>
    `${row.categoryId}:${row.xtreamId}`;

/**
 * Pairs the provider's rows with the kept ones: first on their category and
 * id, then, for what is left, on the id alone (a film moved to another
 * category keeps its row).
 */
function pairXtreamRows(kept: KeptRow[], values: XtreamContentValue[]) {
    const keptByKey = new Map(kept.map((row) => [placeKey(row), row]));
    const pairs: Array<{ row: KeptRow; value: XtreamContentValue }> = [];
    const unpaired: XtreamContentValue[] = [];
    for (const value of values) {
        const key = placeKey(value);
        const row = keptByKey.get(key);
        if (row) {
            pairs.push({ row, value });
            keptByKey.delete(key);
        } else {
            unpaired.push(value);
        }
    }
    const leftByXtreamId = new Map<number, KeptRow[]>();
    for (const row of keptByKey.values()) {
        const rows = leftByXtreamId.get(row.xtreamId) ?? [];
        rows.push(row);
        leftByXtreamId.set(row.xtreamId, rows);
    }
    const added: XtreamContentValue[] = [];
    for (const value of unpaired) {
        const row = leftByXtreamId.get(value.xtreamId)?.shift();
        if (row) pairs.push({ row, value });
        else added.push(value);
    }
    const removed = [...leftByXtreamId.values()].flat();
    return { pairs, added, removed };
}

const namedIn = (rows: readonly NamedTitle[]): NamedTitles => ({
    all: () => rows,
    numbered: (xtreamIds) => rows.filter((row) => xtreamIds.has(row.xtreamId)),
});

/** The PC's: both lists whole in the worker's memory. */
export function titlesInMemory(
    db: AppDatabase,
    playlistId: string,
    type: SyncType,
    streams: Array<Record<string, unknown>>
): XtreamIncomingTitles {
    const valuesIn = (places: readonly CategoryPlace[]) =>
        oncePerPlace(
            normalizeXtreamContentValues(
                streams ?? [],
                type,
                [...places],
                toXtreamContentValue
            )
        );
    return {
        none: streams?.length === 0,
        writeAll: (tx, written) => {
            const values = valuesIn(written);
            // The full chunks share one statement (as `writeXtreamContentValues`),
            // each far below SQLite's limit.
            const writeChunk = contentChunkWriter(db);
            for (const chunk of chunkValues(values, INSERT_ROWS_PER_STATEMENT))
                writeChunk(tx, chunk);
            return values.length;
        },
        compare: (listed) => {
            const kept = keptRows(db, playlistId, type);
            // New categories get a stand-in id until they are written.
            const standIns = new Map<number, number>();
            const places = listed.map(({ id, xtreamId }) => {
                if (id !== undefined) return { id, xtreamId };
                const standIn = -(standIns.size + 1);
                standIns.set(standIn, xtreamId);
                return { id: standIn, xtreamId };
            });
            const values = valuesIn(places);
            const paired = pairXtreamRows(kept, values);
            return {
                keptCount: kept.length,
                incomingCount: values.length,
                kept: namedIn(kept),
                incoming: namedIn(values),
                removed: paired.removed,
                placeNewCategories: (written) => {
                    const idOf = new Map(
                        written.map(({ id, xtreamId }) => [xtreamId, id])
                    );
                    for (const value of values) {
                        const xtreamId = standIns.get(value.categoryId);
                        if (xtreamId !== undefined)
                            value.categoryId = idOf.get(xtreamId) as number;
                    }
                },
                writeChanged: (control) =>
                    writePatches(db, type, paired.pairs, control),
                writeAdded: async (control) => {
                    if (paired.added.length > 0)
                        await writeXtreamContentValues(
                            db,
                            paired.added,
                            control
                        );
                    return paired.added;
                },
            };
        },
    };
}

function keptRows(
    db: AppDatabase,
    playlistId: string,
    type: SyncType
): KeptRow[] {
    return db
        .select(providerColumns)
        .from(schema.content)
        .innerJoin(
            schema.categories,
            eq(schema.content.categoryId, schema.categories.id)
        )
        .where(
            and(
                eq(schema.categories.playlistId, playlistId),
                eq(schema.categories.type, type === 'movie' ? 'movies' : type),
                eq(schema.content.type, type)
            )
        )
        .all() as KeptRow[];
}

/**
 * One prepared statement per set of columns
 * (3R-ACTUALISER-PREPARE-PAR-LIGNE-REGRESSION-F1).
 */
async function writePatches(
    db: AppDatabase,
    type: SyncType,
    pairs: readonly { row: KeptRow; value: XtreamContentValue }[],
    control?: OperationControl
): Promise<{ updated: number; renamed: number[] }> {
    const renamed: number[] = [];
    const patches = pairs.flatMap(({ row, value }) => {
        const patch = xtreamProviderPatch(row, value, type);
        if (patch?.title !== undefined) renamed.push(row.xtreamId);
        return patch ? [{ id: row.id, patch }] : [];
    });
    const writePatch = contentPatchWriter(db);
    for (const chunk of chunkValues(
        patches,
        control?.rowsPerTransaction ?? CONTENT_ROWS_PER_TRANSACTION
    )) {
        await checkpointOperation(control);
        db.transaction(() => {
            for (const { id, patch } of chunk) writePatch(id, patch);
        });
    }
    return { updated: patches.length, renamed };
}
