import {
    AURORA_MUTED_PREFIX,
    HOSTED_MIRROR_HEADER,
} from '@iptvnator/shared/interfaces';
import {
    AURORA_MUTED_CAP,
    AURORA_MUTED_KINDS,
    auroraMutedKey,
    auroraMutedPass,
    parseAuroraMutedList,
    parseAuroraMutedState,
    type AuroraMutedLists,
    type AuroraMutedMemory,
    type AuroraMutedState,
} from '@iptvnator/shared/interfaces/aurora-sync';

/**
 * C246 a: the ⚠ titles of the PC's accounts, with its own server — where the
 * phone takes them and gives its own. The checker keeps its lists in the PC
 * page's `localStorage`: a pass reads them there, and writes back what the
 * server changed in one synchronous script, so the checker never writes in
 * between (what it changed meanwhile wins, as `auroraMutedRebase`).
 */
export interface MutedMirrorMemory extends AuroraMutedMemory {
    /** The server the revision belongs to: another one starts over. */
    instanceId: string;
}

/** The PC page (Electron's `webContents`). */
export interface MutedPage {
    executeJavaScript(code: string): Promise<unknown>;
}

export interface MutedMirrorDeps {
    apiUrl: string;
    code: string;
    instanceId: string;
    /** The PC's Xtream accounts on the server: PC id and the server's id. */
    accounts(): Promise<{ pcId: string; remoteId: string }[]>;
    page(): MutedPage | null;
    memory(): MutedMirrorMemory | null | undefined;
    keep(memory: MutedMirrorMemory): void;
    fetch?: typeof fetch;
}

/** The page's lists, raw: PC account → screen → stored value. */
export function mutedReadScript(pcIds: readonly string[]): string {
    return `(() => {
    const ids = ${JSON.stringify(pcIds)};
    const kinds = ${JSON.stringify(AURORA_MUTED_KINDS)};
    const out = {};
    for (const id of ids) {
        const lists = {};
        for (const kind of kinds)
            lists[kind] = localStorage.getItem(${JSON.stringify(AURORA_MUTED_PREFIX)} + id + '-' + kind);
        out[id] = lists;
    }
    return out;
})()`;
}

export interface MutedPageWrite {
    key: string;
    read: number[];
    target: number[];
}

/**
 * Writes each list as `auroraMutedRebase` does — the same steps, in the page
 * (its spec runs both on the same cases) — and answers how many changed.
 */
export function mutedWriteScript(
    writes: readonly MutedPageWrite[],
    cap = AURORA_MUTED_CAP
): string {
    return `(() => {
    const writes = ${JSON.stringify(writes)};
    const cap = ${JSON.stringify(cap)};
    let changed = 0;
    for (const write of writes) {
        const raw = localStorage.getItem(write.key);
        let current = [];
        try {
            const parsed = JSON.parse(raw ?? '[]');
            if (Array.isArray(parsed))
                current = [...new Set(parsed.filter((id) => Number.isSafeInteger(id) && id > 0))];
        } catch {}
        const readSet = new Set(write.read);
        const currentSet = new Set(current);
        const next = write.target.filter((id) => currentSet.has(id) || !readSet.has(id));
        const nextSet = new Set(next);
        for (const id of current)
            if (!readSet.has(id) && !nextSet.has(id)) {
                next.push(id);
                nextSet.add(id);
            }
        const kept = next.length > cap ? next.slice(next.length - cap) : next;
        if (raw === null && !kept.length) continue;
        if (raw !== null && kept.length === current.length && kept.every((id, i) => id === current[i]))
            continue;
        localStorage.setItem(write.key, JSON.stringify(kept));
        changed++;
    }
    return changed;
})()`;
}

const sameIds = (a: readonly number[], b: readonly number[]) =>
    a.length === b.length && a.every((id, index) => id === b[index]);

/** One pass; null while there is no page or no shared account. */
export async function mirrorMuted(
    deps: MutedMirrorDeps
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
    ): Promise<AuroraMutedState> => {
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
        if (!response.ok) throw new Error(`muted titles: ${response.status}`);
        const state = parseAuroraMutedState(await response.json());
        if (!state) throw new Error('muted titles: unreadable answer');
        return state;
    };
    const saved = deps.memory();
    const result = await auroraMutedPass({
        read: (since) => call(`/aurora/muted?since=${since}`),
        apply: (body) => call('/aurora/muted', body),
        sources: accounts.map(({ remoteId }) => remoteId),
        readLocal: async (sources) => {
            const pcIds = sources.map((id) => pcOf.get(id) ?? '');
            const raw = (await page.executeJavaScript(
                mutedReadScript(pcIds)
            )) as Record<string, Record<string, string | null>> | null;
            const lists: AuroraMutedLists = Object.create(null);
            sources.forEach((sourceId, index) => {
                const stored = raw?.[pcIds[index]];
                lists[sourceId] = Object.fromEntries(
                    AURORA_MUTED_KINDS.map((kind) => [
                        kind,
                        parseAuroraMutedList(stored?.[kind]),
                    ])
                );
            });
            return lists;
        },
        writeLocal: async (writes) => {
            const changed = writes
                .filter(({ read, target }) => !sameIds(read, target))
                .map(({ sourceId, kind, read, target }) => ({
                    key: auroraMutedKey(pcOf.get(sourceId) ?? '', kind),
                    read,
                    target,
                }));
            if (!changed.length) return 0;
            return (
                Number(
                    await page.executeJavaScript(mutedWriteScript(changed))
                ) || 0
            );
        },
        memory:
            saved && saved.instanceId === deps.instanceId
                ? {
                      revision: saved.revision,
                      known: saved.known,
                      lists: saved.lists,
                  }
                : null,
    });
    deps.keep({ instanceId: deps.instanceId, ...result.memory });
    return { sent: result.sent, written: result.written };
}
