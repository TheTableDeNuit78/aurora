import type BetterSqlite3 from 'better-sqlite3';
import {
    HEARD_FRENCH_COPIES_PREFIX,
    parseHeardFrenchCopies,
    type HeardFrenchCopies,
} from '@iptvnator/shared/interfaces';

/**
 * The titles heard in French the catalog leaves out: their French copy is
 * listed (`heard-french-copies.util`, Hugo, 20 Dec 2026 at 01:25). Which
 * copies a title has is written by the listening's passes; whether one is
 * there and shown is asked of the base again at the first filtered read after
 * any write to it, so a copy the provider takes away, or whose category Hugo
 * hides, gives the heard title back at once, not at the next pass. While
 * nothing is written, the last answer stands: asked at every read, it took a
 * millisecond of each (5-FILTRE-FRANCAIS-REDEMANDE-A-CHAQUE-LECTURE-F1).
 * Two titles heard that are one film,
 * without a French copy, are listed once too: the first of them
 * (3R-DEUX-COPIES-ETRANGERES-EN-FRANCAIS-F4), for as long as it is listed and
 * heard in French itself.
 */
type HeardType = 'movie' | 'series';
type Source = Pick<BetterSqlite3.Database, 'prepare'> &
    Partial<Pick<BetterSqlite3.Database, 'inTransaction'>>;

/** A title of an account, as `content-language-filter.ts` keys them. */
export const heardTitleId = (
    playlistId: unknown,
    type: unknown,
    xtreamId: unknown
): string =>
    `${String(playlistId)}\u0000${String(type)}\u0000${Number(xtreamId)}`;

interface AccountCopies {
    readonly playlistId: string;
    readonly type: HeardType;
    /** `heardTitleId` → the title as it was named, and its copies. */
    readonly titles: ReadonlyMap<string, HeardFrenchCopies>;
    /** Every copy's xtream id, as JSON for the query. */
    readonly ids: string;
}

const NONE: ReadonlySet<string> = new Set();
const copyKey = (xtreamId: number, title: string) =>
    `${xtreamId}\u0000${title}`;

/**
 * The copies' own rows, from their ids (`idx_content_xtream`). `+c.type`: with
 * the bare column SQLite took `idx_content_type` and walked every film of the
 * base, 20 ms a read on 107,000 films instead of 0.07 (20 Dec 2026).
 */
const SHOWN_COPIES_SQL = `SELECT c.xtream_id AS id, c.title AS title
    FROM content c CROSS JOIN categories k ON k.id = c.category_id
    WHERE c.xtream_id IN (SELECT value FROM json_each(?))
    AND +c.type = ? AND k.playlist_id = ? AND k.hidden = 0`;

/**
 * The same two numbers as before: nobody wrote to the base since. The rows
 * this connection wrote, then the commits of the others (the refresh's
 * process, the main one): SQLite counts both, a few microseconds a time.
 */
const BASE_STAMP_SQL = `SELECT total_changes() AS own,
    data_version AS others FROM pragma_data_version`;

export class HeardFrenchLeftOut {
    private readonly accounts = new Map<string, AccountCopies[]>();
    private statement: BetterSqlite3.Statement | null = null;
    private stampStatement: BetterSqlite3.Statement | null = null;
    /** The last answer of `now`, and the base it was read from. */
    private weighed: { stamp: string; left: ReadonlySet<string> } | null = null;

    constructor(private readonly source: Source | null) {}

    clear(): void {
        this.accounts.clear();
        this.forget();
    }

    /** The titles heard changed: their copies are weighed again. */
    forget(): void {
        this.weighed = null;
    }

    /** One account's row, at the start and after each pass that changed it. */
    replace(playlistId: string, raw: string | null): void {
        this.forget();
        const types = new Map<HeardType, Map<string, HeardFrenchCopies>>();
        for (const [key, copies] of Object.entries(
            parseHeardFrenchCopies(raw)
        )) {
            const [type, xtreamId] = key.split(':') as [HeardType, string];
            const titles = types.get(type) ?? new Map();
            titles.set(heardTitleId(playlistId, type, xtreamId), copies);
            types.set(type, titles);
        }
        this.accounts.set(
            playlistId,
            [...types].map(([type, titles]) => ({
                playlistId,
                type,
                titles,
                ids: JSON.stringify([
                    ...new Set(
                        [...titles.values()].flatMap(({ c, h = [] }) =>
                            [...c, ...h].map(([id]) => id)
                        )
                    ),
                ]),
            }))
        );
    }

    /**
     * The titles of `heard` (`heardTitleId` → its title) to leave out now:
     * one of their copies is there, under the same name, in a category shown;
     * or a title heard that goes before them is. That one left out too, what
     * replaces it is listed: one of them always stays.
     */
    now(heard: ReadonlyMap<string, string>): ReadonlySet<string> {
        if (heard.size === 0) return NONE;
        // Before the read: a write in between is seen by the next one.
        const stamp = this.baseStamp();
        if (stamp !== null && this.weighed?.stamp === stamp)
            return this.weighed.left;
        const left = this.weigh(heard);
        this.weighed = stamp !== null && left ? { stamp, left } : null;
        return left ?? NONE;
    }

    /** What `now` answers, asked of the base; null when it cannot be read. */
    private weigh(
        heard: ReadonlyMap<string, string>
    ): ReadonlySet<string> | null {
        let left: Set<string> | null = null;
        for (const account of [...this.accounts.values()].flat()) {
            let shown: ReadonlySet<string>;
            try {
                shown = this.shownCopies(account);
            } catch {
                // Not readable now: nothing is left out, a title twice at worst.
                return null;
            }
            const { playlistId, type } = account;
            for (const [id, { n, c, h = [] }] of account.titles) {
                if (heard.get(id) !== n) continue;
                if (
                    c.some(([copy, title]) =>
                        shown.has(copyKey(copy, title))
                    ) ||
                    h.some(
                        ([twin, title]) =>
                            shown.has(copyKey(twin, title)) &&
                            heard.get(heardTitleId(playlistId, type, twin)) ===
                                title
                    )
                )
                    (left ??= new Set()).add(id);
            }
        }
        return left ?? NONE;
    }

    /**
     * The titles of `left` (what `now` gave) that one film of an account
     * hides — the film named `names` there is one of their copies, or the
     * heard title that goes before them —, then the ones those hide in turn;
     * each with the name it was heard under. The film's « Sources » offer
     * them (C614 A, Hugo, 21 Dec 2026 at 22:11: « vous prenez le meilleurs »).
     * A copy is known by its id AND its name: a number the provider gave to
     * another film since hides nothing.
     */
    beside(
        left: ReadonlySet<string>,
        playlistId: string,
        type: HeardType,
        film: { readonly xtreamId: number; readonly names: readonly string[] }
    ): { xtreamId: number; title: string }[] {
        const titles = this.accounts
            .get(playlistId)
            ?.find((account) => account.type === type)?.titles;
        if (!titles || left.size === 0) return [];
        const prefix = `${playlistId}\u0000${type}\u0000`;
        const hidden = new Map<number, string>();
        const hiders = film.names.map((name) => copyKey(film.xtreamId, name));
        for (let at = 0; at < hiders.length; at++) {
            const hider = hiders[at];
            for (const [id, { n, c, h = [] }] of titles) {
                const own = Number(id.slice(prefix.length));
                if (!left.has(id) || own === film.xtreamId || hidden.has(own))
                    continue;
                if (
                    ![...c, ...h].some(
                        ([copy, title]) => copyKey(copy, title) === hider
                    )
                )
                    continue;
                hidden.set(own, n);
                hiders.push(copyKey(own, n));
            }
        }
        return [...hidden].map(([xtreamId, title]) => ({ xtreamId, title }));
    }

    /**
     * Null inside a transaction, whose rows a rollback takes back without
     * telling anyone, and on a base that cannot say: weighed at each read.
     */
    private baseStamp(): string | null {
        if (!this.source || this.source.inTransaction) return null;
        try {
            this.stampStatement ??= this.source.prepare(BASE_STAMP_SQL);
            const { own, others } = this.stampStatement.get() as {
                own: number;
                others: number;
            };
            return `${own}/${others}`;
        } catch {
            return null;
        }
    }

    private shownCopies({
        playlistId,
        type,
        ids,
    }: AccountCopies): ReadonlySet<string> {
        if (!this.source) return NONE;
        this.statement ??= this.source.prepare(SHOWN_COPIES_SQL);
        const rows = this.statement.all(ids, type, playlistId) as {
            id: number;
            title: string;
        }[];
        return new Set(rows.map(({ id, title }) => copyKey(id, title)));
    }
}

/** The account of a `HEARD_FRENCH_COPIES_PREFIX` row, or null. */
export const copiesRowAccount = (key: string): string | null =>
    key.startsWith(HEARD_FRENCH_COPIES_PREFIX)
        ? key.slice(HEARD_FRENCH_COPIES_PREFIX.length)
        : null;

export function sameIds(
    a: ReadonlySet<string>,
    b: ReadonlySet<string>
): boolean {
    if (a.size !== b.size) return false;
    for (const id of a) if (!b.has(id)) return false;
    return true;
}
