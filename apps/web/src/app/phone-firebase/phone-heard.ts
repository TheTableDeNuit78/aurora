/**
 * The titles Hugo's PCs heard in French, taken from his Firebase backup by the
 * phone app itself (the mobile app, 4.7; Hugo, 23 Dec 2026 at 03:22: « Tout
 * doit se gérer directement dans l'application »). Listening again on the
 * phone would cost hours of battery: the PCs did it, and what they found is in
 * the backup (`backup-kind-heard.ts`).
 *
 * About 10 MB, so: once a day at most, on Wi-Fi (`heavyWaits`), once nothing
 * plays and no finger is on the page. Of these, only the titles heard in French are kept
 * (740 of his), account by account, under the PC's own row: the lists
 * (`provider-heard-rows`), the favorites and the Home (`HeardFrenchTitles`)
 * read it there.
 */
import { Injector } from '@angular/core';
import {
    PWA_CATALOG_RELOAD_GATE,
    untouched,
} from '@iptvnator/portal/xtream/data-access';
import {
    announceContentLanguageChange,
    PlaylistsService,
} from '@iptvnator/services';
import { FirebaseRestClient } from '@iptvnator/shared/firebase-backup';
import {
    readPhoneHeard,
    type PhoneHeardTitle,
} from '@iptvnator/shared/firebase-backup/phone';
import {
    HEARD_FRENCH_PREFIX,
    heardAsFrench,
    heardFrenchKey,
    heavyWaits,
    parseHeardFrench,
    type Playlist,
} from '@iptvnator/shared/interfaces';
import { firstValueFrom } from 'rxjs';
import type {
    PhoneFirebaseAddress,
    PhoneFirebaseConnection,
} from './phone-firebase';
import {
    accountMark,
    keepHeardPlaces,
    readHeardPlaces,
} from './phone-heard-places';

const DAY_MS = 24 * 60 * 60 * 1000;
/** A reading that failed is not tried again at each opening. */
const AGAIN_MS = 60 * 60 * 1000;
/** Half of 10 MB in one answer, on a slow Wi-Fi. */
const READ_TIMEOUT_MS = 120_000;
const TYPES = ['movie', 'series'] as const;

type HeardTitle = Omit<PhoneHeardTitle, 'id'>;

function isDue(uid: string): boolean {
    const { askedAt, places } = readHeardPlaces(uid);
    return (
        Object.keys(places).length > 0 &&
        Math.abs(Date.now() - askedAt) >= DAY_MS &&
        !heavyWaits()
    );
}

let reading = false;

/** Nothing when it is too early, on mobile data, or being done. */
export async function readHeardOfTheDay(
    injector: Injector,
    address: PhoneFirebaseAddress,
    { session }: PhoneFirebaseConnection,
    quiet = () => untouched(injector.get(PWA_CATALOG_RELOAD_GATE))
): Promise<void> {
    const { uid } = session;
    if (reading || !isDue(uid)) return;
    reading = true;
    try {
        await quiet();
        // The Wi-Fi may have gone during a whole film.
        if (!isDue(uid)) return;
        const { places } = readHeardPlaces(uid);
        keepHeardPlaces(uid, {
            askedAt: Date.now() - DAY_MS + AGAIN_MS,
            places,
        });
        const client = new FirebaseRestClient(address, {
            timeoutMs: READ_TIMEOUT_MS,
        });
        const fresh = await client.fresh(session);
        const accounts = await firstValueFrom(
            injector.get(PlaylistsService).getAllPlaylists()
        );
        let changed = false;
        for (const account of accounts as readonly Playlist[]) {
            const own = places[accountMark(account) ?? ''];
            if (!own) continue;
            const heard = new Map<string, HeardTitle>();
            for (const place of own)
                for (const type of TYPES)
                    for (const { id, ...title } of await readPhoneHeard(
                        client,
                        fresh,
                        place,
                        type
                    )) {
                        // Two PCs may have read the same sheet: the newest
                        // reading, as between them.
                        const key = heardFrenchKey(type, id);
                        const before = heard.get(key);
                        if (!before || before.t < title.t)
                            heard.set(key, title);
                    }
            if (keepHeard(account._id, heard)) changed = true;
        }
        keepHeardPlaces(uid, { askedAt: Date.now(), places });
        // The open lists, the Home and the « FR » labels read them at once.
        if (changed) announceContentLanguageChange();
    } catch {
        // The titles he has stay; asked again in an hour.
    } finally {
        reading = false;
    }
}

/** Whether the account's titles heard in French are others than before. */
function keepHeard(
    playlistId: string,
    heard: ReadonlyMap<string, HeardTitle>
): boolean {
    const all: Record<string, HeardTitle> = {};
    for (const [key, title] of heard) all[key] = title;
    // By the PC's own reader: a verdict it does not know is dropped.
    const french = parseHeardFrench(JSON.stringify(all));
    for (const key of Object.keys(french))
        if (!heardAsFrench(french[key])) delete french[key];
    const row = Object.keys(french).length > 0 ? JSON.stringify(french) : null;
    const name = `${HEARD_FRENCH_PREFIX}${playlistId}`;
    if (localStorage.getItem(name) === row) return false;
    if (row === null) localStorage.removeItem(name);
    else localStorage.setItem(name, row);
    return true;
}
