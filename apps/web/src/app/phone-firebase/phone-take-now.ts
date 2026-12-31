/**
 * What Hugo's PCs and his tablet just did, put in the phone at once (the mobile
 * app, 5.1; Hugo, 30 Dec 2026 at 15:34: « faudrait l’avoir instant comme entre
 * 2 pc »): each place heard by itself, as on the PC (`backup-listen-apply`).
 *
 * A whole reading (`phone-firebase`) waits for a quiet moment, for its import
 * replaces lists read seconds before. Here nothing is waited for between what
 * is read and what is written: what he does on this phone at that very moment,
 * a film that plays or a finger on the page, is in what is read.
 *
 * It asks Firebase for nothing. What it cannot place (an account the last
 * reading did not know, a restore still waiting) is left to a whole reading.
 */
import type { Injector } from '@angular/core';
import {
    PlaylistsService,
    USER_DATA_STORAGE,
    XtreamPendingRestoreService,
} from '@iptvnator/services';
import { xtreamBackupEntry } from '@iptvnator/services/playlist-backup';
import { PwaXtreamBackupStorage } from '@iptvnator/services/pwa-xtream-backup-storage';
import type { PhoneNews } from '@iptvnator/shared/firebase-backup/phone';
import type {
    Playlist,
    XtreamPlaylistBackupEntry,
} from '@iptvnator/shared/interfaces';
import { firstValueFrom } from 'rxjs';
import { announceHostedMirrorWatched } from '../services/hosted-mirror-incoming.service';
import { withTakenOff } from './phone-backup-gestures';
import { accountSeenKey, type SeenAccounts } from './phone-backup-manifest';
import { keepPhoneMemory, readPhoneMemory } from './phone-backup-memory';
import { seenKey, seenPlaces, unitedUserState } from './phone-backup-union';
import { datedFavorites, waitingGestures } from './phone-gestures';
import { accountMark, readHeardPlaces } from './phone-heard-places';

/** The backup these news are of. */
export interface PhoneNewsOf {
    readonly uid: string;
    /** `gesturesOwner`. */
    readonly owner: string;
    readonly news: PhoneNews;
}

/**
 * @param now asked right before the writing; `null`: not at this moment.
 * @returns whether the app holds it all.
 */
export async function takeNow(
    injector: Injector,
    now: () => PhoneNewsOf | null
): Promise<boolean> {
    const playlists = (await firstValueFrom(
        injector.get(PlaylistsService).getAllPlaylists()
    )) as readonly Playlist[];
    // From here on, nothing is waited for.
    const heard = now();
    if (heard === null) return false;
    const { uid, owner, news } = heard;
    const known = readHeardPlaces(uid);
    const memory = readPhoneMemory(localStorage, uid);
    const seen: Record<string, SeenAccounts[string]> = { ...memory.accounts };
    const left = new Set(news.children.keys());
    const changed = { favorites: false, history: false, positions: false };
    let learned = false;
    for (const playlist of playlists) {
        const mark = accountMark(playlist);
        if (mark === null) continue;
        // Two accounts of the PC may be one here.
        (known.places[mark] ?? []).forEach((place, i) => {
            const id = known.ids[mark]?.[i];
            const key = id === undefined ? '' : accountSeenKey(id);
            const before = seen[key];
            if (id === undefined || before === undefined) return;
            const children = (news.children.get(place) ?? []).filter(
                (child) => before[seenKey(child)] !== child.at
            );
            if (children.length > 0) {
                try {
                    const lists = join(injector, owner, playlist, seen, {
                        id,
                        children,
                    });
                    if (lists === null) return;
                    changed.favorites ||= lists.favorites;
                    changed.history ||= lists.history;
                    changed.positions ||= lists.positions;
                } catch {
                    // No room left, or lists it cannot read: a whole reading.
                    return;
                }
                seen[key] = { ...before, ...seenPlaces(children) };
                learned = true;
            }
            left.delete(place);
        });
    }
    if (learned)
        keepPhoneMemory(localStorage, uid, { ...memory, accounts: seen });
    // The open pages show it at once, as on the PC (`firebase-applied-refresh`).
    announceHostedMirrorWatched(changed);
    if (left.size > 0 || news.partly) return false;
    news.taken();
    return true;
}

type Twin = Parameters<typeof withTakenOff>[1][number]['accounts'][number];

/** `null`: a restore still waits for this account, its lists are not all here. */
function join(
    injector: Injector,
    owner: string,
    playlist: Playlist,
    seen: SeenAccounts,
    twin: Twin
): ReturnType<PwaXtreamBackupStorage['replaceNow']> | null {
    if (injector.get(XtreamPendingRestoreService).getOrThrow(playlist._id))
        return null;
    const storage = new PwaXtreamBackupStorage(injector.get(USER_DATA_STORAGE));
    const [own] = datedFavorites(owner, [
        storage.exportInto(xtreamBackupEntry(playlist)),
    ]) as XtreamPlaylistBackupEntry[];
    // What he took off here a moment ago, not sent yet, stays off.
    const off = withTakenOff(
        seen,
        [{ own, accounts: [twin] }],
        waitingGestures(owner)
    );
    return storage.replaceNow(
        own,
        unitedUserState(
            own.userState,
            twin.children,
            off[accountSeenKey(twin.id)]
        )
    );
}
