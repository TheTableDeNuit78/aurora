import { and, eq, inArray } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { XtreamCatalogSyncResult } from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import { CONTENT_ROWS_PER_TRANSACTION } from './catalog-deletion';
import { insertCategoriesWithChoices } from './category-visibility';
import {
    normalizeXtreamCategories,
    type XtreamCategoryInput,
} from './category.operations';
import { contentPatchWriter, type ContentPatch } from './content-patch-writer';
import { toXtreamContentValue } from './content.operations';
import {
    reconcileCompletedFavoriteCatalog,
    reconcileFavoriteIdentity,
} from './favorite-catalog';
import {
    checkpointOperation,
    chunkValues,
    type OperationControl,
} from './operation-control';
import { getAppState } from './playlist.operations';
import {
    importXtreamCatalogFirst,
    isNeverImportedStatus,
} from './xtream-catalog-first-import';
import { emptyResult, newestAddedIds } from './xtream-catalog-sync-result';
import { forgetXtreamDetailAnswersFor } from './xtream-detail-answers.operations';
import { hasCatalogTitles } from './titles-of-his';
import { keepHistoryRecovery } from './xtream-history-recovery';
import {
    followReplacedTitles,
    planReplacedTitles,
} from './xtream-replaced-titles';
import {
    normalizeXtreamContentValues,
    writeXtreamContentValues,
    type XtreamContentValue,
} from './xtream-content-operation-steps';

type SyncType = 'live' | 'movie' | 'series';

/**
 * R5 (C207 b, Hugo, 29 Nov 2026): the catalog updated by difference, never
 * emptied. A row the provider still lists keeps its id, so its favorite, its
 * history and its playback position stay; a new one is added, a changed one
 * gets the provider's columns only, a gone one is removed.
 *
 * A list that keeps less than this share of the rows is not applied: a
 * provider that answers half a list must not take half the catalog away.
 */
export const XTREAM_SYNC_MIN_KEPT_SHARE = 0.8;
/** Below this many rows, a smaller list is applied as it is. */
export const XTREAM_SYNC_SHRINK_FLOOR = 50;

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

// Moved out for the file's length (3B-COMPTE-NEUF-PREPARE), still given here.
export { emptyResult };

/**
 * What the provider's row changes in the kept one, or null. A new title may
 * name another work (C145 d1): what was resolved for the old one (its TMDB
 * id, year, original title and a film's backdrop) is dropped with it, to be
 * resolved again when its sheet opens.
 */
export function xtreamProviderPatch(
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
 * Pairs the provider's rows with the kept ones: first on their category and
 * id, then, for what is left, on the id alone (a film moved to another
 * category keeps its row). A provider id listed twice in one category counts
 * once, as the import keeps it.
 */
export function pairXtreamRows(kept: KeptRow[], values: XtreamContentValue[]) {
    const keyOf = (categoryId: number, xtreamId: number) =>
        `${categoryId}:${xtreamId}`;
    const keptByKey = new Map(
        kept.map((row) => [keyOf(row.categoryId, row.xtreamId), row])
    );
    const incoming = new Map<string, XtreamContentValue>();
    for (const value of values) {
        const key = keyOf(value.categoryId, value.xtreamId);
        if (!incoming.has(key)) incoming.set(key, value);
    }
    const pairs: Array<{ row: KeptRow; value: XtreamContentValue }> = [];
    const unpaired: XtreamContentValue[] = [];
    for (const [key, value] of incoming) {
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
    return { pairs, added, removed, incomingCount: incoming.size };
}

/**
 * The daily update of one content type of one Xtream account (R5). Nothing is
 * written when a guard says no: an empty list (as idea 31 for M3U), a catalog
 * whose import failed, stopped or still runs, or a list that keeps less than
 * `XTREAM_SYNC_MIN_KEPT_SHARE` of the rows. Each step can run again: an
 * update cut in the middle finishes on the next one. A catalog never imported
 * and empty is imported whole (`importXtreamCatalogFirst`).
 *
 * A catalog can be completed and hold no title: the provider's list was empty
 * that day, or a deletion of the account stopped once its titles were gone.
 * The update fills it as soon as the provider lists titles: left alone,
 * « Rafraîchir » said « est à jour » over an empty page (Hugo, 28 Dec 2026:
 * « voir sil marche vraiment sur pc sans qu'il me dit oui »). Empty on both
 * sides, it is up to date.
 *
 * `acceptShrunk` (C221 c, Hugo, 30 Nov 2026: « Fais-le c. »): Hugo clicked
 * « Appliquer quand même » in the refusal of « Rafraîchir »; the short list
 * applies. Only that guard is lifted: an empty list still changes nothing.
 *
 * `apart` (5-ACTUALISER-CATALOGUE-A-PART-F3): run beside the app's worker, in
 * one of its own. A first import never is: its single transaction would keep
 * a star or a position waiting past SQLite's patience.
 */
export async function syncXtreamCatalog(
    db: AppDatabase,
    playlistId: string,
    type: SyncType,
    categories: XtreamCategoryInput[],
    streams: Array<Record<string, unknown>>,
    control?: OperationControl,
    options: { readonly acceptShrunk?: boolean; readonly apart?: boolean } = {}
): Promise<XtreamCatalogSyncResult> {
    const dbType = type === 'movie' ? 'movies' : type;
    const status = await getAppState(
        db,
        `xtream-import-status:${playlistId}:${type}`
    );
    if (status === 'importing' || status === 'failed' || status === 'cancelled')
        return emptyResult('not-imported');

    const keptCategories = db
        .select({
            id: schema.categories.id,
            xtreamId: schema.categories.xtreamId,
            name: schema.categories.name,
        })
        .from(schema.categories)
        .where(
            and(
                eq(schema.categories.playlistId, playlistId),
                eq(schema.categories.type, dbType)
            )
        )
        .all();
    const kept = db
        .select(providerColumns)
        .from(schema.content)
        .innerJoin(
            schema.categories,
            eq(schema.content.categoryId, schema.categories.id)
        )
        .where(
            and(
                eq(schema.categories.playlistId, playlistId),
                eq(schema.categories.type, dbType),
                eq(schema.content.type, type)
            )
        )
        .all() as KeptRow[];
    // 3B-COMPTE-NEUF-PREPARE: a catalog no import ever filled — an account
    // restored by its backup, added by the phone, or taken back from a copy
    // with the titles of his favorites alone — is written whole, here.
    if (
        isNeverImportedStatus(status) &&
        (kept.length === 0 || !(await hasCatalogTitles(db, playlistId, type)))
    ) {
        // Emptied since `canSyncCatalogApart`: the next update imports it.
        if (options.apart) return emptyResult('not-imported');
        const written = await importXtreamCatalogFirst(
            db,
            playlistId,
            type,
            categories,
            streams,
            control
        );
        return written
            ? { ...emptyResult(), ...written }
            : emptyResult('not-imported');
    }
    if (kept.length === 0 && streams?.length === 0) return emptyResult();

    // In the provider's order; a category listed twice counts once, the first.
    const incomingCategories = new Map<
        number,
        ReturnType<typeof normalizeXtreamCategories>[number]
    >();
    for (const category of normalizeXtreamCategories(
        playlistId,
        categories ?? [],
        dbType
    ))
        if (!incomingCategories.has(category.xtreamId))
            incomingCategories.set(category.xtreamId, category);
    if (incomingCategories.size === 0 || !streams?.length)
        return emptyResult('empty');

    // New categories get a stand-in id until they are written.
    const keptByXtreamId = new Map(
        keptCategories.map((category) => [category.xtreamId, category])
    );
    const newCategories = [...incomingCategories.values()].filter(
        (category) => !keptByXtreamId.has(category.xtreamId)
    );
    const standIn = new Map(
        newCategories.map((category, at) => [category.xtreamId, -(at + 1)])
    );
    const categoryIds = [...incomingCategories.values()].map((category) => ({
        id:
            keptByXtreamId.get(category.xtreamId)?.id ??
            (standIn.get(category.xtreamId) as number),
        xtreamId: category.xtreamId,
    }));
    const values = normalizeXtreamContentValues(
        streams,
        type,
        categoryIds,
        toXtreamContentValue
    );
    const { pairs, added, removed, incomingCount } = pairXtreamRows(
        kept,
        values
    );
    if (
        incomingCount === 0 ||
        (!options.acceptShrunk &&
            kept.length >= XTREAM_SYNC_SHRINK_FLOOR &&
            incomingCount < kept.length * XTREAM_SYNC_MIN_KEPT_SHARE)
    )
        return emptyResult(incomingCount === 0 ? 'empty' : 'shrunk');

    const result = emptyResult();
    const favoritesOfType = and(
        eq(schema.favorites.playlistId, playlistId),
        eq(schema.favorites.type, type)
    );
    // As before a delete: what the kept rows prove of each favorite.
    reconcileFavoriteIdentity(db, favoritesOfType);
    // Idea 126: his titles the provider now has under another number, while
    // the kept rows still name them.
    const replaced = planReplacedTitles(db, playlistId, type, kept, values);

    // 1. Categories: the new ones (their hidden choice kept), then names.
    if (newCategories.length > 0) {
        await checkpointOperation(control);
        db.transaction((tx) =>
            insertCategoriesWithChoices(tx, playlistId, [...newCategories])
        );
        const written = new Map(
            db
                .select({
                    id: schema.categories.id,
                    xtreamId: schema.categories.xtreamId,
                })
                .from(schema.categories)
                .where(
                    and(
                        eq(schema.categories.playlistId, playlistId),
                        eq(schema.categories.type, dbType),
                        inArray(
                            schema.categories.xtreamId,
                            newCategories.map((category) => category.xtreamId)
                        )
                    )
                )
                .all()
                .map((category) => [category.xtreamId, category.id])
        );
        const realId = new Map(
            [...standIn].map(([xtreamId, id]) => [
                id,
                written.get(xtreamId) as number,
            ])
        );
        for (const value of values)
            if (value.categoryId < 0)
                value.categoryId = realId.get(value.categoryId) as number;
        result.categoriesAdded = newCategories.length;
    }
    const renamed = keptCategories.filter((category) => {
        const incoming = incomingCategories.get(category.xtreamId);
        return incoming !== undefined && incoming.name !== category.name;
    });
    if (renamed.length > 0) {
        db.transaction((tx) => {
            for (const category of renamed)
                tx.update(schema.categories)
                    .set({
                        name: incomingCategories.get(category.xtreamId)?.name,
                    })
                    .where(eq(schema.categories.id, category.id))
                    .run();
        });
        result.categoriesRenamed = renamed.length;
    }

    // 2. The rows gone: their keys free before a moved row takes one. Their
    // history rows go with them (a cascade): a watched one first keeps the
    // account's history in the native journal, in the same transaction, for
    // the title's return and the backups (R5-historique).
    let historyKept = 0;
    for (const chunk of chunkValues(
        removed.map((row) => row.id),
        500
    )) {
        await checkpointOperation(control);
        db.transaction((tx) => {
            const watched = tx
                .select({ id: schema.recentlyViewed.contentId })
                .from(schema.recentlyViewed)
                .where(inArray(schema.recentlyViewed.contentId, chunk))
                .all().length;
            if (watched > 0) {
                keepHistoryRecovery(tx, playlistId, {
                    version: 1,
                    contentTypes: [type],
                    recentlyViewed: [],
                });
                historyKept += watched;
            }
            tx.delete(schema.content)
                .where(inArray(schema.content.id, chunk))
                .run();
        });
    }
    result.removed = removed.length;
    if (historyKept > 0) result.historyKept = historyKept;

    // 3. The rows changed: the provider's columns only, one prepared
    // statement per set of columns (3R-ACTUALISER-PREPARE-PAR-LIGNE-REGRESSION-F1).
    const renamedTitles: number[] = [];
    const patches = pairs.flatMap(({ row, value }) => {
        const patch = xtreamProviderPatch(row, value, type);
        if (patch?.title !== undefined) renamedTitles.push(row.xtreamId);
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
    result.updated = patches.length;

    // 4. The new rows, as an import writes them.
    if (added.length > 0) await writeXtreamContentValues(db, added, control);
    result.added = added.length;
    // The « Nouveautés » page reads them (3R-NOUVEAUTES-ECRAN); a channel never.
    if (type !== 'live' && added.length > 0)
        result.addedIds = newestAddedIds(added);

    // 5. The categories gone, now empty of the rows that moved away.
    const goneCategories = keptCategories
        .filter((category) => !incomingCategories.has(category.xtreamId))
        .map((category) => category.id);
    for (const chunk of chunkValues(goneCategories, 500)) {
        await checkpointOperation(control);
        db.delete(schema.categories)
            .where(inArray(schema.categories.id, chunk))
            .run();
    }
    result.categoriesRemoved = goneCategories.length;
    followReplacedTitles(db, playlistId, type, replaced);

    // 6. The kept sheets of a renamed or gone title; the favorites relinked.
    // As after an import (C145 d1), never a reason to fail the update.
    if (type !== 'live')
        await forgetXtreamDetailAnswersFor(
            db,
            playlistId,
            type === 'movie' ? 'vod' : 'series',
            [...renamedTitles, ...removed.map((row) => row.xtreamId)]
        ).catch((error) =>
            console.warn('Kept Xtream sheets not forgotten:', error)
        );
    await reconcileCompletedFavoriteCatalog(
        db,
        `xtream-import-status:${playlistId}:${type}`,
        'completed'
    );
    return result;
}
