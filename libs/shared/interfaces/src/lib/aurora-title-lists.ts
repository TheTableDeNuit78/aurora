/**
 * Idea 122 (Hugo, 22 Dec 2026): his own lists of films and series, « À voir
 * plus tard » and those he names. They live in the window's `localStorage`
 * (`AURORA_TITLE_LISTS_STORAGE_KEY`) and leave with the backup
 * (`backup-lists.ts`, in the page and in the base).
 *
 * Two PCs change them apart, so the text says when each thing was done, and
 * two texts merge title by title, the latest gesture winning: a title taken
 * off leaves a trace (`off`), a list deleted too (`gone`). A title added after
 * its list was deleted elsewhere brings the list back, with it alone.
 *
 * In the entry `aurora-sync`, off the startup path: its key and its event are
 * in `aurora-list-keys`, which the main entry exports.
 */

/** The most lists he can make, and titles they can hold in all. */
export const AURORA_TITLE_LISTS_CAP = 50;
export const AURORA_LISTED_TITLES_CAP = 1000;
/** Longest name of a list, in letters. */
export const AURORA_TITLE_LIST_NAME_LENGTH = 60;
/** « À voir plus tard »: there from the start, on every device. */
export const AURORA_LATER_LIST_ID = 'later';
/** The traces kept (titles taken off, then lists deleted), the latest ones. */
const TRACES_CAP = 500;

export type AuroraListedKind = 'movie' | 'series';

/** What names a title: its account, its kind and the provider's id. */
export interface AuroraListedTitleRef {
    readonly account: string;
    readonly type: AuroraListedKind;
    readonly id: string;
}

export interface AuroraListedTitle extends AuroraListedTitleRef {
    readonly name: string;
    readonly poster?: string;
    /** When it was added, or taken off (milliseconds). */
    readonly at: number;
    readonly off?: true;
}

export interface AuroraTitleList {
    readonly id: string;
    /** Empty: the app's own words, « À voir plus tard ». */
    readonly name: string;
    readonly made: number;
    /** When it took this name. */
    readonly named: number;
    readonly gone?: number;
    readonly titles: readonly AuroraListedTitle[];
}

type Lists = readonly AuroraTitleList[];

/** One title of one account, whatever its lists. */
export function auroraListedTitleKey(title: AuroraListedTitleRef): string {
    return `${title.account}|${title.type}|${title.id}`;
}

/** A name as it is kept: one line, no more than its length; '' for none. */
export function auroraTitleListName(name: string): string {
    return Array.from(name.replace(/\s+/g, ' ').trim())
        .slice(0, AURORA_TITLE_LIST_NAME_LENGTH)
        .join('')
        .trim();
}

const isTime = (value: unknown): value is number =>
    Number.isSafeInteger(value) && (value as number) >= 0;
const isWord = (value: unknown): value is string =>
    typeof value === 'string' && value !== '';

function parseTitle(value: unknown): AuroraListedTitle | null {
    if (typeof value !== 'object' || value === null) return null;
    const { account, type, id, name, poster, at, off } = value as Record<
        string,
        unknown
    >;
    if (!isWord(account) || !isWord(id) || !isTime(at)) return null;
    if (type !== 'movie' && type !== 'series') return null;
    return {
        account,
        type,
        id,
        name: typeof name === 'string' ? name : '',
        ...(isWord(poster) ? { poster } : {}),
        at,
        ...(off === true ? { off } : {}),
    };
}

function parseList(value: unknown): AuroraTitleList | null {
    if (typeof value !== 'object' || value === null) return null;
    const { id, name, made, named, gone, titles } = value as Record<
        string,
        unknown
    >;
    if (!isWord(id) || !isTime(made) || !isTime(named)) return null;
    const kept = typeof name === 'string' ? auroraTitleListName(name) : '';
    // Only « À voir plus tard » has words of its own.
    if (kept === '' && id !== AURORA_LATER_LIST_ID) return null;
    return {
        id,
        name: kept,
        made,
        named,
        ...(isTime(gone) ? { gone } : {}),
        titles: (Array.isArray(titles) ? titles : [])
            .map(parseTitle)
            .filter((title): title is AuroraListedTitle => title !== null),
    };
}

/** The later of two gestures on a title; at the same time, the title stays. */
function laterTitle(
    mine: AuroraListedTitle,
    theirs: AuroraListedTitle
): AuroraListedTitle {
    if (mine.at !== theirs.at) return mine.at > theirs.at ? mine : theirs;
    return mine.off && !theirs.off ? theirs : mine;
}

function mergeTitles(
    titles: readonly AuroraListedTitle[],
    gone: number | undefined
): AuroraListedTitle[] {
    const byKey = new Map<string, AuroraListedTitle>();
    for (const title of titles) {
        // The deletion of the list took it away.
        if (gone !== undefined && title.at <= gone) continue;
        const key = auroraListedTitleKey(title);
        const known = byKey.get(key);
        byKey.set(key, known ? laterTitle(known, title) : title);
    }
    return Array.from(byKey.values()).sort(
        (a, b) =>
            b.at - a.at ||
            (auroraListedTitleKey(a) < auroraListedTitleKey(b) ? -1 : 1)
    );
}

function mergeList(
    mine: AuroraTitleList,
    theirs: AuroraTitleList
): AuroraTitleList {
    // At the same time the same name wins on both sides, whoever merges.
    const named =
        mine.named > theirs.named ||
        (mine.named === theirs.named && mine.name >= theirs.name)
            ? mine
            : theirs;
    const gone = Math.max(mine.gone ?? -1, theirs.gone ?? -1);
    return {
        id: mine.id,
        name: named.name,
        made: Math.min(mine.made, theirs.made),
        named: named.named,
        ...(gone < 0 ? {} : { gone }),
        titles: [...mine.titles, ...theirs.titles],
    };
}

/** Whether he still has this list: never deleted, or used again since. */
function isThere({ gone, named, titles }: AuroraTitleList): boolean {
    return (
        gone === undefined ||
        named > gone ||
        titles.some((title) => !title.off && title.at > gone)
    );
}

/** « À voir plus tard » as it is before he touches it: nothing to keep. */
const LATER: AuroraTitleList = {
    id: AURORA_LATER_LIST_ID,
    name: '',
    made: 0,
    named: 0,
    titles: [],
};
const isUntouched = (list: AuroraTitleList): boolean =>
    list.id === LATER.id &&
    list.named === 0 &&
    list.gone === undefined &&
    list.titles.length === 0;

/**
 * One way to hold the same lists, so the same lists are the same text: each
 * list once, in the order they were made; each title once, the latest first;
 * the latest traces only. A list or a title he has is never dropped here.
 */
function tidy(lists: Lists): AuroraTitleList[] {
    const byId = new Map<string, AuroraTitleList>();
    for (const list of lists) {
        const known = byId.get(list.id);
        byId.set(list.id, known ? mergeList(known, list) : list);
    }
    const all = Array.from(byId.values())
        .map((list) => ({
            ...list,
            titles: mergeTitles(list.titles, list.gone),
        }))
        .filter((list) => !isUntouched(list))
        .sort((a, b) => a.made - b.made || (a.id < b.id ? -1 : 1));
    const traces: number[] = [];
    for (const list of all) {
        if (!isThere(list)) traces.push(list.gone ?? 0);
        for (const title of list.titles) if (title.off) traces.push(title.at);
    }
    if (traces.length <= TRACES_CAP) return all;
    const oldest = traces.sort((a, b) => b - a)[TRACES_CAP - 1];
    return all
        .filter(
            (list) =>
                isThere(list) ||
                // Its trace forgotten, « À voir plus tard » would come back.
                list.id === LATER.id ||
                (list.gone ?? 0) >= oldest
        )
        .map((list) => ({
            ...list,
            titles: list.titles.filter(
                (title) => !title.off || title.at >= oldest
            ),
        }));
}

/** The lists of a text, whatever is wrong in it left out. */
export function parseAuroraTitleLists(
    text: string | null | undefined
): AuroraTitleList[] {
    if (!text) return [];
    try {
        const parsed: unknown = JSON.parse(text);
        if (!Array.isArray(parsed)) return [];
        return tidy(
            parsed
                .map(parseList)
                .filter((list): list is AuroraTitleList => list !== null)
        );
    } catch {
        return [];
    }
}

/** The text kept: the same for the same lists, whoever writes it. */
export function auroraTitleListsText(lists: Lists): string {
    return JSON.stringify(
        tidy(lists).map(({ id, name, made, named, gone, titles }) => ({
            id,
            name,
            made,
            named,
            gone,
            titles: titles.map((title) => ({
                account: title.account,
                type: title.type,
                id: title.id,
                name: title.name,
                poster: title.poster,
                at: title.at,
                off: title.off,
            })),
        }))
    );
}

export function mergeAuroraTitleLists(
    mine: Lists,
    theirs: Lists
): AuroraTitleList[] {
    return tidy([...mine, ...theirs]);
}

/**
 * Whether `mine` says something `theirs` must learn: a list or a title he has
 * there and not here, or a later gesture on one both know. A trace of what the
 * other never had teaches nothing: sent, two PCs that each forget their oldest
 * traces would answer each other for ever.
 */
export function auroraTitleListsHoldMore(mine: Lists, theirs: Lists): boolean {
    const others = new Map(tidy(theirs).map((list) => [list.id, list]));
    return tidy(mine).some((list) => {
        // A text without « À voir plus tard » has it all the same, untouched.
        const other =
            others.get(list.id) ?? (list.id === LATER.id ? LATER : undefined);
        if (!other) return isThere(list);
        if (list.named > other.named || (list.gone ?? -1) > (other.gone ?? -1))
            return true;
        const known = new Map(
            other.titles.map((title) => [auroraListedTitleKey(title), title])
        );
        return list.titles.some((title) => {
            const theirTitle = known.get(auroraListedTitleKey(title));
            return theirTitle
                ? laterTitle(theirTitle, title) !== theirTitle
                : !title.off && title.at > (other.gone ?? -1);
        });
    });
}

/** The lists he has, « À voir plus tard » among them, with their titles. */
export function auroraTitleListsShown(lists: Lists): AuroraTitleList[] {
    const all = tidy(lists);
    return (all.some(({ id }) => id === LATER.id) ? all : [LATER, ...all])
        .filter(isThere)
        .map((list) => ({
            ...list,
            titles: list.titles.filter((title) => !title.off),
        }));
}

/** Now, or right after the last gesture a clock ahead of ours dated. */
const after = (now: number, ...before: (number | undefined)[]): number =>
    Math.max(now, ...before.map((time) => (time ?? -1) + 1));

const find = (lists: Lists, id: string): AuroraTitleList | undefined =>
    lists.find((list) => list.id === id) ??
    (id === LATER.id ? LATER : undefined);

const put = (lists: Lists, list: AuroraTitleList): AuroraTitleList[] =>
    tidy([...lists.filter(({ id }) => id !== list.id), list]);

/**
 * Puts a title in a list, or takes it off. Null when nothing is to be done:
 * no such list, already so, or (`on`) no room left for one more title.
 */
export function setAuroraListedTitle(
    lists: Lists,
    listId: string,
    title: Omit<AuroraListedTitle, 'at' | 'off'>,
    on: boolean,
    now: number
): AuroraTitleList[] | null {
    const list = find(lists, listId);
    if (!list || !isThere(list)) return null;
    const key = auroraListedTitleKey(title);
    const known = list.titles.find((one) => auroraListedTitleKey(one) === key);
    if ((known !== undefined && !known.off) === on) return null;
    if (on && auroraListedTitlesFull(lists)) return null;
    const { account, type, id, name, poster } = title;
    const next: AuroraListedTitle = {
        account,
        type,
        id,
        name,
        ...(poster ? { poster } : {}),
        // First of its list, even by a clock behind the one that filled it.
        at: after(now, known?.at, list.gone, on ? list.titles[0]?.at : 0),
        ...(on ? {} : { off: true as const }),
    };
    return put(lists, {
        ...list,
        // Brought back by a title alone: his now, even once that title leaves.
        named:
            list.gone === undefined || list.named > list.gone
                ? list.named
                : after(now, list.gone),
        titles: [
            next,
            ...list.titles.filter((one) => auroraListedTitleKey(one) !== key),
        ],
    });
}

/** No room left for one more title, or one more list. */
export function auroraListedTitlesFull(lists: Lists): boolean {
    const count = auroraTitleListsShown(lists).reduce(
        (sum, { titles }) => sum + titles.length,
        0
    );
    return count >= AURORA_LISTED_TITLES_CAP;
}
export function auroraTitleListsFull(lists: Lists): boolean {
    return auroraTitleListsShown(lists).length >= AURORA_TITLE_LISTS_CAP;
}

/** Makes a list, or gives one he has another name; null: nothing done. */
export function nameAuroraTitleList(
    lists: Lists,
    id: string,
    name: string,
    now: number
): AuroraTitleList[] | null {
    const kept = auroraTitleListName(name);
    if (kept === '') return null;
    const list = find(lists, id);
    if (!list) {
        if (auroraTitleListsFull(lists)) return null;
        return put(lists, {
            id,
            name: kept,
            made: now,
            named: now,
            titles: [],
        });
    }
    if (!isThere(list) || list.name === kept) return null;
    return put(lists, {
        ...list,
        name: kept,
        named: after(now, list.named, list.gone),
    });
}

/** Deletes a list and what it holds; null when he does not have it. */
export function dropAuroraTitleList(
    lists: Lists,
    id: string,
    now: number
): AuroraTitleList[] | null {
    const list = find(lists, id);
    if (!list || !isThere(list)) return null;
    const gone = after(
        now,
        list.named,
        list.gone,
        ...list.titles.map((title) => title.at)
    );
    return put(lists, { ...list, gone, titles: [] });
}

/**
 * « Annuler » of a deletion: the list as it was shown, its titles in the same
 * order. Each is dated after the deletion, which another PC may have read.
 */
export function restoreAuroraTitleList(
    lists: Lists,
    shown: AuroraTitleList,
    now: number
): AuroraTitleList[] {
    const list = find(lists, shown.id);
    const first = after(now, list?.named, list?.gone);
    const last = shown.titles.length - 1;
    return put(lists, {
        ...shown,
        ...(list?.gone === undefined ? {} : { gone: list.gone }),
        named: first,
        titles: [
            ...(list?.titles ?? []),
            ...shown.titles.map((title, index) => ({
                ...title,
                at: first + last - index,
            })),
        ],
    });
}
