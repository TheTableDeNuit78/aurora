/**
 * This phone's titles set against the ones just read in Hugo's backup (the
 * mobile app, 5.1). Before the two are joined: a title taken off here, whose
 * deletion did not leave yet, stays off, and a category hidden or shown again
 * here stays as he chose it. Once they are: what the backup lacks, or holds
 * older, is to leave too: what he did before this phone knew the backup, or
 * while its storage was full. The PC does the same with its own base
 * (`backup-verify.ts`).
 */
import {
    backupEntryFingerprint,
    backupPortalType,
    xtreamBackupEntry,
} from '@iptvnator/services/playlist-backup';
import type {
    BackupChild,
    PhoneBackupAccount,
    PhoneMarkKind,
} from '@iptvnator/shared/firebase-backup/phone';
import type {
    PlaylistBackupEntry,
    XtreamPlaylistBackupEntry,
} from '@iptvnator/shared/interfaces';
import {
    accountPlaylist,
    accountSeenKey,
    type SeenAccounts,
} from './phone-backup-manifest';
import { isHiddenThere, seenKey } from './phone-backup-union';
import { isNewer, timeOf } from './phone-dates';
import type { PhoneGesture, PhoneTitle, PhoneTitleAt } from './phone-gestures';

/** Those the phone's lists date. */
type DatedKind = Exclude<PhoneMarkKind, 'category'>;

/** An account of this phone, and the same one as each PC made it. */
export interface PhoneTwins {
    readonly own: XtreamPlaylistBackupEntry;
    readonly accounts: readonly PhoneTwin[];
}

type PhoneTwin = Pick<PhoneBackupAccount, 'id' | 'children'>;

export function phoneTwins(
    accounts: readonly PhoneBackupAccount[],
    here: readonly PlaylistBackupEntry[]
): PhoneTwins[] {
    const byPrint = new Map<string, PhoneBackupAccount[]>();
    for (const account of accounts) {
        const playlist = accountPlaylist(account);
        if (backupPortalType(playlist) !== 'xtream') continue;
        const print = backupEntryFingerprint(xtreamBackupEntry(playlist));
        byPrint.set(print, [...(byPrint.get(print) ?? []), account]);
    }
    const twins: PhoneTwins[] = [];
    for (const own of here) {
        if (own.portalType !== 'xtream') continue;
        const same = byPrint.get(backupEntryFingerprint(own));
        if (same !== undefined) twins.push({ own, accounts: same });
    }
    return twins;
}

/** A title taken off here; a category, hidden or shown again. */
const isLastWord = (
    gesture: PhoneGesture
): gesture is PhoneGesture & { readonly kind: PhoneMarkKind } =>
    gesture.kind === 'category' ||
    (gesture.op === 'delete' && gesture.kind !== 'list');

/**
 * What the last reading said, and what he took off here since: the joining
 * (`phone-backup-union`) leaves both off, and a category as he chose it here.
 * A PC's later word wins.
 */
export function withTakenOff(
    seen: SeenAccounts,
    twins: readonly PhoneTwins[],
    gestures: readonly PhoneGesture[]
): SeenAccounts {
    const off = gestures.filter(isLastWord);
    if (off.length === 0) return seen;
    const all: Record<string, SeenAccounts[string]> = { ...seen };
    for (const { own, accounts } of twins) {
        const since = new Map(
            off
                .filter(({ playlistId }) => playlistId === own.exportedId)
                .map((gesture) => [seenKey(gesture), gesture.changedAt])
        );
        for (const { id, children } of accounts) {
            const places = { ...all[accountSeenKey(id)] };
            for (const child of children) {
                const at = since.get(seenKey(child));
                if (at !== undefined && at >= child.at)
                    places[seenKey(child)] = child.at;
            }
            all[accountSeenKey(id)] = places;
        }
    }
    return all;
}

export interface PhoneComparison {
    /** Newer here, or nowhere in the backup. */
    readonly later: readonly PhoneTitleAt[];
    /** Favourites this phone holds without a date, at the backup's. */
    readonly dated: readonly PhoneTitleAt[];
}

/** The PC's own column of each kind's date. */
const DATED_BY: Readonly<Record<DatedKind, string>> = {
    favorite: 'added_at',
    recent: 'viewed_at',
    position: 'updated_at',
};

/** @param seen what the reading before this one said. */
export function comparePhoneTitles(
    twins: readonly PhoneTwins[],
    seen: SeenAccounts,
    now: number
): PhoneComparison {
    const later: PhoneTitleAt[] = [];
    const dated: PhoneTitleAt[] = [];
    for (const { own, accounts } of twins) {
        const there = newestPlaces(accounts);
        for (const title of hiddenOf(own)) {
            const key = seenKey(title);
            const child = there.get(key);
            // No date here: what a PC said of it since then wins
            // (`phone-backup-union`). One shown here is never told from one
            // this phone never took: only his gesture says that.
            const known = accounts.some(
                ({ id }) => seen[accountSeenKey(id)]?.[key] === child?.at
            );
            if (child === undefined || (known && !isHiddenThere(child)))
                later.push({ ...title, at: now });
        }
        for (const { at, ...title } of titlesOf(own)) {
            const child = there.get(seenKey(title));
            if (child === undefined) {
                later.push({ ...title, at: at ?? now });
                continue;
            }
            if (child.value === null) {
                if (at !== null && at > child.at) later.push({ ...title, at });
                continue;
            }
            const theirs =
                timeOf(child.value[DATED_BY[title.kind]]) ?? child.at;
            if (at !== null && isNewer(at, theirs))
                later.push({ ...title, at });
            else if (
                title.kind === 'favorite' &&
                (at === null || isNewer(theirs, at))
            )
                dated.push({ ...title, at: theirs });
        }
    }
    return { later, dated };
}

/** Two accounts of the PC may be one here: the last word of both. */
function newestPlaces(
    accounts: readonly PhoneTwin[]
): ReadonlyMap<string, BackupChild> {
    const places = new Map<string, BackupChild>();
    for (const { children } of accounts)
        for (const child of children) {
            const known = places.get(seenKey(child));
            if (known === undefined || child.at > known.at)
                places.set(seenKey(child), child);
        }
    return places;
}

/** The categories he hides here. */
function hiddenOf({ exportedId, userState }: PhoneTwins['own']) {
    return userState.hiddenCategories.map(({ categoryType, xtreamId }) => ({
        kind: 'category' as const,
        playlistId: exportedId,
        type: categoryType,
        id: String(xtreamId),
    }));
}

type Held = PhoneTitle & {
    readonly kind: DatedKind;
    readonly at: number | null;
};

function titlesOf({ exportedId, userState }: PhoneTwins['own']): Held[] {
    const held = (
        kind: DatedKind,
        type: string,
        id: number,
        date: unknown
    ): Held => ({
        kind,
        playlistId: exportedId,
        type,
        id: String(id),
        at: timeOf(date),
    });
    return [
        ...userState.favorites.map(({ contentType, xtreamId, addedAt }) =>
            held('favorite', contentType, xtreamId, addedAt)
        ),
        ...userState.recentlyViewed.map(({ contentType, xtreamId, viewedAt }) =>
            held('recent', contentType, xtreamId, viewedAt)
        ),
        ...userState.playbackPositions.map(
            ({ contentType, contentXtreamId, updatedAt }) =>
                held('position', contentType, contentXtreamId, updatedAt)
        ),
    ];
}
