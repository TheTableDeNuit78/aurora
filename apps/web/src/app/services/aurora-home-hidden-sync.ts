import {
    AURORA_HOME_HIDDEN_EVENT,
    AURORA_HOME_HIDDEN_STORAGE_KEY,
    type SourceServerRequest,
    type SourceServerResponse,
} from '@iptvnator/shared/interfaces';
import {
    auroraHomeHiddenMarksOf,
    auroraHomeHiddenPass,
    auroraHomeHiddenWrite,
    isAuroraHomeHiddenSecond,
    isAuroraHomeHiddenTitle,
    parseAuroraHomeHiddenState,
    parseAuroraHomeHiddenStore,
    type AuroraHomeHiddenMarks,
    type AuroraHomeHiddenMemory,
    type AuroraHomeHiddenState,
} from '@iptvnator/shared/interfaces/aurora-sync';

/**
 * C277 b1 (Hugo, 1 Dec 2026 18:31), the phone's side: « Retirer de ton
 * accueil » done on the PC leaves the phone's Home too, and the phone's own
 * goes to the PC — through the PC's server, under the server's account ids,
 * which are the very ids of the phone's history rows. Revised titles come
 * back on their own: a mark only hides the view it was made on.
 */
export const AURORA_HOME_HIDDEN_SYNC_MS = 5_000;

export const auroraHomeHiddenMemoryKey = (instanceId: string) =>
    `aurora-home-hidden-sync:${instanceId}`;

export interface AuroraHomeHiddenSyncDeps {
    storage: Storage;
    request(request: SourceServerRequest): Promise<SourceServerResponse>;
    /** The server the phone is joined to; none: nothing to do yet. */
    instanceId(): string | null | undefined;
}

/** The server has no such route: an IPTVnator server, not a PC's. */
export class AuroraHomeHiddenRouteMissing extends Error {}

/** The last agreement kept on the phone; anything unreadable starts over. */
export function readAuroraHomeHiddenMemory(
    raw: string | null
): AuroraHomeHiddenMemory | null {
    if (!raw) return null;
    try {
        const memory = JSON.parse(raw) as AuroraHomeHiddenMemory;
        if (
            !memory ||
            !Number.isSafeInteger(memory.revision) ||
            memory.revision < 0 ||
            !Array.isArray(memory.known) ||
            memory.known.some((id) => typeof id !== 'string') ||
            !memory.marks ||
            typeof memory.marks !== 'object'
        )
            return null;
        const marks: AuroraHomeHiddenMarks = Object.create(null);
        for (const sourceId of Object.keys(memory.marks)) {
            const titles: unknown = memory.marks[sourceId];
            if (!titles || typeof titles !== 'object') return null;
            const kept: Record<string, number> = Object.create(null);
            for (const [title, second] of Object.entries(titles)) {
                if (!isAuroraHomeHiddenTitle(title)) return null;
                if (!isAuroraHomeHiddenSecond(second)) return null;
                kept[title] = second;
            }
            marks[sourceId] = kept;
        }
        return { revision: memory.revision, known: [...memory.known], marks };
    } catch {
        return null;
    }
}

/** One pass: how many marks it wrote here, or `offline` while not joined. */
export async function syncAuroraHomeHiddenOnce(
    deps: AuroraHomeHiddenSyncDeps
): Promise<number | 'offline'> {
    const instanceId = deps.instanceId();
    if (!instanceId) return 'offline';
    const call = async (
        request: SourceServerRequest
    ): Promise<AuroraHomeHiddenState> => {
        const response = await deps.request(request);
        if (response.status === 404) throw new AuroraHomeHiddenRouteMissing();
        if (response.status !== 200)
            throw new Error(`home hidden: ${response.status}`);
        const state = parseAuroraHomeHiddenState(response.body);
        if (!state) throw new Error('home hidden: unreadable answer');
        return state;
    };
    const { storage } = deps;
    const memoryKey = auroraHomeHiddenMemoryKey(instanceId);
    const result = await auroraHomeHiddenPass({
        read: (since) =>
            call({ operation: 'home-hidden-read', cursor: String(since) }),
        apply: (homeHidden) =>
            call({ operation: 'home-hidden-apply', homeHidden }),
        // The phone's rows carry the server's ids: every account it knows.
        sources: null,
        readLocal: async (sources) => {
            const all = auroraHomeHiddenMarksOf(
                parseAuroraHomeHiddenStore(
                    storage.getItem(AURORA_HOME_HIDDEN_STORAGE_KEY)
                )
            );
            const mine: AuroraHomeHiddenMarks = Object.create(null);
            for (const sourceId of sources)
                if (all[sourceId]) mine[sourceId] = all[sourceId];
            return mine;
        },
        // Read again right before writing: what the Home wrote meanwhile stays.
        writeLocal: async (incoming) => {
            const { next, added } = auroraHomeHiddenWrite(
                storage.getItem(AURORA_HOME_HIDDEN_STORAGE_KEY),
                incoming
            );
            if (next !== null)
                storage.setItem(AURORA_HOME_HIDDEN_STORAGE_KEY, next);
            return added;
        },
        memory: readAuroraHomeHiddenMemory(storage.getItem(memoryKey)),
    });
    // Kept only once the pass went through: a failed one starts from the last.
    storage.setItem(memoryKey, JSON.stringify(result.memory));
    return result.written;
}

export interface AuroraHomeHiddenSyncWindow extends Pick<
    Window,
    | 'setInterval'
    | 'clearInterval'
    | 'addEventListener'
    | 'removeEventListener'
    | 'dispatchEvent'
> {
    document: Pick<
        Document,
        'visibilityState' | 'addEventListener' | 'removeEventListener'
    >;
}

/**
 * Runs a pass every 5 s while the page is shown, when it comes back, and at
 * once when the Home takes titles off (its event), so the PC has them within
 * seconds. Tells the Home when a pass wrote marks. Stops for good on a server
 * without the route. Answers the stop.
 */
export function startAuroraHomeHiddenSync(
    win: AuroraHomeHiddenSyncWindow,
    deps: AuroraHomeHiddenSyncDeps
): () => void {
    let running = false;
    let again = false;
    let stopped = false;
    let own = false;
    const run = async () => {
        if (stopped || win.document.visibilityState !== 'visible') return;
        if (running) {
            again = true;
            return;
        }
        running = true;
        try {
            do {
                again = false;
                const written = await syncAuroraHomeHiddenOnce(deps);
                if (stopped) return;
                if (typeof written === 'number' && written > 0) {
                    own = true;
                    try {
                        win.dispatchEvent(new Event(AURORA_HOME_HIDDEN_EVENT));
                    } finally {
                        own = false;
                    }
                }
            } while (again);
        } catch (error) {
            // Server away: the next tick tries again; no route: never again.
            if (error instanceof AuroraHomeHiddenRouteMissing) stop();
        } finally {
            running = false;
        }
    };
    const onVisibility = () => void run();
    const onChanged = () => {
        if (!own) void run();
    };
    const timer = win.setInterval(() => void run(), AURORA_HOME_HIDDEN_SYNC_MS);
    win.document.addEventListener('visibilitychange', onVisibility);
    win.addEventListener(AURORA_HOME_HIDDEN_EVENT, onChanged);
    void run();
    function stop(): void {
        stopped = true;
        win.clearInterval(timer);
        win.document.removeEventListener('visibilitychange', onVisibility);
        win.removeEventListener(AURORA_HOME_HIDDEN_EVENT, onChanged);
    }
    return stop;
}
