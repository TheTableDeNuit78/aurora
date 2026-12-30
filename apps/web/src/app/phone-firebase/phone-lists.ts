/**
 * The lists the phone shares with Hugo's PCs, set against the backup's (the
 * mobile app, 5.1): the titles taken off his Home page, his own lists of
 * films, the channels he hides, the versions he chose, the searches he waits
 * for, the TMDB sheets he picked. Joined by the PC's own rule
 * (`mergeAuroraBackupList`).
 *
 * Some name the account of a title, by its id. An account he typed on this
 * phone before « Se connecter » has another id than on his PCs: each list is
 * read with this phone's ids, and leaves with the backup's. A sheet is kept
 * for its title and year, on every account; the rare one kept for its item
 * alone (a name that says nothing) goes as it is named.
 *
 * The app's own settings are not among them: the phone's are the phone's
 * (`phone-backup-settings`).
 */
import {
    AURORA_MERGED_LIST_NAMES,
    auroraHomeHiddenMark,
    auroraTitleListsText,
    mergeAuroraBackupList,
    parseAuroraHomeHiddenMark,
    parseAuroraHomeHiddenStore,
    parseAuroraTitleLists,
    type AuroraMergedListName,
} from '@iptvnator/shared/interfaces/aurora-sync';
import { readWindowLists, WINDOW_LISTS } from '../backup-lists';

const NONE = '[]';

/** `null`: what names this account is left out. */
type Rename = (account: string) => string | null;

export interface PhoneAccountNames {
    /** An account's id here → in the backup; `null`: it is not there yet. */
    readonly there: Rename;
    /** And back. */
    readonly here: Rename;
}

/** @param accounts each one's id here, then the ids his PCs gave it. */
export function accountNames(
    accounts: Iterable<readonly [here: string, there: readonly string[]]>
): PhoneAccountNames {
    const there = new Map<string, string | null>();
    const here = new Map<string, string>();
    for (const [own, theirs] of accounts) {
        there.set(own, theirs.includes(own) ? own : (theirs[0] ?? null));
        for (const id of theirs) here.set(id, own);
    }
    // An account of neither: left as it is named.
    const by =
        <T extends string | null>(names: ReadonlyMap<string, T>) =>
        (id: string): string | null => {
            const name = names.get(id);
            return name === undefined ? id : name;
        };
    return { there: by(there), here: by(here) };
}

/** The same text when it names no account that changes. */
function renamed(
    name: AuroraMergedListName,
    text: string,
    rename: Rename
): string {
    let moved = false;
    const renameAll = <T>(
        items: readonly T[],
        accountOf: (item: T) => string | undefined,
        under: (item: T, account: string) => T
    ): T[] => {
        const kept: T[] = [];
        for (const item of items) {
            const account = accountOf(item);
            const next = account === undefined ? undefined : rename(account);
            if (next === account) kept.push(item);
            else {
                moved = true;
                if (typeof next === 'string') kept.push(under(item, next));
            }
        }
        return kept;
    };
    let next: string;
    if (name === 'homeHidden')
        next = JSON.stringify(
            renameAll(
                parseAuroraHomeHiddenStore(text),
                (raw) => parseAuroraHomeHiddenMark(raw)?.account,
                (raw, account) => {
                    const mark = parseAuroraHomeHiddenMark(raw);
                    return mark === null
                        ? raw
                        : auroraHomeHiddenMark(
                              account,
                              mark.title,
                              mark.second
                          );
                }
            )
        );
    else if (name === 'titleLists')
        next = auroraTitleListsText(
            parseAuroraTitleLists(text).map((list) => ({
                ...list,
                titles: renameAll(
                    list.titles,
                    ({ account }) => account,
                    (title, account) => ({ ...title, account })
                ),
            }))
        );
    else if (name === 'waitedSearches')
        next = JSON.stringify(
            renameAll(
                searchesOf(text),
                ({ playlistId }) =>
                    typeof playlistId === 'string' ? playlistId : undefined,
                (search, playlistId) => ({ ...search, playlistId })
            )
        );
    else return text;
    if (!moved) return text;
    // An entry he had under both ids is one now: never shown twice.
    return name === 'homeHidden'
        ? JSON.stringify(parseAuroraHomeHiddenStore(next))
        : (mergeAuroraBackupList(name, NONE, next).text ?? next);
}

function searchesOf(text: string): Record<string, unknown>[] {
    try {
        const kept: unknown = JSON.parse(text);
        return (Array.isArray(kept) ? kept : []).filter(
            (search) => typeof search === 'object' && search !== null
        );
    } catch {
        return [];
    }
}

/**
 * The backup's lists as this phone names its accounts. Its own too: before
 * this, it kept those it took under the PC's ids, where no screen finds them.
 */
export function listsNamedHere(
    theirs: Readonly<Record<string, unknown>>,
    { here }: PhoneAccountNames
): Record<string, unknown> {
    const mine = readWindowLists(localStorage);
    const named: Record<string, unknown> = { ...theirs };
    for (const [name, key] of WINDOW_LISTS) {
        const text = theirs[name];
        if (typeof text === 'string') named[name] = renamed(name, text, here);
        const own = mine[name];
        if (own === undefined) continue;
        const next = renamed(name, own, here);
        if (next === own) continue;
        try {
            localStorage.setItem(key, next);
        } catch {
            // No room left: the next reading tries again.
        }
    }
    return named;
}

/**
 * Those that say more here than the backup just read: what he did before this
 * phone sent its lists, or while its storage was full.
 *
 * @param theirs the backup's texts, by name (`PhoneSettings.lists`).
 */
export function listsSayingMore(
    theirs: Readonly<Record<string, unknown>>,
    names: PhoneAccountNames
): AuroraMergedListName[] {
    return AURORA_MERGED_LIST_NAMES.filter((name) => {
        const other = theirs[name];
        return (
            joinedList(
                name,
                typeof other === 'string' ? other : null,
                names
            ) !== null
        );
    });
}

/** The text to write; `null`: the backup's says it all already. */
export function joinedList(
    id: string,
    theirs: string | null,
    { there }: PhoneAccountNames
): string | null {
    const name = AURORA_MERGED_LIST_NAMES.find((known) => known === id);
    const own = name && readWindowLists(localStorage)[name];
    if (name === undefined || own === undefined) return null;
    const mine = renamed(name, own, there);
    const { text, more } = mergeAuroraBackupList(name, mine, theirs ?? NONE);
    return more ? (text ?? mine) : null;
}
