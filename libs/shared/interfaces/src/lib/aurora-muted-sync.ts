import { AURORA_MUTED_PREFIX } from './aurora-sync-keys';

/**
 * C246 a (Hugo, 30 Nov 2026 at 20:04: « De 246A »): the ⚠ titles — the films,
 * series and channels that do not answer — are the same on the PC and on the
 * phone that joined it, and « Masquer ceux qui ne répondent pas » hides them
 * on both. Each list stays where the checker keeps it, in its device's
 * `localStorage` (`aurora-muted-titles-<account>-<screen>`, ids oldest
 * first); the PC's server keeps one state per title — muted or left, and
 * when — so a title that answers again leaves the list on every device, not
 * only on the one that checked it. The last change of a title wins.
 */
export const AURORA_MUTED_KINDS = ['vod', 'series', 'live'] as const;
export type AuroraMutedKind = (typeof AURORA_MUTED_KINDS)[number];
// The checker's key (`AURORA_MUTED_PREFIX`) lives in `aurora-sync-keys`, which
// the main entry exports: the launch reads it there. This module is in the
// entry `aurora-sync`, off the startup path (3R-OCTETS-DEMARRAGE-DEPASSE).
/** As many as the checker keeps (`MAX_MUTED_TITLES`): the oldest leave. */
export const AURORA_MUTED_CAP = 5000;

/** A title on the server: muted (1) or left (0), when, at which revision. */
export type AuroraMutedEntry = readonly [
    muted: 0 | 1,
    at: number,
    revision: number,
];
export type AuroraMutedByKind<T> = Partial<Record<AuroraMutedKind, T>>;
/** Account → screen → ids, oldest first, as the checker keeps them. */
export type AuroraMutedLists = Record<string, AuroraMutedByKind<number[]>>;
/** Account → screen → title id → muted. */
export type AuroraMutedChanges = Record<
    string,
    AuroraMutedByKind<Record<string, boolean>>
>;

/** `POST /v1/aurora/muted`: a device's changes since its last pass. */
export interface AuroraMutedRequest {
    since: number;
    sources: AuroraMutedChanges;
}

/** What `GET /v1/aurora/muted?since=` and the POST answer. */
export interface AuroraMutedState {
    revision: number;
    /** Everything the server holds: the revision asked was too old. */
    full: boolean;
    /** The accounts the server holds. */
    known: string[];
    /** Account → screen → title id → its entry, changed after `since`. */
    sources: Record<
        string,
        AuroraMutedByKind<Record<string, AuroraMutedEntry>>
    >;
}

/** What a device remembers between passes. */
export interface AuroraMutedMemory {
    revision: number;
    known: string[];
    /** What both sides agreed on at the last pass. */
    lists: AuroraMutedLists;
}

export const auroraMutedKey = (sourceId: string, kind: AuroraMutedKind) =>
    `${AURORA_MUTED_PREFIX}${sourceId}-${kind}`;

const isTitleId = (value: unknown): value is number =>
    Number.isSafeInteger(value) && (value as number) > 0;

/** A stored list as the checker reads it: positive ids, each once. */
export function parseAuroraMutedList(raw: string | null | undefined): number[] {
    if (!raw) return [];
    try {
        const parsed: unknown = JSON.parse(raw);
        return Array.isArray(parsed)
            ? [...new Set(parsed.filter(isTitleId))]
            : [];
    } catch {
        return [];
    }
}

/** The server's answer, or null when it is not one. */
export function parseAuroraMutedState(body: unknown): AuroraMutedState | null {
    if (!body || typeof body !== 'object') return null;
    const { revision, full, known, sources } = body as AuroraMutedState;
    if (
        !Number.isSafeInteger(revision) ||
        revision < 0 ||
        typeof full !== 'boolean' ||
        !Array.isArray(known) ||
        known.some((id) => typeof id !== 'string') ||
        !sources ||
        typeof sources !== 'object'
    )
        return null;
    const clean: AuroraMutedState['sources'] = Object.create(null);
    for (const [sourceId, kinds] of Object.entries(sources)) {
        if (!kinds || typeof kinds !== 'object') return null;
        const byKind: AuroraMutedByKind<Record<string, AuroraMutedEntry>> = {};
        for (const kind of AURORA_MUTED_KINDS) {
            const entries = (kinds as Record<string, unknown>)[kind];
            if (entries === undefined) continue;
            if (!entries || typeof entries !== 'object') return null;
            const kept: Record<string, AuroraMutedEntry> = Object.create(null);
            for (const [id, entry] of Object.entries(entries)) {
                if (
                    !isTitleId(Number(id)) ||
                    !Array.isArray(entry) ||
                    (entry[0] !== 0 && entry[0] !== 1) ||
                    !Number.isFinite(entry[1]) ||
                    !Number.isSafeInteger(entry[2])
                )
                    return null;
                kept[id] = [entry[0], entry[1], entry[2]];
            }
            byKind[kind] = kept;
        }
        clean[sourceId] = byKind;
    }
    return { revision, full, known: [...known], sources: clean };
}

/** What changed on the device since the last pass: added or left. */
export function auroraMutedChanges(
    local: AuroraMutedLists,
    agreed: AuroraMutedLists,
    sources: Iterable<string>
): AuroraMutedChanges {
    // Prototype-free: an account id such as `__proto__` stays a plain key.
    const changes: AuroraMutedChanges = Object.create(null);
    for (const sourceId of sources) {
        for (const kind of AURORA_MUTED_KINDS) {
            const now = local[sourceId]?.[kind] ?? [];
            const before = new Set(agreed[sourceId]?.[kind] ?? []);
            const nowSet = new Set(now);
            const kindChanges: Record<string, boolean> = {};
            for (const id of now) if (!before.has(id)) kindChanges[id] = true;
            for (const id of before)
                if (!nowSet.has(id)) kindChanges[id] = false;
            if (Object.keys(kindChanges).length)
                (changes[sourceId] ??= {})[kind] = kindChanges;
        }
    }
    return changes;
}

const entriesOf = (
    state: AuroraMutedState,
    sourceId: string,
    kind: AuroraMutedKind
) => state.sources[sourceId]?.[kind] ?? {};

/** The muted ids of a state's entries, by when they were muted. */
function mutedByTime(entries: Record<string, AuroraMutedEntry>): number[] {
    return Object.entries(entries)
        .filter(([, entry]) => entry[0] === 1)
        .sort((a, b) => a[1][1] - b[1][1] || Number(a[0]) - Number(b[0]))
        .map(([id]) => Number(id));
}

/**
 * The list a device should hold after a pass, from what it held when the
 * pass read it: the server's entries win (they already carry the device's
 * own changes, sent in the same pass). A full answer is the whole truth: a
 * title it does not hold as muted leaves. Kept titles keep their order; the
 * new ones follow, by when they were muted.
 */
export function auroraMutedTarget(
    read: readonly number[],
    state: AuroraMutedState,
    sourceId: string,
    kind: AuroraMutedKind
): number[] {
    const entries = entriesOf(state, sourceId, kind);
    const kept = read.filter((id) => {
        const entry = entries[id];
        return entry ? entry[0] === 1 : !state.full;
    });
    const keptSet = new Set(kept);
    return [...kept, ...mutedByTime(entries).filter((id) => !keptSet.has(id))];
}

/**
 * What the device writes: the pass's target, with what the checker changed
 * on the device while the pass was away (it wins: it is newer) — the oldest
 * leave past the cap, as the checker does.
 */
export function auroraMutedRebase(
    target: readonly number[],
    read: readonly number[],
    current: readonly number[],
    cap = AURORA_MUTED_CAP
): number[] {
    const readSet = new Set(read);
    const currentSet = new Set(current);
    const next = target.filter((id) => currentSet.has(id) || !readSet.has(id));
    const nextSet = new Set(next);
    for (const id of current)
        if (!readSet.has(id) && !nextSet.has(id)) {
            next.push(id);
            nextSet.add(id);
        }
    return next.length > cap ? next.slice(next.length - cap) : next;
}

/** Two answers of one pass: the later one's entries win. */
function mergeStates(
    first: AuroraMutedState,
    later: AuroraMutedState
): AuroraMutedState {
    const sources: AuroraMutedState['sources'] = Object.create(null);
    for (const state of [first, later])
        for (const [sourceId, kinds] of Object.entries(state.sources))
            for (const kind of AURORA_MUTED_KINDS) {
                const entries = kinds[kind];
                if (!entries) continue;
                const byKind = (sources[sourceId] ??= {});
                byKind[kind] = { ...(byKind[kind] ?? {}), ...entries };
            }
    return {
        revision: later.revision,
        full: true,
        known: later.known,
        sources,
    };
}

export interface AuroraMutedWrite {
    sourceId: string;
    kind: AuroraMutedKind;
    /** The list the pass read. */
    read: number[];
    /** The list the pass agreed on (`auroraMutedRebase` keeps newer). */
    target: number[];
}

export interface AuroraMutedPassDeps {
    read(since: number): Promise<AuroraMutedState>;
    apply(request: AuroraMutedRequest): Promise<AuroraMutedState>;
    /** The accounts this device holds; null: all those the server knows. */
    sources: string[] | null;
    readLocal(sources: string[]): Promise<AuroraMutedLists>;
    /** Writes each list in one go, with `auroraMutedRebase`; how many changed. */
    writeLocal(writes: AuroraMutedWrite[]): Promise<number>;
    memory: AuroraMutedMemory | null;
}

export interface AuroraMutedPassResult {
    memory: AuroraMutedMemory;
    /** Titles sent to the server. */
    sent: number;
    /** Lists the device rewrote. */
    written: number;
}

/**
 * One pass of a device: its changes go to the server, the others' come
 * back. The first pass of a device takes the server's word for every title
 * the server knows, and sends only the titles it never saw.
 */
export async function auroraMutedPass(
    deps: AuroraMutedPassDeps
): Promise<AuroraMutedPassResult> {
    let memory = deps.memory;
    let first: AuroraMutedState | null = null;
    if (!memory) {
        first = await deps.read(0);
        memory = {
            revision: first.revision,
            known: first.known,
            lists: Object.create(null),
        };
    }
    const saved = memory.lists;
    const known = new Set(memory.known);
    const sources = (deps.sources ?? memory.known).filter((id) =>
        known.has(id)
    );
    // An account never agreed with the server — every account on a first
    // pass, or one the server took since — takes its word, as a first pass.
    const fresh = new Set(
        sources.filter((id) => !Object.prototype.hasOwnProperty.call(saved, id))
    );
    if (fresh.size && !first) first = await deps.read(0);
    const whole = first;
    const agreed: AuroraMutedLists = Object.create(null);
    for (const sourceId of sources) {
        if (!whole || !fresh.has(sourceId)) {
            agreed[sourceId] = saved[sourceId];
            continue;
        }
        const lists: AuroraMutedByKind<number[]> = {};
        for (const kind of AURORA_MUTED_KINDS)
            lists[kind] = mutedByTime(entriesOf(whole, sourceId, kind));
        agreed[sourceId] = lists;
    }
    const local = await deps.readLocal(sources);
    const changes = auroraMutedChanges(local, agreed, sources);
    if (first)
        for (const [sourceId, kinds] of Object.entries(changes)) {
            if (!fresh.has(sourceId)) continue;
            for (const kind of AURORA_MUTED_KINDS) {
                const kindChanges = kinds[kind];
                if (!kindChanges) continue;
                const seen = entriesOf(first, sourceId, kind);
                for (const id of Object.keys(kindChanges))
                    if (!kindChanges[id] || seen[id]) delete kindChanges[id];
                if (!Object.keys(kindChanges).length) delete kinds[kind];
            }
            if (!Object.keys(kinds).length) delete changes[sourceId];
        }
    const sent = Object.values(changes).reduce(
        (sum, kinds) =>
            sum +
            Object.values(kinds).reduce(
                (count, ids) => count + Object.keys(ids ?? {}).length,
                0
            ),
        0
    );
    const answer = sent
        ? await deps.apply({ since: memory.revision, sources: changes })
        : await deps.read(memory.revision);
    const state = first ? mergeStates(first, answer) : answer;
    const nowKnown = new Set(state.known);
    const writes: AuroraMutedWrite[] = [];
    const lists: AuroraMutedLists = Object.create(null);
    for (const sourceId of sources) {
        if (!nowKnown.has(sourceId)) continue;
        lists[sourceId] = {};
        for (const kind of AURORA_MUTED_KINDS) {
            const read = local[sourceId]?.[kind] ?? [];
            const target = auroraMutedTarget(read, state, sourceId, kind);
            lists[sourceId][kind] = target;
            writes.push({ sourceId, kind, read, target });
        }
    }
    const written = await deps.writeLocal(writes);
    return {
        memory: { revision: state.revision, known: state.known, lists },
        sent,
        written,
    };
}
