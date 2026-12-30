import { and, eq, inArray, type SQL } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import {
    keepNearest,
    type NearTitleRound,
    type NearTitleScore,
    withoutDirectionMarks,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import { selectContentFields } from './content-fields';
import {
    hasWordJoiner,
    normalizeGluedSearchText,
    normalizeSearchMatchText,
    scoreNormalizedSearchText,
} from './content-search.util';
import {
    searchedNameRows,
    type SearchedNameRow,
} from './tmdb-card-originals.operations';

/**
 * C144 a: the names the searches read, so « l'odyssée » finds « FR - The
 * Odyssey (2026) » — TMDB's name of each film and series, and its original
 * title (C320 b). `tmdb-card-titles.operations.ts` writes them, and hands
 * these functions on.
 */

/** The most provider names a search adds through their French one. */
export const FRENCH_NAME_SEARCH_LIMIT = 200;

/**
 * 3B-TITRES-TMDB-INVISIBLE: the names read, without their direction marks —
 * the base keeps those written before; one made only of them is no name.
 */
export function namesWithoutMarks(
    rows: readonly { title: string; name: string }[]
): Array<[string, string]> {
    const names: Array<[string, string]> = [];
    for (const row of rows) {
        const name = withoutDirectionMarks(row.name);
        if (name) names.push([row.title, name]);
    }
    return names;
}

interface FrenchName {
    /** Its row's number: the names keep the table's order. */
    readonly id: number;
    readonly title: string;
    readonly folded: string;
    /** Its glued form (`normalizeGluedSearchText`), when it differs. */
    readonly glued: string | null;
}

/**
 * The names the searches read, folded once, in the worker's memory: due from
 * its first request (`readFrenchNamesOnce`), read at rest or by the first
 * search, whichever comes first; again after « Vider le cache TMDB ». None
 * until then. A batch written reads its own names again, no other.
 */
let frenchNames: Promise<readonly FrenchName[]> = Promise.resolve([]);
let frenchNamesRead = false;
interface NamesDue {
    db: AppDatabase;
    readonly timer: NodeJS.Timeout;
}
let namesDue: NamesDue | null = null;

/**
 * 5-LANCEMENT-NOMS-RECHERCHE-TOUTE-LA-TABLE-F6: the worker answers one request
 * at a time, and the first of every start waited behind this whole read. It
 * starts once no request came for this long.
 */
export const NAMES_REST_MS = 1_000;
/** The names folded in one go: a request that comes waits behind these alone. */
const NAMES_AT_ONCE = 2_000;

/**
 * At each request: the first makes the read due, the next ones put it off —
 * of the base they ask: the phone's may be made anew meanwhile (4.17).
 */
export function readFrenchNamesOnce(db: AppDatabase): void {
    if (namesDue) {
        namesDue.db = db;
        namesDue.timer.refresh();
    } else if (!frenchNamesRead) readFrenchNamesAtRest(db);
}

function readFrenchNamesAtRest(db: AppDatabase): void {
    frenchNamesRead = true;
    const due: NamesDue = {
        db,
        timer: setTimeout(
            () => void readFrenchNamesAgain(due.db),
            NAMES_REST_MS
        ),
    };
    // A worker that closes never waits for it.
    due.timer.unref();
    namesDue = due;
}

/** All of them, now; a failed read is due again at the next request. */
export function readFrenchNamesAgain(db: AppDatabase): Promise<unknown> {
    if (namesDue) clearTimeout(namesDue.timer);
    namesDue = null;
    frenchNamesRead = true;
    return holdFrenchNames(readFrenchNames(db));
}

/**
 * A batch written: its own names, through their keys. The background pass
 * writes one every few seconds, and each read the whole table again before the
 * next click was answered.
 */
export function readFrenchNamesOf(
    db: AppDatabase,
    titles: readonly string[]
): Promise<unknown> {
    if (!frenchNamesRead) readFrenchNamesAtRest(db);
    // The read still to come finds them written.
    if (namesDue || titles.length === 0) return Promise.resolve();
    const written = new Set(titles);
    return holdFrenchNames(
        frenchNames.then(async (names) =>
            [
                ...names.filter(({ title }) => !written.has(title)),
                ...foldedNames(await searchedNameRows(db, [...written])),
            ].sort((a, b) => a.id - b.id)
        )
    );
}

function holdFrenchNames(
    read: Promise<readonly FrenchName[]>
): Promise<unknown> {
    frenchNames = read.catch((error) => {
        console.warn('[S1-7] French names unread:', error);
        frenchNamesRead = false;
        return [];
    });
    return frenchNames;
}

/** What a search reads: names still due are read at once. */
function searchedFrenchNames(): Promise<readonly FrenchName[]> {
    if (namesDue) void readFrenchNamesAgain(namesDue.db);
    return frenchNames;
}

/** « Vider le cache TMDB » begins: its names go with its rows. */
export function forgetFrenchNames(): void {
    frenchNames = Promise.resolve([]);
}

/**
 * The provider's names whose French name the search finds, with that score
 * (lower is better), at most `FRENCH_NAME_SEARCH_LIMIT`: their rows join the
 * search's own. Read in memory, never per row in SQL (the trap of S1-6), never
 * a query of the search's own. Every language's rows count: a name is a name,
 * whatever the app's language.
 */
export async function providerTitlesNamedLike(
    searchTerm: string
): Promise<Map<string, number>> {
    const searchText = normalizeSearchMatchText(searchTerm);
    const found = new Map<string, number>();
    if (!searchText) return found;
    // Every match holds each word searched (each branch of the score does):
    // a name without the longest one is passed over before being split into
    // words — the same names found, 13-24 ms down to 1-3.6 for 18 615 names
    // (the bench of 25 Nov 2026 at 19:47, both ways in turn, 3 passes).
    const longestOf = (text: string) =>
        text
            .split(' ')
            .reduce(
                (kept, word) => (word.length > kept.length ? word : kept),
                ''
            );
    const longest = longestOf(searchText);
    // 3R-RECHERCHE-SANS-ACCENTS-F5: a name missed as written is compared
    // glued too (« lhomme » → « L'Homme… »), like the provider's names.
    const gluedSearch = normalizeGluedSearchText(searchTerm);
    const gluedLongest = longestOf(gluedSearch);
    for (const name of await searchedFrenchNames()) {
        let score = name.folded.includes(longest)
            ? scoreNormalizedSearchText(name.folded, searchText)
            : null;
        if (
            score === null &&
            (name.glued !== null || gluedSearch !== searchText)
        ) {
            const glued = name.glued ?? name.folded;
            score = glued.includes(gluedLongest)
                ? scoreNormalizedSearchText(glued, gluedSearch)
                : null;
        }
        if (score === null) continue;
        const known = found.get(name.title);
        if (known === undefined || score < known) found.set(name.title, score);
    }
    if (found.size <= FRENCH_NAME_SEARCH_LIMIT) return found;
    return new Map(
        [...found]
            .sort((a, b) => a[1] - b[1])
            .slice(0, FRENCH_NAME_SEARCH_LIMIT)
    );
}

/**
 * Idea 115: the provider's names whose French name is near what was typed,
 * each with that score, the nearest of its names kept. In memory too.
 */
export async function providerTitlesNear({
    mayBe,
    scoreOf,
}: NearTitleRound): Promise<Map<string, NearTitleScore>> {
    const found = new Map<string, NearTitleScore>();
    for (const { title, folded } of await searchedFrenchNames()) {
        if (mayBe(folded)) keepNearest(found, title, scoreOf(folded));
    }
    return found;
}

/** C320 b: with the matches' original titles (`tmdb-card-originals.operations.ts`). */
async function readFrenchNames(db: AppDatabase): Promise<FrenchName[]> {
    const rows = await searchedNameRows(db);
    const names: FrenchName[] = [];
    for (let from = 0; from < rows.length; from += NAMES_AT_ONCE) {
        // The requests that came meanwhile are answered first.
        if (from > 0) await new Promise((resolve) => setImmediate(resolve));
        names.push(...foldedNames(rows.slice(from, from + NAMES_AT_ONCE)));
    }
    return names;
}

function foldedNames(rows: readonly SearchedNameRow[]): FrenchName[] {
    return rows.flatMap((row) =>
        namesWithoutMarks([row]).map(([title, name]) => {
            const folded = normalizeSearchMatchText(name);
            const glued = hasWordJoiner(name)
                ? normalizeGluedSearchText(name)
                : folded;
            return {
                id: row.id,
                title,
                folded,
                glued: glued === folded ? null : glued,
            };
        })
    );
}

/**
 * An account's search (`searchContent`): its rows under those provider's
 * names, through the same account, types and filters (`conditions`).
 */
export async function selectContentNamedInFrench(
    db: AppDatabase,
    titles: ReadonlyMap<string, number>,
    conditions: SQL[]
) {
    if (titles.size === 0) return [];
    return db
        .select(selectContentFields())
        .from(schema.content)
        .innerJoin(
            schema.categories,
            eq(schema.content.categoryId, schema.categories.id)
        )
        .where(
            and(
                ...conditions,
                // 5-RECHERCHE-NOMS-FRANCAIS-TOUS-LES-TITRES-F6: their rows
                // come from the titles' index. Named beside the types, SQLite
                // read every title of those types for these few (33 to 54 ms
                // a search, 133,048 of them). The rows keep their order: the
                // type, then the row.
                inArray(
                    schema.content.id,
                    db
                        .select({ id: schema.content.id })
                        .from(schema.content)
                        .where(
                            inArray(schema.content.title, [...titles.keys()])
                        )
                )
            )
        )
        .limit(FRENCH_NAME_SEARCH_LIMIT);
}
