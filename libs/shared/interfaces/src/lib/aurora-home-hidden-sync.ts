import { AURORA_HOME_HIDDEN_VERSION_STEP } from './aurora-home-hidden-version';
import { normalizeStalkerDate } from './stalker-item.normalizer';

/**
 * C277 b1 (Hugo, 1 Dec 2026 18:31): « Retirer de ton accueil » takes titles
 * off the Home page of the PC and of the phone joined to it, not only of the
 * device where it was done; both histories keep them, and a title watched
 * again comes back on both. A shared mark names what both devices know — the
 * account as the device names it (the PC's mirror turns its ids into the
 * server's), the kind and the provider's id — and the second of the view it
 * hides (the PC keeps SQLite seconds, the server milliseconds).
 *
 * Each device keeps its marks where its Home page reads them, in the list of
 * `aurora:dashboard-hidden-from-home` (oldest first), beside the marks of
 * before, which name a row of this device only (C137 b). A mark hides its
 * title's row while that row is not newer than it. Of two marks of a title
 * the newer view wins, whichever came last: a device behind in its history
 * cannot bring back what the other took off. A mark stops hiding by itself
 * once its title is watched again; « Annuler » writes a greater value that
 * hides less (C346 a, `aurora-home-hidden-version`): every side keeps the
 * greatest value, so nothing here reads it as a date.
 */
export const AURORA_HOME_HIDDEN_STORAGE_KEY =
    'aurora:dashboard-hidden-from-home';
/** The most marks a device keeps (the Home page's), the latest ones. */
export const AURORA_HOME_HIDDEN_CAP = 2000;
/** Sent on `window` once a device's marks changed: its Home reads them again. */
export const AURORA_HOME_HIDDEN_EVENT = 'aurora-home-hidden-changed';
export const AURORA_HOME_HIDDEN_KINDS = ['live', 'movie', 'series'] as const;
export type AuroraHomeHiddenKind = (typeof AURORA_HOME_HIDDEN_KINDS)[number];

/** The first item of a shared mark: never a source of the marks of before. */
const SHARED = 'shared';
const SHARED_PREFIX = `["${SHARED}",`;
const TITLE = /^(live|movie|series):([1-9]\d{0,15})$/;

/** Account → title (`<kind>:<provider id>`) → the second of the view hidden. */
export type AuroraHomeHiddenMarks = Record<string, Record<string, number>>;
/** A title on the server: the second hidden, at which revision. */
export type AuroraHomeHiddenEntry = readonly [second: number, revision: number];

/** `POST /v1/aurora/home-hidden`: a device's new marks since its last pass. */
export interface AuroraHomeHiddenRequest {
    since: number;
    sources: AuroraHomeHiddenMarks;
}

/** What `GET /v1/aurora/home-hidden?since=` and the POST answer. */
export interface AuroraHomeHiddenState {
    revision: number;
    /** Everything the server holds: the revision asked was too old. */
    full: boolean;
    /** The accounts the server holds. */
    known: string[];
    /** Account → title → its entry, changed after `since`. */
    sources: Record<string, Record<string, AuroraHomeHiddenEntry>>;
}

/** What a device remembers between passes. */
export interface AuroraHomeHiddenMemory {
    revision: number;
    known: string[];
    /** What both sides agreed on at the last pass. */
    marks: AuroraHomeHiddenMarks;
}

export interface AuroraHomeHiddenMark {
    account: string;
    title: string;
    second: number;
}

const hasOwn = (object: object, key: string) =>
    Object.prototype.hasOwnProperty.call(object, key);

export const isAuroraHomeHiddenTitle = (title: unknown): title is string =>
    typeof title === 'string' &&
    TITLE.test(title) &&
    Number.isSafeInteger(Number(title.slice(title.indexOf(':') + 1)));

export const isAuroraHomeHiddenSecond = (second: unknown): second is number =>
    Number.isSafeInteger(second) && (second as number) > 0;

/** A row's title, or null when the provider's id is not one. */
export function auroraHomeHiddenTitle(
    kind: string,
    providerId: unknown
): string | null {
    const title = `${kind}:${String(providerId ?? '')}`;
    return isAuroraHomeHiddenTitle(title) ? title : null;
}

/**
 * The second of a view, whatever its form — ISO, SQLite UTC (the PC), a
 * number of seconds or milliseconds — or null when it cannot be read, or
 * lies past 2106: its value would read as a version (C346 a). Two views are
 * the same once they fall in the same second.
 */
export function auroraHomeHiddenSecond(viewedAt: unknown): number | null {
    const iso = normalizeStalkerDate(viewedAt);
    const ms = iso ? Date.parse(iso) : NaN;
    const second = Math.floor(ms / 1000);
    return isAuroraHomeHiddenSecond(second) &&
        second < AURORA_HOME_HIDDEN_VERSION_STEP
        ? second
        : null;
}

export function auroraHomeHiddenMark(
    account: string,
    title: string,
    second: number
): string {
    return JSON.stringify([SHARED, account, title, second]);
}

/** A shared mark, or null for a mark of before (or no mark at all). */
export function parseAuroraHomeHiddenMark(
    mark: string
): AuroraHomeHiddenMark | null {
    if (!mark.startsWith(SHARED_PREFIX)) return null;
    try {
        const parsed: unknown = JSON.parse(mark);
        if (!Array.isArray(parsed) || parsed.length !== 4) return null;
        const [, account, title, second] = parsed as unknown[];
        return typeof account === 'string' &&
            account &&
            isAuroraHomeHiddenTitle(title) &&
            isAuroraHomeHiddenSecond(second)
            ? { account, title, second }
            : null;
    } catch {
        return null;
    }
}

/** The stored list as the Home page reads it: strings, each once, in order. */
export function parseAuroraHomeHiddenStore(
    raw: string | null | undefined
): string[] {
    if (!raw) return [];
    try {
        const parsed: unknown = JSON.parse(raw);
        return Array.isArray(parsed)
            ? [
                  ...new Set(
                      parsed.filter(
                          (mark): mark is string => typeof mark === 'string'
                      )
                  ),
              ]
            : [];
    } catch {
        return [];
    }
}

/** The shared marks of a list, the newest second of each title. */
export function auroraHomeHiddenMarksOf(
    store: readonly string[]
): AuroraHomeHiddenMarks {
    const marks: AuroraHomeHiddenMarks = Object.create(null);
    for (const raw of store) {
        const mark = parseAuroraHomeHiddenMark(raw);
        if (!mark) continue;
        const titles = (marks[mark.account] ??= Object.create(null));
        if (!((titles[mark.title] ?? 0) >= mark.second))
            titles[mark.title] = mark.second;
    }
    return marks;
}

/**
 * Adds marks to a list: one newer than the title's mark takes its place, at
 * the end (the newest last); an older or equal one changes nothing. The
 * oldest leave past the cap, as on the Home page. Answers how many it added.
 */
export function auroraHomeHiddenAdd(
    store: readonly string[],
    incoming: AuroraHomeHiddenMarks,
    cap = AURORA_HOME_HIDDEN_CAP
): { store: string[]; added: number } {
    const held = auroraHomeHiddenMarksOf(store);
    const adds: AuroraHomeHiddenMark[] = [];
    for (const account of Object.keys(incoming)) {
        if (!account) continue;
        const titles = incoming[account] ?? {};
        for (const title of Object.keys(titles)) {
            const second = titles[title];
            if (
                !isAuroraHomeHiddenTitle(title) ||
                !isAuroraHomeHiddenSecond(second) ||
                (held[account]?.[title] ?? 0) >= second
            )
                continue;
            adds.push({ account, title, second });
        }
    }
    if (!adds.length) return { store: [...store], added: 0 };
    adds.sort((a, b) => a.second - b.second);
    const replaced = new Set(
        adds.map(({ account, title }) => JSON.stringify([account, title]))
    );
    const next = store.filter((raw) => {
        const mark = parseAuroraHomeHiddenMark(raw);
        return (
            !mark || !replaced.has(JSON.stringify([mark.account, mark.title]))
        );
    });
    for (const { account, title, second } of adds)
        next.push(auroraHomeHiddenMark(account, title, second));
    return {
        store: next.length > cap ? next.slice(next.length - cap) : next,
        added: adds.length,
    };
}

/**
 * `auroraHomeHiddenAdd` on a stored value: the value to write, or null when
 * nothing changes (no write, no event).
 */
export function auroraHomeHiddenWrite(
    raw: string | null | undefined,
    incoming: AuroraHomeHiddenMarks,
    cap = AURORA_HOME_HIDDEN_CAP
): { next: string | null; added: number } {
    const { store, added } = auroraHomeHiddenAdd(
        parseAuroraHomeHiddenStore(raw),
        incoming,
        cap
    );
    return { next: added ? JSON.stringify(store) : null, added };
}

/** The newest second of each title, then the newest `cap` titles. */
function newest(
    cap: number,
    ...sets: (Record<string, number> | undefined)[]
): Record<string, number> {
    const merged: Record<string, number> = Object.create(null);
    for (const set of sets)
        for (const title of Object.keys(set ?? {}))
            if (!((merged[title] ?? 0) >= set![title]))
                merged[title] = set![title];
    const titles = Object.keys(merged);
    if (titles.length <= cap) return merged;
    const kept: Record<string, number> = Object.create(null);
    const latest = titles
        .sort((a, b) => merged[b] - merged[a] || (a < b ? -1 : 1))
        .slice(0, cap);
    for (const title of latest) kept[title] = merged[title];
    return kept;
}

/** The server's answer, or null when it is not one. */
export function parseAuroraHomeHiddenState(
    body: unknown
): AuroraHomeHiddenState | null {
    if (!body || typeof body !== 'object') return null;
    const { revision, full, known, sources } = body as AuroraHomeHiddenState;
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
    const clean: AuroraHomeHiddenState['sources'] = Object.create(null);
    for (const sourceId of Object.keys(sources)) {
        const titles: unknown = sources[sourceId];
        if (!titles || typeof titles !== 'object') return null;
        const kept: Record<string, AuroraHomeHiddenEntry> = Object.create(null);
        for (const [title, entry] of Object.entries(titles)) {
            if (
                !isAuroraHomeHiddenTitle(title) ||
                !Array.isArray(entry) ||
                !isAuroraHomeHiddenSecond(entry[0]) ||
                !Number.isSafeInteger(entry[1])
            )
                return null;
            kept[title] = [entry[0], entry[1]];
        }
        clean[sourceId] = kept;
    }
    return { revision, full, known: [...known], sources: clean };
}

const secondsOf = (state: AuroraHomeHiddenState, sourceId: string) => {
    const seconds: Record<string, number> = Object.create(null);
    const entries = state.sources[sourceId] ?? {};
    for (const title of Object.keys(entries))
        seconds[title] = entries[title][0];
    return seconds;
};

/** Two answers of one pass: the newer second of each title wins. */
function mergeStates(
    first: AuroraHomeHiddenState,
    later: AuroraHomeHiddenState
): AuroraHomeHiddenState {
    const sources: AuroraHomeHiddenState['sources'] = Object.create(null);
    for (const state of [first, later])
        for (const sourceId of Object.keys(state.sources)) {
            const titles = (sources[sourceId] ??= Object.create(null));
            const entries = state.sources[sourceId];
            for (const title of Object.keys(entries))
                if (!((titles[title]?.[0] ?? 0) > entries[title][0]))
                    titles[title] = entries[title];
        }
    return {
        revision: later.revision,
        full: true,
        known: later.known,
        sources,
    };
}

export interface AuroraHomeHiddenPassDeps {
    read(since: number): Promise<AuroraHomeHiddenState>;
    apply(request: AuroraHomeHiddenRequest): Promise<AuroraHomeHiddenState>;
    /** The accounts this device holds, as the server names them; null: all it knows. */
    sources: string[] | null;
    /** This device's shared marks of those accounts. */
    readLocal(sources: string[]): Promise<AuroraHomeHiddenMarks>;
    /**
     * Adds the server's newer marks to what the device holds now
     * (`auroraHomeHiddenWrite`: what the Home page wrote meanwhile stays);
     * answers how many it added.
     */
    writeLocal(incoming: AuroraHomeHiddenMarks): Promise<number>;
    memory: AuroraHomeHiddenMemory | null;
}

export interface AuroraHomeHiddenPassResult {
    memory: AuroraHomeHiddenMemory;
    /** Marks sent to the server. */
    sent: number;
    /** Marks the device added. */
    written: number;
}

/**
 * One pass of a device: its new marks go to the server, the others' come
 * back. An account never agreed with the server — every account on a first
 * pass — takes the whole state first, and sends only what is newer.
 */
export async function auroraHomeHiddenPass(
    deps: AuroraHomeHiddenPassDeps
): Promise<AuroraHomeHiddenPassResult> {
    let memory = deps.memory;
    let first: AuroraHomeHiddenState | null = null;
    if (!memory) {
        first = await deps.read(0);
        memory = {
            revision: first.revision,
            known: first.known,
            marks: Object.create(null),
        };
    }
    const saved = memory.marks;
    const known = new Set(memory.known);
    const sources = (deps.sources ?? memory.known).filter((id) =>
        known.has(id)
    );
    const fresh = new Set(sources.filter((id) => !hasOwn(saved, id)));
    if (fresh.size && !first) first = await deps.read(0);
    const whole = first;
    const agreed: AuroraHomeHiddenMarks = Object.create(null);
    for (const sourceId of sources)
        agreed[sourceId] =
            whole && fresh.has(sourceId)
                ? secondsOf(whole, sourceId)
                : saved[sourceId];
    const local = await deps.readLocal(sources);
    const changes: AuroraHomeHiddenMarks = Object.create(null);
    let sent = 0;
    for (const sourceId of sources) {
        const mine = local[sourceId] ?? {};
        for (const title of Object.keys(mine))
            if (!((agreed[sourceId]?.[title] ?? 0) >= mine[title])) {
                (changes[sourceId] ??= Object.create(null))[title] =
                    mine[title];
                sent++;
            }
    }
    const answer = sent
        ? await deps.apply({ since: memory.revision, sources: changes })
        : await deps.read(memory.revision);
    const state = first ? mergeStates(first, answer) : answer;
    const nowKnown = new Set(state.known);
    const incoming: AuroraHomeHiddenMarks = Object.create(null);
    const marks: AuroraHomeHiddenMarks = Object.create(null);
    for (const sourceId of sources) {
        if (!nowKnown.has(sourceId)) continue;
        const mine = local[sourceId] ?? {};
        const theirs = secondsOf(state, sourceId);
        for (const title of Object.keys(theirs))
            if (!((mine[title] ?? 0) >= theirs[title]))
                (incoming[sourceId] ??= Object.create(null))[title] =
                    theirs[title];
        marks[sourceId] = newest(AURORA_HOME_HIDDEN_CAP, mine, theirs);
    }
    const written = Object.keys(incoming).length
        ? await deps.writeLocal(incoming)
        : 0;
    return {
        memory: { revision: state.revision, known: state.known, marks },
        sent,
        written,
    };
}
