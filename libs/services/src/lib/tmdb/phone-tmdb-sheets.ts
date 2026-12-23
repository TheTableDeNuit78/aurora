import {
    PHONE_TMDB_BASE,
    type TmdbCacheEntry,
    type TmdbCacheMediaType,
    type TmdbCacheStats,
} from '@iptvnator/shared/interfaces';

/** The PC's calls to its TMDB rows, as its bridge has them. */
export type TmdbRows = Pick<
    NonNullable<Window['electron']>,
    | 'dbGetTmdbMetadata'
    | 'dbSetTmdbMetadata'
    | 'dbGetTmdbCacheStats'
    | 'dbClearTmdbMetadata'
>;

const SHEETS = 'sheets';
/** When each sheet was kept and what it weighs, to know both without reading it. */
const WEIGHTS = 'weights';
/**
 * What the sheets may weigh together, in bytes. One is served for 30 days, and
 * the 758 a PC asked for in 30 days weigh 47 MB (measured on 23 Dec 2026). A
 * number of sheets would not do: the heaviest alone weighs 2.5 MB.
 */
export const PHONE_TMDB_ROOM = 50_000_000;
/** What a row costs beside its sheet: « no such film » has none, and counts. */
const ROW = 200;
const OPEN_LIMIT_MS = 5000;
/** The sheets of this opening read again without the database. */
const RECENT_AT_MOST = 300;
const UNREAD = 'the phone cannot reach its TMDB sheets';

interface Opened {
    readonly database: IDBDatabase;
    /** Each kept sheet and its weight, the oldest first. */
    readonly weights: Map<string, number>;
}

/**
 * The TMDB sheets the phone app keeps from one opening to the next
 * (APK-MOBILE.md, 4.9). The page is alone on its database, so the weights are
 * read once. No sheet kept, or read, is never an error: TMDB is asked again.
 *
 * It answers the PC's own calls: `TmdbCacheService` puts a write and the clear
 * after it in their order for both.
 */
export class PhoneTmdbSheets implements TmdbRows {
    private opening: Promise<Opened | null> | null = null;
    /** Those of this opening, even without room to keep them; the oldest first. */
    private readonly recent = new Map<string, TmdbCacheEntry>();

    async dbGetTmdbMetadata(
        mediaType: TmdbCacheMediaType,
        lookupKey: string,
        language: string
    ): Promise<TmdbCacheEntry | null> {
        const key = keyOf({ mediaType, lookupKey, language });
        const recent = this.recent.get(key);
        if (!recent) return this.read(key);
        this.remember(key, recent);
        return recent;
    }

    async dbSetTmdbMetadata(entry: TmdbCacheEntry): Promise<{ success: true }> {
        const key = keyOf(entry);
        this.remember(key, entry);
        await this.write(key, entry);
        return { success: true };
    }

    async dbGetTmdbCacheStats(): Promise<TmdbCacheStats> {
        const stats = await this.stats();
        if (!stats) throw new Error(UNREAD);
        return stats;
    }

    async dbClearTmdbMetadata(): Promise<{ success: true; deleted: number }> {
        this.recent.clear();
        const deleted = await this.clear();
        if (deleted === null) throw new Error(UNREAD);
        return { success: true, deleted };
    }

    private remember(key: string, entry: TmdbCacheEntry): void {
        this.recent.delete(key);
        this.recent.set(key, entry);
        if (this.recent.size <= RECENT_AT_MOST) return;
        const [oldest] = this.recent.keys();
        this.recent.delete(oldest);
    }

    private async read(key: string): Promise<TmdbCacheEntry | null> {
        const opened = await this.open();
        if (!opened?.weights.has(key)) return null;
        const read = await this.run<TmdbCacheEntry | undefined>(
            opened,
            'readonly',
            (sheets) => sheets.get(key)
        );
        return read?.answer ?? null;
    }

    private async write(key: string, entry: TmdbCacheEntry): Promise<void> {
        const opened = await this.open();
        if (!opened) return;
        const { weights } = opened;
        const bytes = new TextEncoder().encode(entry.payload ?? '').length;
        // Kept again, it is the newest again.
        weights.delete(key);
        weights.set(key, bytes);
        const gone = oldestOverRoom(weights);
        await this.run(opened, 'readwrite', (sheets, kept) => {
            for (const old of gone) {
                sheets.delete(old);
                kept.delete(old);
            }
            kept.put({ at: Date.now(), bytes }, key);
            return sheets.put(entry, key);
        });
    }

    /** `null`: they could not be read. */
    private async stats(): Promise<TmdbCacheStats | null> {
        const opened = await this.open();
        if (!opened) return null;
        const { weights } = opened;
        return { entries: weights.size, bytes: total(weights, 0) };
    }

    /** How many went; `null`: they are still there. */
    private async clear(): Promise<number | null> {
        const opened = await this.open();
        if (!opened) return null;
        const { weights } = opened;
        const entries = weights.size;
        weights.clear();
        const cleared = await this.run(opened, 'readwrite', (sheets, kept) => {
            kept.clear();
            return sheets.clear();
        });
        return cleared && entries;
    }

    /** Over once its transaction is; `null`: it failed, and all is read anew. */
    private run<T>(
        { database }: Opened,
        mode: IDBTransactionMode,
        ask: (sheets: IDBObjectStore, weights: IDBObjectStore) => IDBRequest<T>
    ): Promise<{ readonly answer: T } | null> {
        return new Promise((resolve) => {
            const fail = () => {
                this.opening = null;
                resolve(null);
            };
            try {
                const transaction = database.transaction(
                    [SHEETS, WEIGHTS],
                    mode
                );
                transaction.onabort = fail;
                const request = ask(
                    transaction.objectStore(SHEETS),
                    transaction.objectStore(WEIGHTS)
                );
                transaction.oncomplete = () =>
                    resolve({ answer: request.result });
            } catch {
                fail();
            }
        });
    }

    private open(): Promise<Opened | null> {
        if (!this.opening) {
            const opening = this.connect().then((opened) => {
                // Nothing opened: the next call tries again.
                if (!opened && this.opening === opening) this.opening = null;
                return opened;
            });
            this.opening = opening;
        }
        return this.opening;
    }

    private connect(): Promise<Opened | null> {
        return new Promise((resolve) => {
            const late = setTimeout(() => resolve(null), OPEN_LIMIT_MS);
            const end = (opened: Opened | null) => {
                clearTimeout(late);
                resolve(opened);
            };
            try {
                const open = indexedDB.open(PHONE_TMDB_BASE, 1);
                open.onupgradeneeded = () => {
                    open.result.createObjectStore(SHEETS);
                    open.result.createObjectStore(WEIGHTS);
                };
                open.onerror = () => end(null);
                open.onsuccess = () => {
                    const database = open.result;
                    // Android emptied the page.
                    database.onclose = () => (this.opening = null);
                    void readWeights(database).then((weights) =>
                        end(weights && { database, weights })
                    );
                };
            } catch {
                end(null);
            }
        });
    }
}

const keyOf = ({
    mediaType,
    lookupKey,
    language,
}: Pick<TmdbCacheEntry, 'mediaType' | 'lookupKey' | 'language'>): string =>
    `${mediaType}:${language}:${lookupKey}`;

function readWeights(database: IDBDatabase): Promise<Opened['weights'] | null> {
    return new Promise((resolve) => {
        const transaction = database.transaction(WEIGHTS);
        const store = transaction.objectStore(WEIGHTS);
        const keys = store.getAllKeys();
        const rows = store.getAll();
        transaction.onabort = () => resolve(null);
        transaction.oncomplete = () => {
            const kept = (rows.result as { at: number; bytes: number }[]).map(
                ({ at, bytes }, index) => ({
                    key: String(keys.result[index]),
                    at,
                    bytes,
                })
            );
            kept.sort((a, b) => a.at - b.at);
            resolve(new Map(kept.map(({ key, bytes }) => [key, bytes])));
        };
    });
}

/** Takes the oldest out until the rest fits, the newest always kept. */
function oldestOverRoom(weights: Map<string, number>): string[] {
    const gone: string[] = [];
    let weight = total(weights, ROW);
    for (const [key, bytes] of weights) {
        if (weight <= PHONE_TMDB_ROOM || weights.size === 1) break;
        weight -= bytes + ROW;
        weights.delete(key);
        gone.push(key);
    }
    return gone;
}

function total(weights: ReadonlyMap<string, number>, each: number): number {
    let weight = 0;
    for (const bytes of weights.values()) weight += bytes + each;
    return weight;
}
