import {
    AURORA_TITLE_LISTS_EVENT,
    AURORA_TITLE_LISTS_STORAGE_KEY,
    type SourceServerRequest,
} from '@iptvnator/shared/interfaces';
import {
    auroraTitleListsPass,
    auroraTitleListsText,
    mergeAuroraTitleLists,
    parseAuroraTitleLists,
    parseAuroraTitleListsState,
    type AuroraTitleListsMemory,
} from '@iptvnator/shared/interfaces/aurora-sync';
import type { AuroraHomeHiddenSyncDeps } from './aurora-home-hidden-sync';
import {
    AuroraSyncRouteMissing,
    startAuroraPageSync,
    type AuroraPageSyncWindow,
} from './aurora-page-sync';

/**
 * Idea 122 (Hugo, 22 Dec 2026), the phone's side: his lists of films and
 * series are the PC's, both ways, through the PC's server — under the
 * server's account ids, which are the phone's own. Nothing is kept between
 * two openings of the page: the first pass reads the server's lists whole,
 * and a merge done twice changes nothing.
 */
export function startAuroraTitleListsSync(
    win: AuroraPageSyncWindow,
    deps: AuroraHomeHiddenSyncDeps
): () => void {
    const { storage } = deps;
    let agreed: { with: string; memory: AuroraTitleListsMemory } | null = null;
    const kept = () =>
        parseAuroraTitleLists(storage.getItem(AURORA_TITLE_LISTS_STORAGE_KEY));
    const call = async (request: SourceServerRequest) => {
        const { status, body } = await deps.request(request);
        if (status === 404) throw new AuroraSyncRouteMissing();
        const state = status === 200 ? parseAuroraTitleListsState(body) : null;
        if (!state) throw new Error(`title lists: ${status}`);
        return state;
    };
    return startAuroraPageSync(win, AURORA_TITLE_LISTS_EVENT, async () => {
        const instanceId = deps.instanceId();
        if (!instanceId) return false;
        const { memory, written } = await auroraTitleListsPass({
            read: (since) =>
                call({ operation: 'title-lists-read', cursor: String(since) }),
            apply: (titleLists) =>
                call({ operation: 'title-lists-apply', titleLists }),
            readLocal: async () => kept(),
            // Read again right before writing: a gesture made meanwhile stays.
            writeLocal: async (theirs) =>
                storage.setItem(
                    AURORA_TITLE_LISTS_STORAGE_KEY,
                    auroraTitleListsText(mergeAuroraTitleLists(kept(), theirs))
                ),
            memory: agreed?.with === instanceId ? agreed.memory : null,
        });
        // Agreed only once the pass went through: a failed one starts over.
        agreed = { with: instanceId, memory };
        return written;
    });
}
