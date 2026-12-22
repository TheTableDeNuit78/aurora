import { eq, inArray } from 'drizzle-orm';
import { appState } from '@iptvnator/shared/database/schema';
import type { ServerStorage } from './server-storage';
import { serverUserState } from './server-user-state.table';

/** Where an Aurora of before kept the titles that did not answer (C246 a). */
export const RETIRED_MUTED_NAMESPACE = 'aurora-muted-titles';
export const RETIRED_MUTED_COUNTERS: readonly string[] = [
    'aurora:muted-revision',
    'aurora:muted-pruned',
];

/**
 * 3R-ENLEVER-NE-REPONDENT-PAS-F4 (Hugo, 18 Dec 2026 at 23:19): the PC and its
 * phone no longer share the titles that did not answer; what this server still
 * holds of them goes when it starts.
 */
export function forgetMutedTitles(storage: ServerStorage): void {
    const { db } = storage.database;
    db.delete(serverUserState)
        .where(eq(serverUserState.namespace, RETIRED_MUTED_NAMESPACE))
        .run();
    db.delete(appState)
        .where(inArray(appState.key, [...RETIRED_MUTED_COUNTERS]))
        .run();
}
