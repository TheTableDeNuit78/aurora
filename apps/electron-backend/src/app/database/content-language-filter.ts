import type BetterSqlite3 from 'better-sqlite3';
import { sql, type AnyColumn, type SQL } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import {
    HEARD_FRENCH_COPIES_PREFIX,
    HEARD_FRENCH_PREFIX,
    heardAsFrench,
    isForeignLanguageCategory,
    isForeignLanguageTitle,
    parseHeardFrench,
} from '@iptvnator/shared/interfaces';
import {
    parseXtreamCategoryLanguageExceptions,
    XTREAM_CATEGORY_LANGUAGE_EXCEPTIONS_PREFIX,
} from '@iptvnator/shared/interfaces/xtream-category-language-exceptions';
import {
    copiesRowAccount,
    HeardFrenchLeftOut,
    heardTitleId,
    sameIds,
} from './heard-french-left-out';

/**
 * "Show French content only" in the SQLite worker (Hugo, 17 Nov 2026 at
 * 03:51: « Français seul, coché d'office »).
 *
 * The rule (`content-language.util` of the shared interfaces) runs inside
 * SQLite, as two deterministic functions registered on the worker
 * connection, so every limit stays right: the 200 recently added titles and
 * the search candidates are counted AFTER the filter (filtering the rows in
 * JavaScript afterwards returned 20 recently added titles instead of 200 —
 * measured on 17 Nov 2026, with +3 ms on 100,000 films for this way).
 *
 * The value arrives from the main process: seeded through `workerData` when
 * the worker is (re)started and updated by the `french-content-only` control
 * message. Until then it is off, so a connection without the functions (the
 * in-memory databases of the operation specs) never meets them. It never
 * writes `categories.hidden`: those are Hugo's own choices, saved and synced.
 */
let frenchContentOnly = false;

/**
 * The other-language categories shown by hand (choice C40 B, Hugo, 17 Nov
 * 2026 at 11:12): `playlistId\u0000type\u0000xtreamId`. Read from their
 * app-state rows on the first filtered read (the connection registers its
 * functions before its migrations run), then kept up to date by
 * `noteLanguageExceptionsWrite`, which `setAppState` calls in this worker.
 */
const languageExceptions = new Set<string>();
let languageExceptionSource: Pick<BetterSqlite3.Database, 'prepare'> | null =
    null;
let languageExceptionsLoaded = false;

/**
 * The titles heard in French despite their tag or their category (C142 a,
 * Hugo, 25 Nov 2026 at 16:22): `playlistId\u0000type\u0000xtreamId` → the
 * title their sheet was read under. Kept like the exceptions, from the
 * `HEARD_FRENCH_PREFIX` rows the main process's listening writes.
 */
const heardFrench = new Map<string, string>();

type HeardType = 'movie' | 'series';
const HEARD_TYPES: readonly HeardType[] = ['movie', 'series'];

/**
 * The xtream ids of `heardFrench`, all accounts, as one SQL list per type:
 * the reads test it natively before calling `aurora_heard_french`, so the
 * JavaScript call runs for those rows only, not for each hidden one (with
 * 2,000 titles heard, Films took 208 ms instead of 130 on Hugo's 11,923;
 * measured 25 Nov 2026, `s1-6-mesure-getcontent-1.txt`). One list per type:
 * 2,000 films heard cost a Séries read 4.5 ms with a single list
 * (`s1-6-diag-series.txt`). Built again on the first read after a change.
 */
let heardIdLists: Map<HeardType, string> | null = null;

/**
 * The titles of `heardFrench` left out of the catalog, their French copy
 * being listed (`heard-french-left-out.ts`): weighed again at the first read
 * that lists them after a write to the base.
 */
let copies = new HeardFrenchLeftOut(null);
let leftOut: ReadonlySet<string> = new Set();

const exceptionId = heardTitleId;

function weighLeftOut(): void {
    const now = copies.now(heardFrench);
    if (now === leftOut) return;
    if (!sameIds(now, leftOut)) heardIdLists = null;
    leftOut = now;
}

function replaceHeardFrench(playlistId: string, raw: string | null) {
    heardIdLists = null;
    copies.forget();
    const prefix = `${playlistId}\u0000`;
    for (const id of [...heardFrench.keys()]) {
        if (id.startsWith(prefix)) heardFrench.delete(id);
    }
    for (const [key, entry] of Object.entries(parseHeardFrench(raw))) {
        // S1-13: by today's rule, not the `f` written under the rule of its day.
        if (!heardAsFrench(entry)) continue;
        const [type, xtreamId] = key.split(':');
        heardFrench.set(exceptionId(playlistId, type, xtreamId), entry.n);
    }
}

/** Safe integers only: the list goes into the SQL text. */
export function sqlIdList(ids: Iterable<number>): string {
    const kept = new Set<number>();
    for (const id of ids) if (Number.isSafeInteger(id)) kept.add(id);
    return [...kept].join(',');
}

function heardIdSqlList(type: HeardType): string {
    if (heardIdLists === null) {
        const byType = new Map<HeardType, number[]>(
            HEARD_TYPES.map((heardType) => [heardType, []])
        );
        for (const id of heardFrench.keys()) {
            if (leftOut.has(id)) continue;
            const [, heardType, xtreamId] = id.split('\u0000');
            byType.get(heardType as HeardType)?.push(Number(xtreamId));
        }
        heardIdLists = new Map(
            [...byType].map(([heardType, ids]) => [heardType, sqlIdList(ids)])
        );
    }
    return heardIdLists.get(type) ?? '';
}

function replaceLanguageExceptions(playlistId: string, raw: string | null) {
    const prefix = `${playlistId}\u0000`;
    for (const id of [...languageExceptions]) {
        if (id.startsWith(prefix)) languageExceptions.delete(id);
    }
    for (const row of parseXtreamCategoryLanguageExceptions(raw)) {
        languageExceptions.add(
            exceptionId(playlistId, row.categoryType, row.xtreamId)
        );
    }
}

function ensureLanguageExceptionsLoaded(): void {
    if (languageExceptionsLoaded || !languageExceptionSource) return;
    try {
        const select = languageExceptionSource.prepare(
            'SELECT key, value FROM app_state WHERE key LIKE ?'
        );
        const rows = select.all(
            `${XTREAM_CATEGORY_LANGUAGE_EXCEPTIONS_PREFIX}%`
        ) as { key: string; value: string | null }[];
        const heardRows = select.all(`${HEARD_FRENCH_PREFIX}%`) as {
            key: string;
            value: string | null;
        }[];
        const copiesRows = select.all(`${HEARD_FRENCH_COPIES_PREFIX}%`) as {
            key: string;
            value: string | null;
        }[];
        languageExceptions.clear();
        heardFrench.clear();
        copies.clear();
        heardIdLists = null;
        for (const row of rows) {
            try {
                replaceLanguageExceptions(
                    row.key.slice(
                        XTREAM_CATEGORY_LANGUAGE_EXCEPTIONS_PREFIX.length
                    ),
                    row.value
                );
            } catch {
                // An unreadable row shows nothing more: the filter stays.
            }
        }
        for (const row of heardRows) {
            replaceHeardFrench(
                row.key.slice(HEARD_FRENCH_PREFIX.length),
                row.value
            );
        }
        for (const row of copiesRows) {
            const playlistId = copiesRowAccount(row.key);
            if (playlistId) copies.replace(playlistId, row.value);
        }
        languageExceptionsLoaded = true;
    } catch {
        // No app_state table yet (first open): tried again on the next read.
    }
}

/** `setAppState` wrote `key`: an exceptions row takes effect at once. */
export function noteLanguageExceptionsWrite(key: string, value: string): void {
    if (!key.startsWith(XTREAM_CATEGORY_LANGUAGE_EXCEPTIONS_PREFIX)) return;
    ensureLanguageExceptionsLoaded();
    try {
        replaceLanguageExceptions(
            key.slice(XTREAM_CATEGORY_LANGUAGE_EXCEPTIONS_PREFIX.length),
            value
        );
    } catch {
        // Unreadable: nothing shown by hand for this source.
        replaceLanguageExceptions(
            key.slice(XTREAM_CATEGORY_LANGUAGE_EXCEPTIONS_PREFIX.length),
            null
        );
    }
}

/** An other-language category Hugo showed by hand (C40 B). */
export function isLanguageException(
    playlistId: string,
    categoryType: string,
    categoryXtreamId: number
): boolean {
    ensureLanguageExceptionsLoaded();
    return languageExceptions.has(
        exceptionId(playlistId, categoryType, categoryXtreamId)
    );
}

/** `setAppState` wrote `key`: a row of titles heard in French takes effect at once. */
export function noteHeardFrenchWrite(key: string, value: string): void {
    if (!key.startsWith(HEARD_FRENCH_PREFIX)) return;
    ensureLanguageExceptionsLoaded();
    replaceHeardFrench(key.slice(HEARD_FRENCH_PREFIX.length), value);
}

/** A pass found other French copies of the titles heard: told at once too. */
export function noteHeardFrenchCopies(playlistId: string, value: string): void {
    ensureLanguageExceptionsLoaded();
    copies.replace(playlistId, value);
}

/**
 * 3R-ECOUTE-TOUT: another connection wrote rows of titles heard (the main
 * process's Firebase read-back, on a new PC): every row is read again on the
 * next filtered read, as at the worker's start.
 */
export function reloadHeardFrenchOnNextRead(): void {
    languageExceptionsLoaded = false;
}

/**
 * The xtream ids of one account's titles heard in French, of one type (the
 * « Aussi en français » category is there only when one of them is).
 */
export function heardFrenchXtreamIds(
    playlistId: string,
    type: 'movie' | 'series'
): number[] {
    if (!frenchContentOnly) return [];
    ensureLanguageExceptionsLoaded();
    weighLeftOut();
    const prefix = `${playlistId}\u0000${type}\u0000`;
    const ids: number[] = [];
    for (const id of heardFrench.keys()) {
        if (id.startsWith(prefix) && !leftOut.has(id))
            ids.push(Number(id.slice(prefix.length)));
    }
    return ids;
}

/**
 * Every title heard in French, all accounts, as the provider names it: the
 * ones whose label says « FR » (`provideHeardFrenchLabels`). None while the
 * option is off: each label is the provider's own again.
 */
export function heardFrenchTitles(): string[] {
    if (!frenchContentOnly) return [];
    ensureLanguageExceptionsLoaded();
    return [...new Set(heardFrench.values())];
}

/**
 * The xtream ids of one account's titles heard in French that its lists leave
 * out, their French copy being there: the phone's catalog marks them
 * (`PC_CATALOG_FRENCH.leftOut`).
 */
export function leftOutXtreamIds(
    playlistId: string,
    type: 'movie' | 'series'
): number[] {
    if (!frenchContentOnly) return [];
    ensureLanguageExceptionsLoaded();
    weighLeftOut();
    const prefix = `${playlistId}\u0000${type}\u0000`;
    return [...leftOut]
        .filter((id) => id.startsWith(prefix))
        .map((id) => Number(id.slice(prefix.length)));
}

/**
 * The titles heard in French that one film of an account hides from its lists
 * (`HeardFrenchLeftOut.beside`), with the name they were heard under — none
 * while the option is off: every title is listed then.
 */
export function leftOutBeside(
    playlistId: string,
    type: 'movie' | 'series',
    film: { readonly xtreamId: number; readonly names: readonly string[] }
): { xtreamId: number; title: string }[] {
    if (!frenchContentOnly) return [];
    ensureLanguageExceptionsLoaded();
    weighLeftOut();
    return copies.beside(leftOut, playlistId, type, film);
}

export function setFrenchContentOnlyFilter(active: boolean): void {
    frenchContentOnly = active === true;
}

export function isFrenchContentOnlyFilterActive(): boolean {
    return frenchContentOnly;
}

/** Registers the rule on a connection; the worker does it once, at open. */
export function registerContentLanguageFunctions(
    sqlite: Pick<BetterSqlite3.Database, 'function'> &
        Partial<Pick<BetterSqlite3.Database, 'prepare'>>
): void {
    languageExceptionSource = sqlite.prepare
        ? (sqlite as Pick<BetterSqlite3.Database, 'prepare'>)
        : null;
    languageExceptionsLoaded = false;
    languageExceptions.clear();
    heardFrench.clear();
    heardIdLists = null;
    copies = new HeardFrenchLeftOut(languageExceptionSource);
    leftOut = new Set();
    // Not deterministic: the categories shown by hand change at run time.
    sqlite.function(
        'aurora_language_exception',
        { deterministic: false },
        (playlistId: unknown, type: unknown, xtreamId: unknown) =>
            languageExceptions.has(exceptionId(playlistId, type, xtreamId))
                ? 1
                : 0
    );
    // Neither: the listening hears more titles while the app runs.
    sqlite.function(
        'aurora_heard_french',
        { deterministic: false },
        (
            playlistId: unknown,
            type: unknown,
            xtreamId: unknown,
            title: unknown
        ) =>
            typeof title === 'string' &&
            heardFrench.get(exceptionId(playlistId, type, xtreamId)) === title
                ? 1
                : 0
    );
    sqlite.function(
        'aurora_foreign_title',
        { deterministic: true },
        (title: unknown) =>
            isForeignLanguageTitle(typeof title === 'string' ? title : null)
                ? 1
                : 0
    );
    sqlite.function(
        'aurora_foreign_category',
        { deterministic: true },
        (name: unknown) =>
            isForeignLanguageCategory(typeof name === 'string' ? name : null)
                ? 1
                : 0
    );
}

/**
 * Catalog rows joined on their category: kept unless the category or the
 * title is of another language. `undefined` while off, so `and(...)` ignores
 * it. Catalog reads only — never Favorites, history or identity lookups:
 * those rows stay whole in the database. Since choice C56 B (Hugo, 18 Nov
 * 2026 at 01:07: « Tu peux me cacher les favoris, les reprises, etc. ») the
 * pages hide a favorite or a history row of another language themselves
 * (`withoutForeignLanguageTitles`: the Home page's DashboardDataService, the
 * Favorites and History pages), so unticking shows it again at once, with
 * its progress and its place.
 */
export function frenchContentCondition(
    title: SQL | AnyColumn = schema.content.title,
    categoryName: SQL | AnyColumn = schema.categories.name,
    categoryKey: SQL = defaultCategoryKey(),
    contentKey: SQL = defaultContentKey(),
    contentXtreamId: SQL | AnyColumn = schema.content.xtreamId,
    contentType: SQL | AnyColumn = schema.content.type
): SQL | undefined {
    if (!frenchContentOnly) return undefined;
    ensureLanguageExceptionsLoaded();
    weighLeftOut();
    const rule = sql`(aurora_foreign_category(${categoryName}) = 0 AND aurora_foreign_title(${title}) = 0)`;
    const lists: SQL[] = [];
    for (const type of HEARD_TYPES) {
        const ids = heardIdSqlList(type);
        // The row's type first: a row of the other type skips the list.
        if (ids) {
            lists.push(
                sql`(${contentType} = ${type} AND ${contentXtreamId} IN (${sql.raw(ids)}))`
            );
        }
    }
    return withLanguageException(
        withHeardFrench(rule, contentKey, title, lists),
        categoryKey
    );
}

/**
 * `frenchContentCondition` for a read of one account and one type
 * (`getContent`): only its own titles heard go into the query.
 */
export function frenchContentConditionOf(
    playlistId: string,
    type: 'live' | 'movie' | 'series'
): SQL | undefined {
    if (!frenchContentOnly) return undefined;
    const rule = sql`(aurora_foreign_category(${schema.categories.name}) = 0 AND aurora_foreign_title(${schema.content.title}) = 0)`;
    const ids =
        type === 'live'
            ? ''
            : sqlIdList(heardFrenchXtreamIds(playlistId, type));
    return withLanguageException(
        withHeardFrench(
            rule,
            defaultContentKey(),
            schema.content.title,
            ids ? [sql`${schema.content.xtreamId} IN (${sql.raw(ids)})`] : []
        ),
        defaultCategoryKey()
    );
}

/**
 * The same condition for raw `sql` reads; empty while off. `categoryAlias`
 * names the joined categories table (`cat` in the search reads),
 * `contentAlias` the content table (`c`).
 */
export function frenchContentSql(
    title: SQL | AnyColumn,
    categoryName: SQL | AnyColumn,
    categoryAlias = 'cat',
    contentAlias = 'c'
): SQL {
    const condition = frenchContentCondition(
        title,
        categoryName,
        sql.raw(
            `${categoryAlias}.playlist_id, ${categoryAlias}.type, ${categoryAlias}.xtream_id`
        ),
        sql.raw(
            `${categoryAlias}.playlist_id, ${contentAlias}.type, ${contentAlias}.xtream_id`
        ),
        sql.raw(`${contentAlias}.xtream_id`),
        sql.raw(`${contentAlias}.type`)
    );
    return condition ? sql`AND ${condition}` : sql``;
}

/**
 * A row « Aussi en français » takes: its category is hidden for its language,
 * not shown by hand — so only a title heard in French gets this far.
 */
export function movedToAlsoInFrenchCondition(
    categoryName: SQL | AnyColumn = schema.categories.name,
    categoryKey: SQL = defaultCategoryKey()
): SQL {
    ensureLanguageExceptionsLoaded();
    const foreign = sql`aurora_foreign_category(${categoryName}) = 1`;
    return languageExceptions.size === 0
        ? foreign
        : sql`(${foreign} AND aurora_language_exception(${categoryKey}) = 0)`;
}

/**
 * A title heard in French under the name it had then (renamed, it is heard
 * again before it shows) — what `frenchContentCondition` comes down to for a
 * row of a category `movedToAlsoInFrenchCondition` keeps.
 */
export function heardFrenchCondition(
    title: SQL | AnyColumn = schema.content.title,
    contentKey: SQL = defaultContentKey()
): SQL {
    return sql`aurora_heard_french(${contentKey}, ${title}) = 1`;
}

/** A category list: kept unless the category is of another language. */
export function frenchCategoryCondition(
    name: SQL | AnyColumn = schema.categories.name,
    categoryKey: SQL = defaultCategoryKey()
): SQL | undefined {
    if (!frenchContentOnly) return undefined;
    return withLanguageException(
        sql`aurora_foreign_category(${name}) = 0`,
        categoryKey
    );
}

function defaultCategoryKey(): SQL {
    return sql`${schema.categories.playlistId}, ${schema.categories.type}, ${schema.categories.xtreamId}`;
}

function defaultContentKey(): SQL {
    return sql`${schema.categories.playlistId}, ${schema.content.type}, ${schema.content.xtreamId}`;
}

/**
 * A title heard in French passes whatever its tag or its category; with none
 * heard yet, the query is exactly the rule, at no extra cost. Its id is tested
 * first, natively: the JavaScript call checks only the rows that may be heard.
 */
function withHeardFrench(
    rule: SQL,
    contentKey: SQL,
    title: SQL | AnyColumn,
    idLists: SQL[]
): SQL {
    if (idLists.length === 0) return rule;
    return sql`(${rule} OR ((${sql.join(idLists, sql` OR `)}) AND aurora_heard_french(${contentKey}, ${title}) = 1))`;
}

/**
 * A category shown by hand passes whatever its language or its titles; with
 * none (the usual case), the query is exactly the rule, at no extra cost.
 */
function withLanguageException(rule: SQL, categoryKey: SQL): SQL {
    ensureLanguageExceptionsLoaded();
    if (languageExceptions.size === 0) return rule;
    return sql`(aurora_language_exception(${categoryKey}) = 1 OR ${rule})`;
}
