import { SettingsStore } from '@iptvnator/services';
import type { AuroraCatalogType } from '@iptvnator/shared/interfaces';
import { lookForArrivalsByNight } from './provider-arrivals';
import { isAgedByNight } from './provider-catalog-due';
import { readProviderHead } from './provider-catalog-head';
import {
    askProviderLists,
    showNewLists,
    type ProviderListsOwner,
} from './provider-catalog-kept';
import {
    PWA_CATALOG_OBJECT_STORE,
    type PwaCatalogStore,
} from './pwa-catalog-cache';
import type { PwaXtreamDataSource } from './pwa-xtream-data-source';

/** What a night did, for « L'app » in Settings (`NightUpdate.java`). */
export interface NightUpdate {
    /** Lists old enough to be asked again. */
    readonly due: number;
    /** Those the provider gave, the very same ones included. */
    readonly came: number;
    /** Accounts whose provider gave nothing: left until the next night. */
    readonly silent: number;
}

interface AgedLists {
    readonly playlistId: string;
    readonly type: AuroraCatalogType;
    readonly savedAt: number;
}

/** The gate opens at once when nothing plays: shut this long, a film is open. */
const GATE_SHUT_MS = 5_000;

/** `keptListsKey`; the rows, one part after the other, end with a number. */
const LISTS_KEY = /^provider:(.+):(live|movie|series)$/;

/**
 * The mobile app, 6.4 (C633): the lists kept on this phone, asked again while
 * it charges at night on Wi-Fi, the app closed or asleep; in the morning they
 * are of the day, and nothing heavy is downloaded in front of him.
 *
 * One list after the other, each written whole or not at all: whatever stops
 * the night, what came stays, and the next one begins with what is oldest. A
 * provider that gives nothing is not asked for its other lists. Neither his
 * finger, his network nor the phone's heat is looked at here: what the page
 * knows of them dates from the last time he saw it, and Android only starts
 * this on a phone that charges, on Wi-Fi, out of his hands.
 *
 * Then what he waits for (4.47) is looked for in them, and told to Android
 * (6.2); stopped before, the marks stay, and the morning's opening does it.
 *
 * Read by `phone-night.ts` alone, at `@iptvnator/portal/xtream/provider-night`:
 * a method of the data source, even one line of it, weighs on every startup.
 */
export async function updateListsByNight(
    owner: ProviderListsOwner & Pick<PwaXtreamDataSource, 'auroraCatalogKit'>,
    stopped: () => boolean
): Promise<NightUpdate> {
    const { store } = await owner.auroraCatalogKit();
    const aged = await agedLists(owner, store);
    const silent = new Set<string>();
    const changed = new Set<string>();
    let came = 0;
    for (const { playlistId, type } of aged) {
        if (stopped()) break;
        if (silent.has(playlistId)) continue;
        let filmOpen = false;
        const filmOver = async () => {
            filmOpen = await isFilmOpen(owner);
            return !filmOpen;
        };
        const lists = await askProviderLists(
            owner,
            store,
            playlistId,
            type,
            undefined,
            filmOver
        ).catch(() => null);
        if (!lists) {
            // Held back by his film, not refused: the day takes that one.
            if (!filmOpen) silent.add(playlistId);
            continue;
        }
        came++;
        if (typeof lists !== 'string') changed.add(playlistId);
    }
    if (!stopped()) await lookForArrivalsByNight(owner, store);
    // Behind: a film left open would hold the night until the morning.
    for (const playlistId of changed) void showNewLists(owner, playlistId);
    return { due: aged.length, came, silent: silent.size };
}

/**
 * A film he fell asleep on, paused or not, is open until the morning. New
 * lists that number one of his titles again wait for its end (`keep`): at
 * night they would hold all the others.
 */
function isFilmOpen(owner: ProviderListsOwner): Promise<boolean> {
    return Promise.race([
        owner.catalogReloadGate().then(() => false),
        new Promise<true>((resolve) =>
            setTimeout(() => resolve(true), GATE_SHUT_MS)
        ),
    ]);
}

/** Of every account, the oldest first: where the last night stopped. */
async function agedLists(
    owner: ProviderListsOwner,
    store: PwaCatalogStore
): Promise<AgedLists[]> {
    const database = await store.open?.();
    if (!database) return [];
    const settings = owner.injector.get(SettingsStore);
    const aged: AgedLists[] = [];
    for (const key of await keptKeys(database)) {
        const [, playlistId, kind] = LISTS_KEY.exec(key) ?? [];
        if (!playlistId) continue;
        const type = kind as AuroraCatalogType;
        // None: the account left, or is another provider's now.
        const head = await readProviderHead(owner, store, playlistId, type);
        if (head && isAgedByNight(settings, head.savedAt))
            aged.push({ playlistId, type, savedAt: head.savedAt });
    }
    return aged.sort((one, other) => one.savedAt - other.savedAt);
}

function keptKeys(database: IDBDatabase): Promise<string[]> {
    return new Promise((resolve) => {
        const request = database
            .transaction(PWA_CATALOG_OBJECT_STORE, 'readonly')
            .objectStore(PWA_CATALOG_OBJECT_STORE)
            .getAllKeys();
        request.onerror = () => resolve([]);
        request.onsuccess = () => resolve(request.result.map(String));
    });
}
