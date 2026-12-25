import {
    AURORA_HOME_HIDDEN_EVENT,
    AURORA_HOME_HIDDEN_STORAGE_KEY,
    HOSTED_MIRROR_HEADER,
} from '@iptvnator/shared/interfaces';
import {
    auroraHomeHiddenMarksOf,
    auroraHomeHiddenPass,
    auroraHomeHiddenWrite,
    parseAuroraHomeHiddenState,
    parseAuroraHomeHiddenStore,
    type AuroraHomeHiddenMarks,
    type AuroraHomeHiddenMemory,
    type AuroraHomeHiddenState,
} from '@iptvnator/shared/interfaces/aurora-sync';

/**
 * C277 b1 (Hugo, 1 Dec 2026 18:31): « Retirer de ton accueil » of the PC's
 * accounts, with its own server — where the phone takes the PC's marks and
 * gives its own. The Home page keeps its marks in the PC page's
 * `localStorage`, under the PC's account ids: a pass reads them there, and
 * writes the server's back only if the list is still the one it read (one
 * synchronous script); otherwise it merges again on what the page holds now,
 * so what the page wrote meanwhile always stays.
 */
export interface HomeHiddenMirrorMemory extends AuroraHomeHiddenMemory {
    /** The server the revision belongs to: another one starts over. */
    instanceId: string;
}

/** The PC page (Electron's `webContents`). */
export interface HomeHiddenPage {
    executeJavaScript(code: string): Promise<unknown>;
}

export interface HomeHiddenMirrorDeps {
    apiUrl: string;
    code: string;
    instanceId: string;
    /** The PC's Xtream accounts on the server: PC id and the server's id. */
    accounts(): Promise<{ pcId: string; remoteId: string }[]>;
    page(): HomeHiddenPage | null;
    memory(): HomeHiddenMirrorMemory | null | undefined;
    keep(memory: HomeHiddenMirrorMemory): void;
    fetch?: typeof fetch;
}

/** Tries of one write while the page keeps writing its list. */
export const HOME_HIDDEN_WRITE_TRIES = 3;

/** The page's list, raw. */
export function homeHiddenReadScript(): string {
    return `localStorage.getItem(${JSON.stringify(AURORA_HOME_HIDDEN_STORAGE_KEY)})`;
}

/**
 * Writes `next` if the list is still `expected`, then tells the page's Home
 * to read it again; answers `{ written: true }`, or `{ raw }`: the list the
 * page holds now.
 */
export function homeHiddenWriteScript(
    expected: string | null,
    next: string
): string {
    return pageListWriteScript(
        AURORA_HOME_HIDDEN_STORAGE_KEY,
        AURORA_HOME_HIDDEN_EVENT,
        expected,
        next
    );
}

/** The same for any list of the page: its key, and what tells it moved. */
export function pageListWriteScript(
    key: string,
    event: string,
    expected: string | null,
    next: string
): string {
    return `(() => {
    const key = ${JSON.stringify(key)};
    const raw = localStorage.getItem(key);
    if (raw !== ${JSON.stringify(expected)}) return { raw };
    localStorage.setItem(key, ${JSON.stringify(next)});
    if (typeof window !== 'undefined')
        window.dispatchEvent(new window.Event(${JSON.stringify(event)}));
    return { written: true };
})()`;
}

/** A fingerprint of the page's list: 4 bytes come back, not the list. */
export function homeHiddenStampScript(): string {
    return `(() => {
    const raw = localStorage.getItem(${JSON.stringify(AURORA_HOME_HIDDEN_STORAGE_KEY)}) || '';
    let hash = raw.length;
    for (let i = 0; i < raw.length; i++)
        hash = (Math.imul(hash, 31) + raw.charCodeAt(i)) | 0;
    return hash;
})()`;
}

const asRaw = (value: unknown): string | null =>
    typeof value === 'string' ? value : null;

/** One pass; null while there is no page or no shared account. */
export async function mirrorHomeHidden(
    deps: HomeHiddenMirrorDeps
): Promise<{ sent: number; written: number } | null> {
    const page = deps.page();
    if (!page) return null;
    const accounts = await deps.accounts();
    if (!accounts.length) return null;
    const pcOf = new Map(
        accounts.map(({ pcId, remoteId }) => [remoteId, pcId])
    );
    const request = deps.fetch ?? fetch;
    const call = async (
        path: string,
        body?: unknown
    ): Promise<AuroraHomeHiddenState> => {
        const response = await request(`${deps.apiUrl}/v1${path}`, {
            method: body === undefined ? 'GET' : 'POST',
            headers: {
                Authorization: `Bearer ${deps.code}`,
                'x-iptvnator-instance-id': deps.instanceId,
                // The PC's own write: the server does not call it back.
                [HOSTED_MIRROR_HEADER]: '1',
                ...(body === undefined
                    ? {}
                    : { 'Content-Type': 'application/json' }),
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            redirect: 'error',
            signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) throw new Error(`home hidden: ${response.status}`);
        const state = parseAuroraHomeHiddenState(await response.json());
        if (!state) throw new Error('home hidden: unreadable answer');
        return state;
    };
    // The list as the pass read it: the write starts from it.
    let read: string | null = null;
    const saved = deps.memory();
    const result = await auroraHomeHiddenPass({
        read: (since) => call(`/aurora/home-hidden?since=${since}`),
        apply: (body) => call('/aurora/home-hidden', body),
        sources: accounts.map(({ remoteId }) => remoteId),
        readLocal: async (sources) => {
            read = asRaw(await page.executeJavaScript(homeHiddenReadScript()));
            const mine = auroraHomeHiddenMarksOf(
                parseAuroraHomeHiddenStore(read)
            );
            const marks: AuroraHomeHiddenMarks = Object.create(null);
            for (const sourceId of sources) {
                const pcId = pcOf.get(sourceId);
                if (pcId && mine[pcId]) marks[sourceId] = mine[pcId];
            }
            return marks;
        },
        writeLocal: async (incoming) => {
            const forPc: AuroraHomeHiddenMarks = Object.create(null);
            for (const sourceId of Object.keys(incoming)) {
                const pcId = pcOf.get(sourceId);
                if (pcId) forPc[pcId] = incoming[sourceId];
            }
            let expected = read;
            for (let tries = 0; tries < HOME_HIDDEN_WRITE_TRIES; tries++) {
                const { next, added } = auroraHomeHiddenWrite(expected, forPc);
                if (next === null) return 0;
                const answer = (await page.executeJavaScript(
                    homeHiddenWriteScript(expected, next)
                )) as { written?: boolean; raw?: unknown } | null;
                if (answer?.written === true) return added;
                // The page wrote meanwhile: merge again on what it holds.
                expected = asRaw(answer?.raw);
            }
            throw new Error('home hidden: the page kept writing');
        },
        memory:
            saved && saved.instanceId === deps.instanceId
                ? {
                      revision: saved.revision,
                      known: saved.known,
                      marks: saved.marks,
                  }
                : null,
    });
    deps.keep({ instanceId: deps.instanceId, ...result.memory });
    return { sent: result.sent, written: result.written };
}

/** The route, as the server's write hook names it to the PC (`changed`). */
export const HOME_HIDDEN_PATH = '/v1/aurora/home-hidden';

export interface HomeHiddenLane {
    /**
     * Runs a pass now — or, during one, once more right after it; answers
     * when the pass that covers this call is over.
     */
    run(): Promise<void>;
}

/**
 * 3R-TEL-ACCUEIL-LENT (Hugo, 3 Dec 2026 16:38: « le fait de vider dans
 * accueil et le voir disparaitre sur pc c'est un long alors que pour
 * historique c'est rapide »): « Retirer » — the phone's, and the PC's own
 * seen by the watcher — runs its pass alone and at once, instead of after
 * the accounts and the views of a whole mirror pass, and after the end of
 * the pass in flight. One pass at a time: the mirror pass
 * joins it too, so two passes never share the memory.
 */
export function createHomeHiddenLane(
    pass: () => Promise<unknown>,
    log: (error: unknown) => void
): HomeHiddenLane {
    let running: Promise<void> | undefined;
    let again = false;
    const loop = async () => {
        try {
            do {
                again = false;
                // Called a turn later: `running` is set before it can end.
                await Promise.resolve().then(pass).catch(log);
            } while (again);
        } finally {
            running = undefined;
        }
    };
    return {
        run() {
            if (running) {
                again = true;
                return running;
            }
            running = loop();
            return running;
        },
    };
}

export interface HostedHomeHiddenDeps extends Pick<
    HomeHiddenMirrorDeps,
    'accounts' | 'memory' | 'keep'
> {
    /** The running server's API and code; none while it is stopped. */
    session():
        { apiUrl: string; code: string; instanceId?: string } | undefined;
    page(): HomeHiddenPage | null;
}

export interface HostedHomeHidden extends HomeHiddenLane {
    /** Watches the page's list while the server runs; answers the stop. */
    watch(): () => void;
}

/** The PC's « Retirer » with its own server: its lane, and its watcher. */
export function hostedHomeHidden(deps: HostedHomeHiddenDeps): HostedHomeHidden {
    const lane = createHomeHiddenLane(
        async () => {
            const session = deps.session();
            if (!session?.instanceId) return;
            await mirrorHomeHidden({
                apiUrl: session.apiUrl,
                code: session.code,
                instanceId: session.instanceId,
                page: deps.page,
                accounts: deps.accounts,
                memory: deps.memory,
                keep: deps.keep,
            });
        },
        (error) =>
            console.warn(
                `[hosted-mirror] home hidden: ${(error as Error)?.message ?? String(error)}`
            )
    );
    return {
        run: () => lane.run(),
        // The PC's own « Retirer » reaches its phone within seconds — its
        // lane alone, no more a whole mirror pass.
        watch: () =>
            watchHomeHidden({
                page: deps.page,
                changed: () => void lane.run(),
            }),
    };
}

/** Every 3 s: the PC's own « Retirer » reaches the phone within seconds. */
export const HOME_HIDDEN_WATCH_MS = 3_000;

export interface HomeHiddenWatchDeps {
    page(): HomeHiddenPage | null;
    /** The page's list moved (the PC took titles off, or a pass wrote). */
    changed(): void;
    everyMs?: number;
    setInterval?: typeof setInterval;
    clearInterval?: typeof clearInterval;
}

/**
 * Watches the page's list while the server runs — nothing tells the main
 * process that the Home page wrote it, and the sweep comes once a minute —
 * and calls `changed` when its fingerprint moves (the first reading only
 * sets it). Answers the stop.
 */
export function watchHomeHidden(deps: HomeHiddenWatchDeps): () => void {
    const every = deps.setInterval ?? setInterval;
    const clear = deps.clearInterval ?? clearInterval;
    let last: unknown;
    let seen = false;
    let busy = false;
    let stopped = false;
    const tick = async () => {
        const page = deps.page();
        if (busy || stopped || !page) return;
        busy = true;
        try {
            const stamp = await page.executeJavaScript(homeHiddenStampScript());
            if (stopped) return;
            if (seen && stamp !== last) deps.changed();
            last = stamp;
            seen = true;
        } catch {
            // The page is loading or gone: read again at the next tick.
        } finally {
            busy = false;
        }
    };
    const timer = every(
        () => void tick(),
        deps.everyMs ?? HOME_HIDDEN_WATCH_MS
    );
    // Like the sweep: never what keeps the app from quitting.
    (timer as { unref?: () => void } | undefined)?.unref?.();
    void tick();
    return () => {
        stopped = true;
        clear(timer);
    };
}
