import type { XtreamCatalogSyncResult } from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import type { XtreamCategoryInput } from './category.operations';
import type { OperationControl } from './operation-control';
import { getAppState } from './playlist.operations';
import { hasCatalogTitles } from './titles-of-his';
import { isNeverImportedStatus } from './xtream-catalog-first-import';
import { emptyResult, syncXtreamCatalog } from './xtream-catalog-sync';
import { markSeriesBackdropsFilled } from './xtream-series-backdrop-fill';

/** The provider's answer as it came, read here in the worker; null when it is not a list. */
export function readXtreamListAnswer(answer: unknown): unknown[] | null {
    try {
        const list = ArrayBuffer.isView(answer)
            ? JSON.parse(new TextDecoder().decode(answer))
            : typeof answer === 'string'
              ? JSON.parse(answer)
              : answer;
        return Array.isArray(list) ? list : null;
    } catch {
        return null;
    }
}

/**
 * The update from the main process (R5, C207 b): the two lists' bytes, read
 * here, in the worker, as the series backdrop fill reads its list (C158 a).
 * An answer that is not a list (an error page, a refused login) changes
 * nothing. The series' list backdrops come with the update, so their fill has
 * nothing left to ask for this account. The options: `syncXtreamCatalog`'s.
 */
export async function syncXtreamCatalogAnswers(
    db: AppDatabase,
    playlistId: string,
    type: 'live' | 'movie' | 'series',
    categoriesAnswer: unknown,
    streamsAnswer: unknown,
    control?: OperationControl,
    options: { readonly acceptShrunk?: boolean; readonly apart?: boolean } = {}
): Promise<XtreamCatalogSyncResult> {
    const categories = readXtreamListAnswer(categoriesAnswer);
    const streams = readXtreamListAnswer(streamsAnswer);
    if (!categories || !streams) return emptyResult('invalid');
    const result = await syncXtreamCatalog(
        db,
        playlistId,
        type,
        categories as XtreamCategoryInput[],
        streams as Array<Record<string, unknown>>,
        control,
        options
    );
    if (type === 'series' && result.applied)
        await markSeriesBackdropsFilled(db, playlistId);
    return result;
}

/** The rows one commit holds in an update written apart. */
const ROWS_PER_COMMIT_APART = 1000;
/**
 * Between two of them. A real wait, as in `backup-heard-apart.ts`: SQLite
 * makes the other writer try again after 1, 2, 5, 10… ms, and without one the
 * base would almost never be open at that moment.
 */
const PAUSE_APART_MS = 10;

/** The same control, for an update written while the clicks write too. */
export function besideTheClicks(control: OperationControl): OperationControl {
    return {
        ...control,
        rowsPerTransaction: ROWS_PER_COMMIT_APART,
        checkpoint: async () => {
            await control.checkpoint?.();
            await new Promise((resolve) => setTimeout(resolve, PAUSE_APART_MS));
        },
    };
}

/** Whether this catalog's update goes by difference, never a first import. */
export async function canSyncCatalogApart(
    db: AppDatabase,
    playlistId: string,
    type: 'live' | 'movie' | 'series'
): Promise<boolean> {
    const status = await getAppState(
        db,
        `xtream-import-status:${playlistId}:${type}`
    );
    return (
        !isNeverImportedStatus(status) ||
        (await hasCatalogTitles(db, playlistId, type))
    );
}
