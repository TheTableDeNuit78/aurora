/**
 * Hugo's Firebase backup, as read on the phone, made the backup file the app
 * already knows how to take back (the mobile app, 4.2): no second import, no
 * second format. The file already holds both sides, this phone's and the
 * PC's, since the import replaces an account's favourites, history and
 * resumes with the file's. An account where nothing changes is left out.
 *
 * `seen`, what the last reading said, settles what no date can: a PC that has
 * not touched an account since leaves the phone's own name, address and
 * password alone.
 */
import {
    backupEntryFingerprint,
    backupPortalType,
    m3uBackupEntry,
    rawM3uOf,
    stalkerBackupEntry,
    textHash,
    xtreamBackupEntry,
} from '@iptvnator/services/playlist-backup';
import { parseAppPlaylist } from '@iptvnator/shared/database/app-playlist-codec';
import type { PhoneBackupAccount } from '@iptvnator/shared/firebase-backup/phone';
import {
    extractStalkerItemId,
    type M3uPlaylistBackupEntry,
    type M3uRecentlyViewedItem,
    type Playlist,
    type PlaylistBackupEntry,
    type StalkerPlaylistBackupEntry,
    type StalkerPortalItem,
    type XtreamPlaylistBackupEntry,
} from '@iptvnator/shared/interfaces';
import {
    seenList,
    unitedList,
    unitedWatched,
    type PhoneListName,
} from './phone-backup-lists';
import {
    seenPlaces,
    unitedPositions,
    unitedUserState,
    type SeenPlaces,
} from './phone-backup-union';

/** `account`: when the account itself last changed on a PC. */
const ACCOUNT_SEEN = 'account';

/** Per account of the backup, by the hash of its id: it may hold a password. */
export type SeenAccounts = Readonly<Record<string, SeenPlaces>>;

export const accountSeenKey = (id: string): string => textHash(id);

export interface PhoneAccounts {
    /** What the import has to write; empty: this phone is up to date. */
    readonly entries: PlaylistBackupEntry[];
    /** To keep once the import succeeded, never before. */
    readonly seen: SeenAccounts;
}

export function phoneAccounts(
    accounts: readonly PhoneBackupAccount[],
    here: readonly PlaylistBackupEntry[],
    before: SeenAccounts
): PhoneAccounts {
    const mine = new Map(
        here.map((entry) => [backupEntryFingerprint(entry), entry])
    );
    const held = new Set(mine.keys());
    const changed = new Map<string, PlaylistBackupEntry>();
    // An account unreadable this once keeps its memory: forgotten, the next
    // good reading would bring back what was taken off here.
    const seen: Record<string, SeenPlaces> = { ...before };
    for (const account of accounts) {
        const playlist = accountPlaylist(account);
        const theirs = accountEntry(playlist);
        const print = backupEntryFingerprint(theirs);
        const own = mine.get(print);
        const key = accountSeenKey(account.id);
        const reading: Reading = {
            account,
            told: toldLists(account, playlist),
            // An account taken off here comes back whole, as never read.
            seen: held.has(print) ? (before[key] ?? {}) : {},
        };
        const both = unitedEntry(own, theirs, reading);
        seen[key] = seenOf(theirs, reading);
        if (own === undefined) withWholeList(both, playlist);
        if (JSON.stringify(both) === JSON.stringify(own)) continue;
        // Two accounts of the PC may be one here: the second adds to the first.
        mine.set(print, both);
        changed.set(print, both);
    }
    return { entries: [...changed.values()], seen };
}

/**
 * Which of an account's lists Firebase tells of. A list it does not tell of
 * (a damaged place, an account that never had one) says nothing: taken for an
 * empty one, it would take off the phone every favourite read before.
 */
interface ToldLists {
    readonly favorites: boolean;
    readonly recentlyViewed: boolean;
    readonly hiddenGroups: boolean;
}

/** One account being read: `seen`, what the last reading said of it. */
interface Reading {
    readonly account: PhoneBackupAccount;
    readonly told: ToldLists;
    readonly seen: SeenPlaces;
}

function toldLists(account: PhoneBackupAccount, playlist: Playlist): ToldLists {
    const { lists } = account;
    const told = (column: string, held: unknown): boolean => {
        if (lists === 'damaged') return false;
        // Never kept apart: only the payload of an older app may hold them.
        if (lists === null) return Array.isArray(held) && held.length > 0;
        return isListText(lists[column]);
    };
    return {
        favorites: told('favorites', playlist.favorites),
        recentlyViewed: told('recently_viewed', playlist.recentlyViewed),
        // In the payload alone, opened whole with the account or not at all.
        hiddenGroups: typeof account.value['payload'] === 'string',
    };
}

/** As the PC reads it back (`backup-kind-account-lists.ts`): none is empty. */
function isListText(text: unknown): boolean {
    if (text === undefined || text === null) return true;
    if (typeof text !== 'string') return false;
    try {
        return Array.isArray(JSON.parse(text));
    } catch {
        return false;
    }
}

/** The SQL names of an account's columns (`BACKUP_ACCOUNT_COLUMNS`) that differ. */
const RENAMED: Readonly<Record<string, string>> = {
    epg_urls: 'epgUrls',
    manual_epg_urls: 'manualEpgUrls',
    disabled_epg_urls: 'disabledEpgUrls',
    auto_import_epg: 'autoImportEpg',
    portal_url: 'portalUrl',
    recently_viewed: 'recentlyViewed',
};
const YES_OR_NO: readonly string[] = ['autoImportEpg', 'autoRefresh'];

/** The account as the PC's app reads it from its own base. */
export function accountPlaylist(account: PhoneBackupAccount): Playlist {
    const row: Record<string, unknown> = { id: account.id };
    const columns: Record<string, unknown> = { ...account.value };
    if (account.lists !== null) {
        // Kept apart: an older payload's own copy stays hidden.
        const apart = account.lists === 'damaged' ? {} : account.lists;
        for (const column of ['favorites', 'recently_viewed'])
            columns[column] = isListText(apart[column])
                ? (apart[column] ?? '[]')
                : '[]';
    }
    for (const column of Object.keys(columns)) {
        const name = RENAMED[column] ?? column;
        const value = columns[column];
        row[name] =
            YES_OR_NO.includes(name) && value !== null ? Boolean(value) : value;
    }
    return parseAppPlaylist(
        row as Parameters<typeof parseAppPlaylist>[0]
    ) as unknown as Playlist;
}

function accountEntry(playlist: Playlist): PlaylistBackupEntry {
    switch (backupPortalType(playlist)) {
        case 'xtream':
            return xtreamBackupEntry(playlist);
        case 'stalker':
            return stalkerBackupEntry(playlist, []);
        case 'm3u':
        default:
            // Its address names it: the text of a big list is built only for a
            // phone that has not this list yet (`withWholeList`).
            return m3uBackupEntry(
                playlist,
                playlist.url ? '' : rawM3uOf(playlist)
            );
    }
}

function withWholeList(entry: PlaylistBackupEntry, playlist: Playlist): void {
    if (entry.portalType === 'm3u' && entry.source.rawM3u === '')
        entry.source = { ...entry.source, rawM3u: rawM3uOf(playlist) };
}

function unitedEntry(
    own: PlaylistBackupEntry | undefined,
    theirs: PlaylistBackupEntry,
    reading: Reading
): PlaylistBackupEntry {
    // The same fingerprint: the same kind of account on both sides.
    switch (theirs.portalType) {
        case 'xtream':
            return unitedXtream(
                own as XtreamPlaylistBackupEntry | undefined,
                theirs,
                reading
            );
        case 'stalker':
            return unitedStalker(
                own as StalkerPlaylistBackupEntry | undefined,
                theirs,
                reading
            );
        case 'm3u':
        default:
            return unitedM3u(
                own as M3uPlaylistBackupEntry | undefined,
                theirs,
                reading
            );
    }
}

/**
 * The account itself: the PC's when it changed there since the last reading,
 * its place in the phone's list kept; else the phone's own.
 */
function unitedBase<T extends PlaylistBackupEntry>(
    own: T | undefined,
    theirs: T,
    { account, seen }: Reading
): T {
    if (own === undefined) return theirs;
    if (seen[ACCOUNT_SEEN] === account.at) return own;
    return {
        ...own,
        ...theirs,
        exportedId: own.exportedId,
        ...(own.position === undefined ? {} : { position: own.position }),
    };
}

function unitedXtream(
    own: XtreamPlaylistBackupEntry | undefined,
    theirs: XtreamPlaylistBackupEntry,
    reading: Reading
): XtreamPlaylistBackupEntry {
    const { account, seen } = reading;
    const base = unitedBase(own, theirs, reading);
    return {
        ...base,
        connection: { ...own?.connection, ...base.connection },
        userState: unitedUserState(own?.userState, account.children, seen),
    };
}

/** Two kinds of a portal may share an id. */
const stalkerKey = (item: StalkerPortalItem): string =>
    [
        item.favoriteContentType ?? item.category_id ?? '',
        extractStalkerItemId(item),
    ].join('/');

function unitedStalker(
    own: StalkerPlaylistBackupEntry | undefined,
    theirs: StalkerPlaylistBackupEntry,
    reading: Reading
): StalkerPlaylistBackupEntry {
    const { account, told, seen } = reading;
    const base = unitedBase(own, theirs, reading);
    return {
        ...base,
        connection: { ...own?.connection, ...base.connection },
        userState: {
            ...own?.userState,
            playbackPositions: unitedPositions(
                own?.userState.playbackPositions,
                account.children,
                seen
            ),
            favorites: unitedList(
                'favorites',
                own?.userState.favorites ?? [],
                told.favorites ? theirs.userState.favorites : undefined,
                seen,
                stalkerKey
            ),
            recentlyViewed: unitedWatched(
                own?.userState.recentlyViewed ?? [],
                told.recentlyViewed
                    ? theirs.userState.recentlyViewed
                    : undefined,
                seen,
                stalkerKey
            ),
        },
    };
}

const text = (value: string): string => value;
const watchedKey = (item: M3uRecentlyViewedItem): string => item.url;

function unitedM3u(
    own: M3uPlaylistBackupEntry | undefined,
    theirs: M3uPlaylistBackupEntry,
    reading: Reading
): M3uPlaylistBackupEntry {
    const { told, seen } = reading;
    const base = unitedBase(own, theirs, reading);
    return {
        ...base,
        // The same list, refreshed by this phone: its own channels stay.
        source: own?.source ?? theirs.source,
        userState: {
            favorites: unitedList(
                'favorites',
                own?.userState.favorites ?? [],
                told.favorites ? theirs.userState.favorites : undefined,
                seen,
                text
            ),
            recentlyViewed: unitedWatched(
                own?.userState.recentlyViewed ?? [],
                told.recentlyViewed
                    ? theirs.userState.recentlyViewed
                    : undefined,
                seen,
                watchedKey
            ),
            hiddenGroupTitles: unitedList(
                'hidden_groups',
                own?.userState.hiddenGroupTitles ?? [],
                told.hiddenGroups
                    ? theirs.userState.hiddenGroupTitles
                    : undefined,
                seen,
                text
            ),
        },
    };
}

/** Without the lists: those are known whole, by `seenList`. */
function seenTitles(before: SeenPlaces): SeenPlaces {
    const titles: Record<string, number> = {};
    for (const place of Object.keys(before))
        if (!place.startsWith('list/')) titles[place] = before[place];
    return titles;
}

function seenOf(
    theirs: PlaylistBackupEntry,
    { account, told, seen: before }: Reading
): SeenPlaces {
    const { at } = account;
    const own = {
        // So does a title: only its own `at` is ever compared.
        ...seenTitles(before),
        [ACCOUNT_SEEN]: at,
        ...seenPlaces(account.children),
    };
    if (theirs.portalType === 'xtream') return own;
    const list = <T>(
        name: PhoneListName,
        isTold: boolean,
        items: readonly T[],
        keyOf: (item: T) => string
    ): SeenPlaces =>
        seenList(name, isTold ? items : undefined, at, before, keyOf);
    if (theirs.portalType === 'stalker') {
        const { favorites, recentlyViewed } = theirs.userState;
        return {
            ...own,
            ...list('favorites', told.favorites, favorites, stalkerKey),
            ...list(
                'recently_viewed',
                told.recentlyViewed,
                recentlyViewed,
                stalkerKey
            ),
        };
    }
    const { favorites, recentlyViewed, hiddenGroupTitles } = theirs.userState;
    return {
        ...own,
        ...list('favorites', told.favorites, favorites, text),
        ...list(
            'recently_viewed',
            told.recentlyViewed,
            recentlyViewed,
            watchedKey
        ),
        ...list('hidden_groups', told.hiddenGroups, hiddenGroupTitles, text),
    };
}
