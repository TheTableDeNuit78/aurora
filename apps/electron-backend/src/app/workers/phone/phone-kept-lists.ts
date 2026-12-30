import * as schema from '@iptvnator/shared/database/schema';
import {
    asKeptHead,
    keptListsKey,
    phoneListsHeldKey,
    PWA_CATALOG_DB,
    PWA_CATALOG_OBJECT_STORE,
    writtenAt,
    type KeptHead,
    type PhoneListsKept,
    type PhoneListsToKeep,
} from '@iptvnator/shared/interfaces';
import { ListCutError } from '@iptvnator/shared/interfaces/phone-list-reader';
import type { AppDatabase } from '../../database/database.types';
import {
    getAppState,
    setAppState,
} from '../../database/operations/playlist.operations';
import { updateFromLists } from './phone-catalog-update';

class StoppedError extends Error {
    override readonly name = 'StoppedError';
}

interface Keeping {
    stopped: boolean;
}
const onTheWay = new Set<Keeping>();

/** A film starts: whoever writes stops at its next step, and says so. */
export function stopKeepingLists(): void {
    for (const keeping of onTheWay) keeping.stopped = true;
}

/**
 * The provider's lists that the page keeps (3.39), taken into the app's
 * database (4.12). The worker reads them itself, part by part: neither
 * downloaded a second time, nor copied by the page. The page has already
 * refused a list much too short (`provider-catalog-shorter`): what it keeps is
 * taken as it is, or the two would no longer say the same thing.
 */
export async function keepListsInBase(
    db: AppDatabase,
    { playlistId, type, source }: PhoneListsToKeep
): Promise<PhoneListsKept> {
    const kept = await openKept();
    if (!kept) return 'gone';
    const mine: Keeping = { stopped: false };
    onTheWay.add(mine);
    try {
        const key = keptListsKey(playlistId, type);
        const head = asKeptHead(await read(kept, key));
        if (head?.source !== source) return 'gone';
        const held = phoneListsHeldKey(playlistId, type);
        const which = `${writtenAt(head)} ${source}`;
        if ((await getAppState(db, held)) === which) return 'held';

        // The titles hang on an account: its number alone, never its password.
        db.insert(schema.playlists)
            .values({ id: playlistId, name: playlistId, type: 'xtream' })
            .onConflictDoNothing()
            .run();
        // Until their last row is written, the base holds none of them whole.
        await setAppState(db, held, '');
        const result = await updateFromLists(
            db,
            playlistId,
            type,
            {
                categories: async () => head.categories,
                titles: () => partsOf(kept, key, head),
            },
            { checkpoint: () => goOn(mine) },
            { acceptShrunk: true }
        );
        if (!result.applied) return 'refused';
        await setAppState(db, held, which);
        return 'written';
    } catch (error) {
        if (error instanceof ListCutError) return 'gone';
        if (error instanceof StoppedError) return 'stopped';
        throw error;
    } finally {
        onTheWay.delete(mine);
        kept.close();
    }
}

/** The page's messages are heard between two steps, « stop » among them. */
async function goOn(mine: Keeping): Promise<void> {
    await new Promise<void>((next) => setImmediate(next));
    if (mine.stopped) throw new StoppedError('Stopped by the page');
}

/** Null: the page has kept nothing yet, or cannot. */
function openKept(): Promise<IDBDatabase | null> {
    return new Promise((resolve) => {
        const request = indexedDB.open(PWA_CATALOG_DB);
        // Made here, empty, it would never be given the page's own store.
        request.onupgradeneeded = () => request.transaction?.abort();
        request.onerror = () => resolve(null);
        request.onsuccess = () => {
            const kept = request.result;
            kept.onversionchange = () => kept.close();
            resolve(kept);
        };
    });
}

/** A transaction each: one held open would end while the rows are written. */
function read(kept: IDBDatabase, key: string): Promise<unknown> {
    return new Promise((resolve, reject) => {
        const request = kept
            .transaction(PWA_CATALOG_OBJECT_STORE, 'readonly')
            .objectStore(PWA_CATALOG_OBJECT_STORE)
            .get(key);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

/** Never a list with a hole, nor half of one and half of the next. */
async function* partsOf(
    kept: IDBDatabase,
    key: string,
    head: KeptHead
): AsyncGenerator<unknown[], void> {
    for (let part = 0; part < head.parts; part++) {
        const rows = await read(kept, `${key}:${part}`);
        if (!Array.isArray(rows))
            throw new ListCutError('A part of the lists is missing');
        yield rows;
    }
    const now = asKeptHead(await read(kept, key));
    if (
        !now ||
        now.source !== head.source ||
        writtenAt(now) !== writtenAt(head)
    )
        throw new ListCutError('The page changed the lists meanwhile');
}
