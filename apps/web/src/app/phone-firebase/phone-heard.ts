/**
 * The titles Hugo's PCs heard in French, taken from his Firebase backup by the
 * phone app itself (the mobile app, 4.7; Hugo, 23 Dec 2026 at 03:22: « Tout
 * doit se gérer directement dans l'application »). Listening to it all again
 * on the phone would cost hours of battery: the PCs did it, and what they found
 * is in the backup (`backup-kind-heard.ts`).
 *
 * About 10 MB, so: once a day at most, on Wi-Fi (`heavyWaits`), once nothing
 * plays and no finger is on the page. Of these, only the titles heard in French are kept
 * (740 of his), account by account, under the PC's own row: the lists
 * (`provider-heard-rows`), the favorites and the Home (`HeardFrenchTitles`)
 * read it there.
 *
 * Then the phone listens itself to the titles arrived since (4.8,
 * `provider-listening`): what it hears is kept apart, whatever the verdict,
 * until a PC has read it, and what is French joins that same row.
 */
import { Injector } from '@angular/core';
import {
    PWA_CATALOG_RELOAD_GATE,
    PwaXtreamDataSource,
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
    needsListening,
    parseHeardFrench,
    PHONE_LISTENED_PREFIX,
    type HeardFrenchEntry,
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
/**
 * Only what arrived these last 30 days is listened to (`LISTEN_DAYS`): read
 * before that and not French, a title is never asked again, nor kept.
 */
const LISTENED_MS = 31 * DAY_MS;

type HeardTitle = Omit<PhoneHeardTitle, 'id'>;
type Heard = Record<string, HeardFrenchEntry>;

function isDue(uid: string): boolean {
    const { askedAt, places } = readHeardPlaces(uid);
    return (
        Object.keys(places).length > 0 &&
        Math.abs(Date.now() - askedAt) >= DAY_MS &&
        !heavyWaits()
    );
}

let reading = false;
let listening = false;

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
    const listenings: (() => Promise<void>)[] = [];
    let changed = false;
    // The open lists, the Home and the « FR » labels read them at once.
    const tell = () => {
        if (changed) announceContentLanguageChange();
        changed = false;
    };
    try {
        await quiet();
        // The Wi-Fi may have gone during a whole film.
        if (!isDue(uid)) return;
        const known = readHeardPlaces(uid);
        const { places } = known;
        keepHeardPlaces(uid, {
            ...known,
            askedAt: Date.now() - DAY_MS + AGAIN_MS,
        });
        const client = new FirebaseRestClient(address, {
            timeoutMs: READ_TIMEOUT_MS,
        });
        const fresh = await client.fresh(session);
        const accounts = await firstValueFrom(
            injector.get(PlaylistsService).getAllPlaylists()
        );
        const source = injector.get(PwaXtreamDataSource);
        for (const account of accounts as readonly Playlist[]) {
            const mark = accountMark(account);
            if (mark === null) continue;
            const own = places[mark];
            const heard = new Map<string, HeardTitle>();
            for (const place of own ?? [])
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
            const all = keepHeard(account._id, own && heard);
            if (all.changed) changed = true;
            const listen = await source.listenToNewTitles(
                account._id,
                all.titles,
                (entries) => {
                    if (noteListened(account._id, entries)) changed = true;
                }
            );
            if (listen) listenings.push(listen);
        }
        keepHeardPlaces(uid, { ...known, askedAt: Date.now() });
    } catch {
        // The titles he has stay; asked again in an hour.
    } finally {
        reading = false;
        tell();
    }
    // Minutes, or hours behind a film: another backup is read meanwhile.
    if (listening || listenings.length === 0) return;
    listening = true;
    try {
        for (const listen of listenings) {
            await listen();
            tell();
        }
    } catch {
        // What it heard is kept; the rest another day.
    } finally {
        listening = false;
    }
}

/**
 * All that was heard in the account, and whether its French titles are others
 * than before. An account that is not in the backup keeps those it has.
 */
function keepHeard(
    playlistId: string,
    heard: ReadonlyMap<string, HeardTitle> | undefined
): { readonly titles: Heard; readonly changed: boolean } {
    const all: Record<string, HeardTitle> = {};
    for (const [key, title] of heard ?? []) all[key] = title;
    // By the PC's own reader: a verdict it does not know is dropped.
    const titles = heard
        ? parseHeardFrench(JSON.stringify(all))
        : readRow(HEARD_FRENCH_PREFIX, playlistId);
    const own = readRow(PHONE_LISTENED_PREFIX, playlistId);
    for (const key of Object.keys(own)) {
        const { n, t } = own[key];
        const pc = titles[key];
        if (pc && (pc.t > t || !needsListening(pc, n))) delete own[key];
        else if (!heardAsFrench(own[key]) && Date.now() - t >= LISTENED_MS)
            delete own[key];
        else titles[key] = own[key];
    }
    keepRow(PHONE_LISTENED_PREFIX, playlistId, own);
    const french: Heard = {};
    for (const key of Object.keys(titles))
        if (heardAsFrench(titles[key])) french[key] = titles[key];
    return {
        titles,
        changed: keepRow(HEARD_FRENCH_PREFIX, playlistId, french),
    };
}

/** What the phone just heard; whether a title shows, or leaves, by it. */
function noteListened(
    playlistId: string,
    entries: readonly [string, HeardFrenchEntry][]
): boolean {
    const own = readRow(PHONE_LISTENED_PREFIX, playlistId);
    const french = readRow(HEARD_FRENCH_PREFIX, playlistId);
    let changed = false;
    for (const [key, entry] of entries) {
        own[key] = entry;
        const before: HeardFrenchEntry | undefined = french[key];
        if (heardAsFrench(entry)) {
            if (before?.n !== entry.n) changed = true;
            french[key] = entry;
        } else if (before) {
            changed = true;
            delete french[key];
        }
    }
    try {
        keepRow(PHONE_LISTENED_PREFIX, playlistId, own);
        keepRow(HEARD_FRENCH_PREFIX, playlistId, french);
        return changed;
    } catch {
        // No room left: listened to again another day.
        return false;
    }
}

const readRow = (prefix: string, playlistId: string): Heard =>
    parseHeardFrench(localStorage.getItem(prefix + playlistId));

/** Whether it is another than before; empty, none is kept. */
function keepRow(prefix: string, playlistId: string, titles: Heard): boolean {
    const name = prefix + playlistId;
    const row = Object.keys(titles).length > 0 ? JSON.stringify(titles) : null;
    if (localStorage.getItem(name) === row) return false;
    if (row === null) localStorage.removeItem(name);
    else localStorage.setItem(name, row);
    return true;
}
