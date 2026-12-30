import type { XtreamCatalogSyncResult } from '@iptvnator/shared/interfaces';
import {
    type ListBody,
    NotAListError,
    readListRows,
} from '@iptvnator/shared/interfaces/phone-list-reader';
import type { AppDatabase } from '../../database/database.types';
import type { XtreamCategoryInput } from '../../database/operations/category.operations';
import {
    checkpointOperation,
    type OperationControl,
} from '../../database/operations/operation-control';
import type { SyncType } from '../../database/operations/xtream-catalog-difference';
import {
    applyXtreamCatalog,
    emptyResult,
} from '../../database/operations/xtream-catalog-sync';
import { markSeriesBackdropsFilled } from '../../database/operations/xtream-series-backdrop-fill';
import {
    dropWaitingList,
    openWaitingList,
    titlesInTheBase,
    waitingListWriter,
} from './phone-waiting-list';

/** Asks the provider for one of the two lists, when its turn comes. */
export type AskProviderList = (
    list: 'categories' | 'titles'
) => Promise<ListBody>;

/** The two lists, wherever they are, each opened when its turn comes. */
export interface ListsToRead {
    categories(): Promise<XtreamCategoryInput[]>;
    titles(): AsyncIterable<unknown[]>;
}

let before: Promise<unknown> = Promise.resolve();

/** The provider's own answers, read as they come (4.13). */
export function updatePhoneCatalog(
    db: AppDatabase,
    playlistId: string,
    type: SyncType,
    ask: AskProviderList,
    control?: OperationControl,
    options?: { readonly acceptShrunk?: boolean }
): Promise<XtreamCatalogSyncResult> {
    const lists: ListsToRead = {
        categories: async () => {
            const categories: XtreamCategoryInput[] = [];
            for await (const rows of readListRows(await ask('categories')))
                categories.push(...(rows as XtreamCategoryInput[]));
            return categories;
        },
        titles: async function* () {
            yield* readListRows(await ask('titles'));
        },
    };
    return updateFromLists(db, playlistId, type, lists, control, options);
}

/**
 * The update of one content type of one account, on the phone (4.13): the
 * rules of the PC (`applyXtreamCatalog`), and never a whole list in memory. A
 * list that stops midway, or that is not one, changes nothing.
 *
 * One at a time, asked for at its turn: there is one waiting list, and the
 * account's place at the provider is not taken twice.
 */
export function updateFromLists(
    db: AppDatabase,
    playlistId: string,
    type: SyncType,
    lists: ListsToRead,
    control?: OperationControl,
    options: { readonly acceptShrunk?: boolean } = {}
): Promise<XtreamCatalogSyncResult> {
    const update = async () => {
        await checkpointOperation(control);
        try {
            const categories = await lists.categories();
            openWaitingList(db);
            const keep = waitingListWriter(db, type, categories);
            let listed = 0;
            for await (const rows of lists.titles()) {
                listed += rows.length;
                keep(rows);
                await checkpointOperation(control);
            }

            const result = await applyXtreamCatalog(
                db,
                playlistId,
                type,
                categories,
                titlesInTheBase(db, playlistId, type, listed),
                control,
                options
            );
            if (type === 'series' && result.applied)
                await markSeriesBackdropsFilled(db, playlistId);
            return result;
        } catch (error) {
            if (error instanceof NotAListError) return emptyResult('invalid');
            throw error;
        } finally {
            leaveNothingWaiting(db);
        }
    };
    const mine = before.then(update);
    before = mine.catch(() => undefined);
    return mine;
}

/** What went wrong before is the error to tell; the next update drops them too. */
function leaveNothingWaiting(db: AppDatabase): void {
    try {
        dropWaitingList(db);
    } catch {
        /* the base no longer answers */
    }
}
