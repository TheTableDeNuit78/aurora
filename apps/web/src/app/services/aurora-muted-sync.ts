import {
    type SourceServerRequest,
    type SourceServerResponse,
} from '@iptvnator/shared/interfaces';
import {
    AURORA_MUTED_KINDS,
    auroraMutedKey,
    auroraMutedPass,
    auroraMutedRebase,
    parseAuroraMutedList,
    parseAuroraMutedState,
    type AuroraMutedByKind,
    type AuroraMutedLists,
    type AuroraMutedMemory,
    type AuroraMutedState,
} from '@iptvnator/shared/interfaces/aurora-sync';

/**
 * C246 a, the phone's side: the ⚠ titles of the PC come to the phone's lists
 * — the very keys its screens read, so « Masquer ceux qui ne répondent pas »
 * hides them here too — and the phone's own changes go back. A screen open
 * takes them at its next load, as it takes the checker's.
 */
export const AURORA_MUTED_SYNC_MS = 15_000;

export const auroraMutedMemoryKey = (instanceId: string) =>
    `aurora-muted-sync:${instanceId}`;

export interface AuroraMutedSyncDeps {
    storage: Storage;
    request(request: SourceServerRequest): Promise<SourceServerResponse>;
    /** The server the phone is joined to; none: nothing to do yet. */
    instanceId(): string | null | undefined;
}

/** The server has no such route: an IPTVnator server, not a PC's. */
export class AuroraMutedRouteMissing extends Error {}

function readMemory(storage: Storage, key: string): AuroraMutedMemory | null {
    try {
        const saved = JSON.parse(
            storage.getItem(key) ?? 'null'
        ) as AuroraMutedMemory | null;
        return saved &&
            Number.isSafeInteger(saved.revision) &&
            Array.isArray(saved.known) &&
            saved.lists &&
            typeof saved.lists === 'object'
            ? saved
            : null;
    } catch {
        return null;
    }
}

/** One pass: 'done', or 'offline' while the phone is joined to no server. */
export async function syncAuroraMutedOnce(
    deps: AuroraMutedSyncDeps
): Promise<'done' | 'offline'> {
    const instanceId = deps.instanceId();
    if (!instanceId) return 'offline';
    const call = async (
        request: SourceServerRequest
    ): Promise<AuroraMutedState> => {
        const response = await deps.request(request);
        if (response.status === 404) throw new AuroraMutedRouteMissing();
        if (response.status !== 200)
            throw new Error(`muted titles: ${response.status}`);
        const state = parseAuroraMutedState(response.body);
        if (!state) throw new Error('muted titles: unreadable answer');
        return state;
    };
    const { storage } = deps;
    const memoryKey = auroraMutedMemoryKey(instanceId);
    const result = await auroraMutedPass({
        read: (since) =>
            call({ operation: 'muted-read', cursor: String(since) }),
        apply: (muted) => call({ operation: 'muted-apply', muted }),
        sources: null,
        readLocal: async (sources) => {
            const lists: AuroraMutedLists = Object.create(null);
            for (const sourceId of sources) {
                const byKind: AuroraMutedByKind<number[]> = {};
                for (const kind of AURORA_MUTED_KINDS)
                    byKind[kind] = parseAuroraMutedList(
                        storage.getItem(auroraMutedKey(sourceId, kind))
                    );
                lists[sourceId] = byKind;
            }
            return lists;
        },
        // One synchronous loop: the checker cannot write in between.
        writeLocal: async (writes) => {
            let changed = 0;
            for (const { sourceId, kind, read, target } of writes) {
                const key = auroraMutedKey(sourceId, kind);
                const raw = storage.getItem(key);
                const current = parseAuroraMutedList(raw);
                const next = auroraMutedRebase(target, read, current);
                if (raw === null && !next.length) continue;
                if (
                    raw !== null &&
                    next.length === current.length &&
                    next.every((id, index) => id === current[index])
                )
                    continue;
                storage.setItem(key, JSON.stringify(next));
                changed++;
            }
            return changed;
        },
        memory: readMemory(storage, memoryKey),
    });
    storage.setItem(memoryKey, JSON.stringify(result.memory));
    return 'done';
}

/**
 * Runs a pass now, then every 15 s while the page shows and when it shows
 * again; stops for good on a server without the route. Answers the stop.
 */
export function startAuroraMutedSync(
    win: Pick<Window, 'setInterval' | 'clearInterval'> & {
        document: Pick<
            Document,
            'visibilityState' | 'addEventListener' | 'removeEventListener'
        >;
    },
    deps: AuroraMutedSyncDeps
): () => void {
    let running = false;
    let stopped = false;
    const run = async () => {
        if (running || stopped || win.document.visibilityState !== 'visible')
            return;
        running = true;
        try {
            await syncAuroraMutedOnce(deps);
        } catch (error) {
            if (error instanceof AuroraMutedRouteMissing) stop();
            // Otherwise tried again at the next turn.
        } finally {
            running = false;
        }
    };
    const onVisibility = () => void run();
    const timer = win.setInterval(() => void run(), AURORA_MUTED_SYNC_MS);
    win.document.addEventListener('visibilitychange', onVisibility);
    function stop(): void {
        stopped = true;
        win.clearInterval(timer);
        win.document.removeEventListener('visibilitychange', onVisibility);
    }
    void run();
    return stop;
}
