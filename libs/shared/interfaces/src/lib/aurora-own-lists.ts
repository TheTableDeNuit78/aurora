/**
 * DEFAUT-TELEPHONE-CHAINE-MASQUEE-AU-PC-RESTE-F1 (Hugo, 29 Dec 2026 at 20:32):
 * a channel hidden on his PC stayed on his phone. The titles hidden by hand,
 * the version chosen for a channel and the searches he waits for were only
 * taken by a device that had no list at all; his phone had taken an empty one,
 * and refused every other since.
 *
 * Now each gesture says when it was made, and two texts of a list merge entry
 * by entry, the latest gesture winning: a title shown again leaves a trace, as
 * in his own lists (`aurora-title-lists.ts`). An app from before still reads
 * these texts: it skips what it does not know (a trace, a version's date), and
 * what it writes is undated. An undated entry loses to any dated gesture; two
 * undated lists keep all that either holds.
 *
 * The TMDB sheets chosen by hand joined them with the mobile app's 5.1: only a
 * device that had chosen none took them, and the phone never sent its own.
 *
 * In the entry `aurora-sync`, off the startup path. The page and the base both
 * merge with it (`backup-lists.ts`, `backup-setting-merge.ts`).
 */
import { AURORA_SHEET_CHOICE_KEY_PREFIX } from './aurora-list-keys';

export const AURORA_OWN_LIST_NAMES = [
    'hiddenTitles',
    'liveVersions',
    'waitedSearches',
    'sheetChoices',
] as const;
export type AuroraOwnListName = (typeof AURORA_OWN_LIST_NAMES)[number];

/**
 * The traces a list keeps, the latest ones: as many as the titles one gesture
 * shows again (« Tout réafficher » of a full list).
 */
const TRACES_CAP = 5000;

/** What was last done to one entry. */
interface Gesture {
    readonly key: string;
    /** In milliseconds; 0: an app from before did not say. */
    readonly at: number;
    /** Taken off: a trace. */
    readonly off: boolean;
    /** The entry as the list holds it, its date apart. */
    readonly value: unknown;
}

interface OwnList {
    /** The most entries its service keeps. */
    readonly cap: number;
    /** The latest entries come first in it. */
    readonly latestFirst: boolean;
    /** Null: nothing this version knows. */
    readonly parse: (entry: unknown) => Gesture | null;
    /** The entries of one gesture, as an app from before can read them. */
    readonly write: (gesture: Gesture) => unknown[];
    /** One same gesture known on both sides: what they say together. */
    readonly join?: (mine: unknown, theirs: unknown) => unknown;
}

export interface AuroraOwnListMerge {
    /** The text to keep; null: `mine` says it all already. */
    readonly text: string | null;
    /** `mine` says something `theirs` must learn. */
    readonly more: boolean;
}

type Fields = Record<string, unknown>;

const fieldsOf = (value: unknown): Fields | null =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Fields)
        : null;
const isWord = (value: unknown): value is string =>
    typeof value === 'string' && value.trim() !== '';
const isTime = (value: unknown): value is number =>
    Number.isSafeInteger(value) && (value as number) > 0;

/** What a text says; null: it is no JSON. */
function parsed(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}

/** What two names compare on: no accents, no case, single spaces. */
const folded = (name: string): string =>
    name
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();

const HIDDEN_TYPES: readonly unknown[] = ['vod', 'series', 'live'];

/** `{type, name, at}`; shown again: `{off: type, name, at}`. */
const hiddenTitles: OwnList = {
    cap: 5000,
    latestFirst: false,
    parse: (entry) => {
        const { type, off, name, at } = fieldsOf(entry) ?? {};
        if (!isWord(name)) return null;
        const hidden = HIDDEN_TYPES.includes(type);
        if (!hidden && !(HIDDEN_TYPES.includes(off) && isTime(at))) return null;
        const kind = hidden ? type : off;
        return {
            key: `${kind}|${folded(name)}`,
            at: isTime(at) ? at : 0,
            off: !hidden,
            value: { type: kind, name },
        };
    },
    write: ({ at, off, value }) => {
        const { type, name } = value as Fields;
        if (off) return [{ off: type, name, at }];
        return [at ? { type, name, at } : { type, name }];
    },
};

/**
 * `[channel, name]`, then its date apart, `{channel, at}`: an app from before
 * reads pairs only. A version is replaced, never taken off: no trace.
 */
const liveVersions: OwnList = {
    cap: 2000,
    latestFirst: false,
    parse: (entry) => {
        if (!Array.isArray(entry) || entry.length !== 2) return null;
        const [channel, name] = entry as unknown[];
        if (!isWord(channel) || !isWord(name)) return null;
        return { key: channel, at: 0, off: false, value: name };
    },
    write: ({ key, at, value }) =>
        at ? [[key, value], { channel: key, at }] : [[key, value]],
};

/** A search as its service keeps it; stopped: `{gone: term, playlistId, at}`. */
const waitedSearches: OwnList = {
    cap: 50,
    latestFirst: true,
    parse: (entry) => {
        const search = fieldsOf(entry) ?? {};
        const { term, gone, playlistId, since, at } = search;
        if (!isWord(playlistId)) return null;
        const waits = isWord(term) && isTime(since);
        if (!waits && !(isWord(gone) && isTime(at))) return null;
        return {
            key: `${playlistId}|${folded((waits ? term : gone) as string)}`,
            at: (waits ? since : at) as number,
            off: !waits,
            value: waits ? search : { gone, playlistId },
        };
    },
    write: ({ at, off, value }) => [off ? { ...(value as Fields), at } : value],
    // Each device finds it once (`checkWaitedSearches`): the first to find it
    // says when, and what he saw on one is seen on all.
    join: (mine, theirs) => {
        const [own, other] = [mine, theirs].map((search) => {
            const { arrived, seen } = search as Fields;
            const at = fieldsOf(arrived)?.['at'];
            return isTime(at)
                ? { arrived, at, seen: seen === true }
                : { arrived, at: Infinity, seen: false };
        });
        const first = other.at < own.at ? other : own;
        const seen = own.seen || other.seen;
        if (first === own && seen === own.seen) return mine;
        return { ...(mine as Fields), arrived: first.arrived, seen };
    },
};

/**
 * `[key, text]`: each sheet has a key of its own in the window, and its text
 * (`TmdbMatchService`) says its mode and its date. « Automatique » is a mode
 * too, `automatic`, the trace of the choice it took off: an app from before
 * reads it as no choice. A mode this version does not know is kept as it is.
 */
const sheetChoices: OwnList = {
    cap: 5000,
    latestFirst: false,
    parse: (entry) => {
        if (!Array.isArray(entry) || entry.length !== 2) return null;
        const [key, text] = entry as unknown[];
        if (!isWord(key) || !key.startsWith(AURORA_SHEET_CHOICE_KEY_PREFIX))
            return null;
        const { mode, at } = fieldsOf(isWord(text) ? parsed(text) : null) ?? {};
        const off = mode === 'automatic';
        if (!isWord(mode) || (off && !isTime(at))) return null;
        return { key, at: isTime(at) ? at : 0, off, value: text };
    },
    write: ({ key, value }) => [[key, value]],
};

const LISTS: Readonly<Record<AuroraOwnListName, OwnList>> = {
    hiddenTitles,
    liveVersions,
    waitedSearches,
    sheetChoices,
};

/** At the same time, what stays wins over what was taken off. */
const isLater = (one: Gesture, other: Gesture): boolean =>
    one.at > other.at || (one.at === other.at && other.off && !one.off);

/** The latest gesture on each entry of a text, in the order it holds them. */
function gesturesOf(list: OwnList, text: string): Map<string, Gesture> {
    const gestures = new Map<string, Gesture>();
    const entries = parsed(text);
    if (!Array.isArray(entries)) return gestures;
    const dates = new Map<unknown, number>();
    if (list === liveVersions)
        for (const entry of entries as unknown[]) {
            const { channel, at } = fieldsOf(entry) ?? {};
            if (isTime(at)) dates.set(channel, at);
        }
    for (const entry of entries as unknown[]) {
        const read = list.parse(entry);
        if (!read) continue;
        const gesture = { ...read, at: dates.get(read.key) ?? read.at };
        const known = gestures.get(gesture.key);
        if (!known || isLater(gesture, known))
            gestures.set(gesture.key, gesture);
    }
    return gestures;
}

/** The entries kept, in the list's own order, then the latest traces. */
function textOf(list: OwnList, gestures: Iterable<Gesture>): string {
    const all = Array.from(gestures);
    const way = list.latestFirst ? -1 : 1;
    // A stable sort: the undated ones stay as they were.
    const kept = all
        .filter(({ off }) => !off)
        .sort((a, b) => way * (a.at - b.at));
    const traces = all
        .filter(({ off }) => off)
        .sort((a, b) => b.at - a.at)
        .slice(0, TRACES_CAP);
    const within = list.latestFirst
        ? kept.slice(0, list.cap)
        : kept.slice(-list.cap);
    const entries: unknown[] = [];
    for (const gesture of [...within, ...traces])
        entries.push(...list.write(gesture));
    return JSON.stringify(entries);
}

/**
 * Merges the text another device holds into this one's. Full, a list never
 * leaves again: each side drops its own oldest entries, and the two could send
 * for ever.
 */
export function mergeAuroraOwnList(
    name: AuroraOwnListName,
    mine: string,
    theirs: string
): AuroraOwnListMerge {
    const list = LISTS[name];
    const own = gesturesOf(list, mine);
    const other = gesturesOf(list, theirs);
    const next = new Map(own);
    let moved = false;
    other.forEach((gesture, key) => {
        const known = own.get(key);
        if (!known || isLater(gesture, known)) {
            next.set(key, gesture);
            moved = true;
            return;
        }
        if (!list.join || known.at !== gesture.at || known.off || gesture.off)
            return;
        const value = list.join(known.value, gesture.value);
        if (value === known.value) return;
        next.set(key, { ...known, value });
        moved = true;
    });
    let kept = 0;
    let more = false;
    next.forEach((gesture, key) => {
        if (!gesture.off) kept++;
        const known = other.get(key);
        // A trace of what the other never had teaches it nothing.
        if (!known) more = more || !gesture.off;
        else if (isLater(gesture, known)) more = true;
        else if (list.join && !gesture.off && !known.off)
            more =
                more || list.join(known.value, gesture.value) !== known.value;
    });
    return {
        text: moved ? textOf(list, next.values()) : null,
        more: more && kept < list.cap,
    };
}
