import type { XtreamCatalogSyncResult } from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import type { XtreamCategoryInput } from './category.operations';
import type { OperationControl } from './operation-control';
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
 * nothing left to ask for this account. `acceptShrunk`: Hugo's click on
 * « Appliquer quand même » (C221 c), a short list applied.
 */
export async function syncXtreamCatalogAnswers(
    db: AppDatabase,
    playlistId: string,
    type: 'live' | 'movie' | 'series',
    categoriesAnswer: unknown,
    streamsAnswer: unknown,
    control?: OperationControl,
    acceptShrunk = false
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
        { acceptShrunk }
    );
    if (type === 'series' && result.applied)
        await markSeriesBackdropsFilled(db, playlistId);
    return result;
}
