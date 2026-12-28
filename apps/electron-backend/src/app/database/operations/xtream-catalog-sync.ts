import { and, eq, inArray } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { XtreamCatalogSyncResult } from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import { insertCategoriesWithChoices } from './category-visibility';
import {
    normalizeXtreamCategories,
    type XtreamCategoryInput,
} from './category.operations';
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
    titlesInMemory,
    type SyncType,
    type XtreamIncomingTitles,
} from './xtream-catalog-difference';
import {
    importTitlesFirst,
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

// Moved out for the file's length (3B-COMPTE-NEUF-PREPARE), still given here.
export { emptyResult };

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
export async function applyXtreamCatalog(
    db: AppDatabase,
    playlistId: string,
    type: SyncType,
    categories: XtreamCategoryInput[],
    titles: XtreamIncomingTitles,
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
    // 3B-COMPTE-NEUF-PREPARE: a catalog no import ever filled — an account
    // restored by its backup, added by the phone, or taken back from a copy
    // with the titles of his favorites alone — is written whole, here.
    if (
        isNeverImportedStatus(status) &&
        !(await hasCatalogTitles(db, playlistId, type))
    ) {
        // Emptied since `canSyncCatalogApart`: the next update imports it.
        if (options.apart) return emptyResult('not-imported');
        const written = await importTitlesFirst(
            db,
            playlistId,
            type,
            categories,
            titles,
            control
        );
        return written
            ? { ...emptyResult(), ...written }
            : emptyResult('not-imported');
    }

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
    const keptByXtreamId = new Map(
        keptCategories.map((category) => [category.xtreamId, category])
    );
    const newCategories = [...incomingCategories.values()].filter(
        (category) => !keptByXtreamId.has(category.xtreamId)
    );
    const difference = titles.compare(
        [...incomingCategories.keys()].map((xtreamId) => ({
            id: keptByXtreamId.get(xtreamId)?.id,
            xtreamId,
        }))
    );
    const { keptCount, incomingCount, removed } = difference;
    if (keptCount === 0 && titles.none) return emptyResult();
    if (incomingCount === 0) return emptyResult('empty');
    if (
        !options.acceptShrunk &&
        keptCount >= XTREAM_SYNC_SHRINK_FLOOR &&
        incomingCount < keptCount * XTREAM_SYNC_MIN_KEPT_SHARE
    )
        return emptyResult('shrunk');

    const result = emptyResult();
    const favoritesOfType = and(
        eq(schema.favorites.playlistId, playlistId),
        eq(schema.favorites.type, type)
    );
    // As before a delete: what the kept rows prove of each favorite.
    reconcileFavoriteIdentity(db, favoritesOfType);
    // Idea 126: his titles the provider now has under another number, while
    // the kept rows still name them.
    const replaced = planReplacedTitles(
        db,
        playlistId,
        type,
        difference.kept,
        difference.incoming
    );

    // 1. Categories: the new ones (their hidden choice kept), then names.
    if (newCategories.length > 0) {
        await checkpointOperation(control);
        db.transaction((tx) =>
            insertCategoriesWithChoices(tx, playlistId, [...newCategories])
        );
        difference.placeNewCategories(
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
        );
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

    // 3. The rows changed: the provider's columns only.
    const { updated, renamed: renamedTitles } =
        await difference.writeChanged(control);
    result.updated = updated;

    // 4. The new rows, as an import writes them.
    const added = await difference.writeAdded(control);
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

/** From the provider's list whole in memory, as the PC reads it. */
export function syncXtreamCatalog(
    db: AppDatabase,
    playlistId: string,
    type: SyncType,
    categories: XtreamCategoryInput[],
    streams: Array<Record<string, unknown>>,
    control?: OperationControl,
    options: { readonly acceptShrunk?: boolean; readonly apart?: boolean } = {}
): Promise<XtreamCatalogSyncResult> {
    return applyXtreamCatalog(
        db,
        playlistId,
        type,
        categories,
        titlesInMemory(db, playlistId, type, streams),
        control,
        options
    );
}
