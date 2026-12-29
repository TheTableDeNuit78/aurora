interface ListAhead {
    readonly revision: Promise<number | null>;
    /** null: a change was under way, nothing was read. */
    readonly rows: Promise<unknown[] | null>;
}

/** How long what the pointer asked at a tab may answer its click. */
export const ASKED_MS = 2000;

export interface ListToRead {
    /** Its account first: `forget` lets go of an account's keys. */
    readonly key: string;
    readonly read: () => Promise<unknown[]>;
    /** Its rows are here: what their page needs can be worked out ahead. */
    readonly ready?: (rows: readonly unknown[]) => void;
}

/**
 * Saved lists read while the home rests, for the first visit of Films or
 * Séries: the click then waits for no read. Each is taken once, and shown
 * only while the database would still give the same rows — its revision, asked
 * before the read and again after it, is the same number (null: a change is
 * under way, nothing is sure). Any doubt reads the list as before.
 */
export class CatalogReadAhead {
    private readonly lists = new Map<string, ListAhead>();
    /** The store holds these until it leaves their account: no more reads. */
    private readonly taken = new Set<string>();
    /** Already handed to their `ready`: every page opened asks again. */
    private readonly handedOver = new WeakSet<readonly unknown[]>();
    /** The revision answered as the pointer reached a tab. */
    private asked: { readonly at: number; readonly revision: number } | null =
        null;
    /** The one a list was given on, not asked again since. */
    private trusted: number | null = null;

    constructor(private readonly revision: () => Promise<number | null>) {}

    /**
     * Reads the lists, one after the other. All are known from the start: a
     * click in the middle waits for the one it needs, never reads it twice.
     */
    async start(reads: readonly ListToRead[]): Promise<void> {
        const wanted = reads.filter(({ key }) => !this.taken.has(key));
        if (wanted.length === 0) {
            return;
        }
        const revision = this.revisionOrNull();
        let before: Promise<unknown> = revision;
        for (const { key, read, ready } of wanted) {
            const held = this.lists.get(key);
            const rows = before.then(() => this.rowsOf(revision, held, read));
            this.lists.set(key, { revision, rows });
            // Its taker sees a failure; one never taken is never unhandled.
            before = rows
                .then((read) => read && this.handOver(read, ready))
                .catch(() => undefined);
        }
        await before;
    }

    /** The pointer reaches a tab: its click then waits for no answer. */
    async ask(): Promise<void> {
        if (this.lists.size === 0) return;
        const at = Date.now();
        const revision = await this.revisionOrNull();
        this.asked = revision === null ? null : { at, revision };
    }

    /** Whether the lists given on an answer asked before are true now. */
    async stillTrue(): Promise<boolean> {
        const given = this.trusted;
        if (given === null) return true;
        // One click's answer: the next list asks again.
        this.trusted = this.asked = null;
        return (await this.revisionOrNull()) === given;
    }

    /** The list read ahead, if it is still true; undefined: read it. */
    async take<T>(key: string): Promise<T[] | undefined> {
        const ahead = this.lists.get(key);
        this.taken.add(key);
        if (!ahead) {
            return undefined;
        }
        // Once: tens of thousands of rows do not stay in memory twice.
        this.lists.delete(key);
        try {
            const rows = await ahead.rows;
            if (rows === null) {
                return undefined;
            }
            // After the rows, never beside them: a change between the two
            // answers would go unseen. Asked at the tab: `stillTrue` sees it.
            const now = this.askedAtTheTab() ?? (await this.revision());
            return now === (await ahead.revision) ? (rows as T[]) : undefined;
        } catch {
            return undefined;
        }
    }

    /** The store left this account: its next visit reads again. */
    forget(playlistId: string): void {
        for (const key of [...this.taken]) {
            if (key.startsWith(`${playlistId}:`)) {
                this.taken.delete(key);
            }
        }
    }

    /** Once: the same rows, still true, have their work done. */
    private handOver(
        rows: readonly unknown[],
        ready: ListToRead['ready']
    ): void {
        if (!ready || this.handedOver.has(rows)) return;
        ready(rows);
        this.handedOver.add(rows);
    }

    private askedAtTheTab(): number | null {
        if (!this.asked || Date.now() - this.asked.at > ASKED_MS) return null;
        return (this.trusted = this.asked.revision);
    }

    /** The rows already held while they are still true, else a new read. */
    private async rowsOf(
        asked: Promise<number | null>,
        held: ListAhead | undefined,
        read: () => Promise<unknown[]>
    ): Promise<unknown[] | null> {
        const revision = await asked;
        if (revision === null) {
            return null;
        }
        if (held && (await held.revision) === revision) {
            return held.rows.catch(() => read());
        }
        return read();
    }

    private async revisionOrNull(): Promise<number | null> {
        try {
            return await this.revision();
        } catch {
            return null;
        }
    }
}
