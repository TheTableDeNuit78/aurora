/**
 * The source pinned for a film (« Épingler »), on a PC and on this phone, made
 * one (the mobile app, 4.34). A film has one pin, whatever the accounts: the
 * latest wins, and one moved to another account leaves the first. Taken off on
 * a PC, it goes away here when the phone's own is older; taken off here, it
 * stays off until a PC pins it anew. The phone writes nothing in Firebase.
 *
 * A film goes by its hashed place: a deletion says no more of it, and the
 * phone's memory holds no title.
 */
import {
    backupEntryFingerprint,
    backupPortalType,
    xtreamBackupEntry,
} from '@iptvnator/services/playlist-backup';
import {
    phoneHashedSegment,
    type PhoneBackup,
} from '@iptvnator/shared/firebase-backup/phone';
import type {
    PlaylistBackupEntry,
    XtreamBackupSourcePin,
    XtreamPlaylistBackupEntry,
} from '@iptvnator/shared/interfaces';
import {
    accountPlaylist,
    phoneAccounts,
    type PhoneAccounts,
    type SeenAccounts,
} from './phone-backup-manifest';
import { timeOf } from './phone-backup-union';

/** Beside the accounts, each under its hash, in what the phone remembers. */
const PINS_SEEN = 'pins';

interface HeldPin {
    /** The fingerprint of the account it points at. */
    readonly print: string;
    readonly pin: XtreamBackupSourcePin;
}

/** `phoneAccounts`, their pins joined too. */
export async function phoneAccountsAndPins(
    { accounts, pins }: Pick<PhoneBackup, 'accounts' | 'pins'>,
    here: readonly PlaylistBackupEntry[],
    before: SeenAccounts
): Promise<PhoneAccounts> {
    const united = phoneAccounts(accounts, here, before);
    if (pins.length === 0) return united;

    const known = new Set(here.map((entry) => backupEntryFingerprint(entry)));
    const entries = new Map<string, XtreamPlaylistBackupEntry>();
    for (const entry of [...here, ...united.entries])
        if (entry.portalType === 'xtream')
            entries.set(backupEntryFingerprint(entry), entry);
    const held = new Map<string, HeldPin>();
    for (const [print, { userState }] of entries)
        for (const pin of userState.sourcePins ?? [])
            held.set(await phoneHashedSegment(pin.matchKey), { print, pin });

    const prints = printsOf(accounts, pins);
    const last = before[PINS_SEEN] ?? {};
    const seen: Record<string, number> = { ...last };
    const moved = new Set<string>();
    for (const { segment, at, pin } of pins) {
        const mine = held.get(segment);
        const mineAt = mine === undefined ? null : timeOf(mine.pin.updatedAt);
        if (pin === null) {
            if (mine === undefined || mineAt === null || mineAt > at) continue;
            held.delete(segment);
            moved.add(mine.print);
            continue;
        }
        const print = prints.get(pin.playlistId);
        // Its account did not come: neither taken nor remembered, it will be
        // when the account does.
        if (print === undefined || !entries.has(print)) continue;
        seen[segment] = at;
        if (
            mine === undefined
                ? known.has(print) && last[segment] === at
                : mineAt === null || mineAt >= at
        )
            continue;
        const { matchKey, contentId } = pin;
        const updatedAt = new Date(at).toISOString();
        held.set(segment, { print, pin: { matchKey, contentId, updatedAt } });
        moved.add(print);
        if (mine !== undefined) moved.add(mine.print);
    }

    const changed = new Map(
        united.entries.map((entry) => [backupEntryFingerprint(entry), entry])
    );
    for (const print of moved) {
        const entry = entries.get(print);
        if (entry === undefined) continue;
        const sourcePins = [...held.values()]
            .filter((it) => it.print === print)
            .map(({ pin }) => pin);
        changed.set(print, {
            ...entry,
            userState: { ...entry.userState, sourcePins },
        });
    }
    return {
        entries: [...changed.values()],
        seen: { ...united.seen, [PINS_SEEN]: seen },
    };
}

/** The accounts the pins name, by their id on the PC: no other is opened. */
function printsOf(
    accounts: PhoneBackup['accounts'],
    pins: PhoneBackup['pins']
): ReadonlyMap<string, string> {
    const named = new Set(pins.map(({ pin }) => pin?.playlistId));
    const prints = new Map<string, string>();
    for (const account of accounts) {
        if (!named.has(account.id)) continue;
        const playlist = accountPlaylist(account);
        if (backupPortalType(playlist) === 'xtream')
            prints.set(
                account.id,
                backupEntryFingerprint(xtreamBackupEntry(playlist))
            );
    }
    return prints;
}
