import type { PhonePageDatabase } from '@iptvnator/services/phone-database';
import {
    AURORA_CATALOG_TYPES,
    phoneApp,
    phoneListsHeldKey,
    type AuroraCatalogType,
    type PhoneListsKept,
} from '@iptvnator/shared/interfaces';
import { keyOf, sourceOf } from './provider-catalog-head';
import { untouched } from './provider-catalog-quiet';
import type { PwaXtreamDataSource } from './pwa-xtream-data-source';

/** How often a film is looked for while the lists are written. */
const LOOK_FOR_A_FILM_MS = 2_000;
/** The gate opens at once when nothing plays: shut this long, a film does. */
const GATE_SHUT_MS = 500;

type BaseOwner = Pick<PwaXtreamDataSource, 'catalogReloadGate' | 'getPlaylist'>;

/** By account and type, those on their way; `again`: they changed meanwhile. */
const keeping = new WeakMap<BaseOwner, Map<string, { again: boolean }>>();

/** Loaded with the first lists, only in an app that has a database. */
const openBase = async (): Promise<PhonePageDatabase> =>
    (await import('@iptvnator/services/phone-database')).phoneDatabase();

const wait = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * The lists just kept on this phone (`provider-catalog-kept`), taken behind
 * into the app's database (4.12), once neither a film nor his finger is there;
 * a film that starts stops them, its end takes them up again. The page still
 * reads its own: whatever fails here changes nothing for it.
 */
export async function keepInTheBase(
    owner: BaseOwner,
    playlistId: string,
    type: AuroraCatalogType
): Promise<void> {
    if (!phoneApp()?.base) return;
    const key = keyOf(playlistId, type);
    const all = keeping.get(owner) ?? new Map<string, { again: boolean }>();
    keeping.set(owner, all);
    const already = all.get(key);
    if (already) {
        already.again = true;
        return;
    }
    const mine = { again: true };
    all.set(key, mine);
    try {
        const base = await openBase();
        while (mine.again) {
            await untouched(owner.catalogReloadGate);
            mine.again = false;
            const playlist = await owner.getPlaylist(playlistId);
            // The account left during the film.
            if (!playlist) return;
            const source = sourceOf(playlist);
            const kept = await stoppedByAFilm(
                owner,
                base,
                base.keepLists({ playlistId, type, source })
            );
            if (kept === 'stopped') mine.again = true;
        }
    } catch {
        /* the next opening of these lists tries again */
    } finally {
        all.delete(key);
    }
}

/** What `writing` says, once done or stopped by a film that started. */
async function stoppedByAFilm(
    { catalogReloadGate }: BaseOwner,
    base: PhonePageDatabase,
    writing: Promise<PhoneListsKept>
): Promise<PhoneListsKept> {
    let done = false;
    const end = writing.then(
        () => (done = true),
        () => (done = true)
    );
    for (;;) {
        await Promise.race([end, wait(LOOK_FOR_A_FILM_MS)]);
        if (done) return writing;
        const plays = await Promise.race([
            catalogReloadGate().then(() => false),
            wait(GATE_SHUT_MS).then(() => true),
        ]);
        if (plays && !done) {
            await base.stopLists();
            return writing;
        }
    }
}

/**
 * An account that leaves takes its lists out of the app's database too. What
 * is being written stops first, or it would come back after it; then nothing
 * of it is believed whole any more, even in an app closed right here.
 */
export async function forgetInTheBase(playlistId: string): Promise<void> {
    if (!phoneApp()?.base) return;
    try {
        const base = await openBase();
        await base.stopLists();
        for (const type of AURORA_CATALOG_TYPES)
            await base.dbSetAppState(phoneListsHeldKey(playlistId, type), '');
        await base.dbDeletePlaylist(playlistId);
    } catch {
        /* no database: nothing of the account in it */
    }
}
