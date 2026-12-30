/**
 * Where, in Hugo's backup, what his PCs heard of each account is (the mobile
 * app, 4.7): written after each reading of the backup, when its accounts are
 * open; the day's reading of the titles (`phone-heard`) then opens nothing.
 * Hashes, a date and the ids his PCs drew at random alone: no name, no
 * address, no password.
 */
import {
    backupEntryFingerprint,
    backupPortalType,
    textHash,
    xtreamBackupEntry,
} from '@iptvnator/services/playlist-backup';
import {
    phoneHashedSegment,
    type PhoneBackupAccount,
} from '@iptvnator/shared/firebase-backup/phone';
import type { Playlist } from '@iptvnator/shared/interfaces';
import { accountPlaylist } from './phone-backup-manifest';

const PREFIX = 'aurora:phone-heard:';

export interface HeardPlaces {
    /** When the titles were last asked for, epoch ms; 0: never. */
    readonly askedAt: number;
    /** An account of this phone (`accountMark`) → its places in the backup. */
    readonly places: Readonly<Record<string, readonly string[]>>;
    /** And its ids there, which his lists name it by (`phone-lists`). */
    readonly ids: Readonly<Record<string, readonly string[]>>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

function textsBy(kept: unknown): Record<string, string[]> {
    const texts: Record<string, string[]> = {};
    if (!isRecord(kept)) return texts;
    for (const [mark, all] of Object.entries(kept))
        if (Array.isArray(all))
            texts[mark] = all.filter((one) => typeof one === 'string');
    return texts;
}

export function readHeardPlaces(uid: string): HeardPlaces {
    try {
        const kept: unknown = JSON.parse(
            localStorage.getItem(PREFIX + uid) ?? '{}'
        );
        if (isRecord(kept))
            return {
                askedAt: Number(kept['askedAt']) || 0,
                places: textsBy(kept['places']),
                ids: textsBy(kept['ids']),
            };
    } catch {
        // Damaged: as never read.
    }
    return { askedAt: 0, places: {}, ids: {} };
}

export function keepHeardPlaces(uid: string, kept: HeardPlaces): void {
    try {
        localStorage.setItem(PREFIX + uid, JSON.stringify(kept));
    } catch {
        // Not kept: no title is asked for, those already here stay.
    }
}

/** « Se déconnecter »: the titles already taken stay, as the accounts do. */
export function forgetHeardPlaces(uid: string): void {
    try {
        localStorage.removeItem(PREFIX + uid);
    } catch {
        // A storage that refuses keeps nothing either.
    }
}

/**
 * The same account here and there, whatever its id or its name; `null`: a
 * list or a portal, whose titles no PC listens to.
 */
export function accountMark(playlist: Playlist): string | null {
    return backupPortalType(playlist) === 'xtream'
        ? textHash(backupEntryFingerprint(xtreamBackupEntry(playlist)))
        : null;
}

/** An account the last reading did not know is not to wait a day. */
export async function rememberHeardPlaces(
    uid: string,
    accounts: readonly PhoneBackupAccount[]
): Promise<void> {
    const places: Record<string, string[]> = {};
    const ids: Record<string, string[]> = {};
    for (const account of accounts) {
        const mark = accountMark(accountPlaylist(account));
        if (mark === null) continue;
        (places[mark] ??= []).push(await phoneHashedSegment(account.id));
        (ids[mark] ??= []).push(account.id);
    }
    const before = readHeardPlaces(uid);
    const known = Object.keys(places).every((mark) =>
        places[mark].every((place) => before.places[mark]?.includes(place))
    );
    const askedAt = known ? before.askedAt : 0;
    keepHeardPlaces(uid, { askedAt, places, ids });
}
