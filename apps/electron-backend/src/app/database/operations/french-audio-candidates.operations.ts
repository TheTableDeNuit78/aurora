import type Database from 'better-sqlite3';
import { and, eq, inArray } from 'drizzle-orm';
import {
    readHeardFrench,
    refreshTakenBackHeardFrench,
    writeHeardFrench,
} from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import {
    HEARD_FRENCH_PREFIX,
    heardAsFrench,
    heardFrenchKey,
    isAfricaOrMaghrebCategory,
    isForeignLanguageCategory,
    isForeignLanguageTitle,
    nameSaysFrenchAudio,
    needsListening,
    titleTwinKey,
    type HeardFrenchEntry,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import {
    isLanguageException,
    noteHeardFrenchWrite,
} from '../content-language-filter';
import { enabledXtreamCatalogCondition } from './xtream-content-selection';

/**
 * What the main process's listening reads next (C142 a, Hugo, 25 Nov 2026 at
 * 16:22: « je ne veux pas cacher un film en fr »): the films and series
 * "Show French content only" hides, in the order of the choice —
 * 1. those whose name says a French sound (shown at once, then checked);
 * 2. those of the African and Maghreb categories (the most French dubs);
 * 3. five of every other category, spread over it, and every title of a
 *    category where one sheet said French;
 * 4. then every other hidden title, the newest first (C290 b, Hugo, 3 Dec
 *    2026 at 01:09: « on lit tout films et serie »), its copies in other
 *    languages too: one may be the French dub.
 * A title whose French twin is shown already is never read; a title already
 * read is read again only once renamed (3R-ECOUTE-NEUFS-RENOMMES, Hugo, 5 Dec
 * 2026 at 13:10: « quand c'est lu, c'est lu. À part si le titre a changé »).
 */
export interface FrenchAudioCandidate {
    readonly type: 'movie' | 'series';
    readonly xtreamId: number;
    readonly title: string;
    readonly step: 1 | 2 | 3 | 4;
}

export interface FrenchAudioAccount {
    readonly playlistId: string;
    readonly serverUrl: string;
    readonly username: string;
    readonly password: string;
    /** The source's own user agent, as its catalog requests send it. */
    readonly userAgent: string | null;
    readonly heard: Record<string, HeardFrenchEntry>;
    readonly candidates: FrenchAudioCandidate[];
}

/** Five titles of a category where no sheet said French yet. */
export const FRENCH_AUDIO_SAMPLE_SIZE = 5;

interface CatalogRow {
    xtreamId: number;
    type: 'live' | 'movie' | 'series';
    title: string;
    categoryName: string;
    categoryType: 'live' | 'movies' | 'series';
    categoryXtreamId: number;
}

export async function getFrenchAudioCandidates(
    db: AppDatabase
): Promise<FrenchAudioAccount[]> {
    const accounts = await db
        .select({
            id: schema.playlists.id,
            serverUrl: schema.playlists.serverUrl,
            username: schema.playlists.username,
            password: schema.playlists.password,
            userAgent: schema.playlists.userAgent,
        })
        .from(schema.playlists)
        .where(eq(schema.playlists.type, 'xtream'));

    const sqlite = sqliteOf(db);
    const result: FrenchAudioAccount[] = [];
    for (const account of accounts) {
        if (!account.serverUrl || !account.username || !account.password)
            continue;
        // Every title read, one row each (3R-ECOUTE-TOUT): the choice needs
        // them all; only the candidates' own verdicts travel back.
        const heard = readHeardFrench(sqlite, account.id);
        const rows = (await db
            .select({
                xtreamId: schema.content.xtreamId,
                type: schema.content.type,
                title: schema.content.title,
                categoryName: schema.categories.name,
                categoryType: schema.categories.type,
                categoryXtreamId: schema.categories.xtreamId,
            })
            .from(schema.content)
            .innerJoin(
                schema.categories,
                eq(schema.content.categoryId, schema.categories.id)
            )
            .where(
                and(
                    eq(schema.categories.playlistId, account.id),
                    // Hidden by Hugo himself: his choice stands.
                    eq(schema.categories.hidden, false),
                    inArray(schema.content.type, ['movie', 'series']),
                    enabledXtreamCatalogCondition()
                )
            )) as CatalogRow[];
        const candidates = chooseCandidates(account.id, rows, heard);
        result.push({
            playlistId: account.id,
            serverUrl: account.serverUrl,
            username: account.username,
            password: account.password,
            userAgent: account.userAgent?.trim() || null,
            heard: candidatesHeard(heard, candidates),
            candidates,
        });
    }
    return result;
}

/**
 * The verdicts of this pass's candidates only: with every hidden title read
 * (11.3 MB of verdicts for Hugo's sources, `heard-french-store.ts`), the
 * whole map would cross to the main process on each round for the few
 * titles it reads.
 */
export function candidatesHeard(
    heard: Readonly<Record<string, HeardFrenchEntry>>,
    candidates: readonly FrenchAudioCandidate[]
): Record<string, HeardFrenchEntry> {
    const kept: Record<string, HeardFrenchEntry> = {};
    for (const candidate of candidates) {
        const key = heardFrenchKey(candidate.type, candidate.xtreamId);
        const entry = heard[key];
        if (entry) kept[key] = entry;
    }
    return kept;
}

/** drizzle-orm keeps the better-sqlite3 connection as `$client`, which its type does not show. */
function sqliteOf(db: AppDatabase): Database.Database {
    const client = (db as unknown as { $client?: unknown }).$client;
    if (
        typeof client !== 'object' ||
        client === null ||
        typeof (client as { prepare?: unknown }).prepare !== 'function'
    )
        throw new Error('the base has no SQLite connection');
    return client as Database.Database;
}

/**
 * A batch of the listening's verdicts (at most 25 titles, only those read
 * since the last batch), then the row of the titles shown: the worker's
 * filter takes it at once when it changed. `true` when it changed.
 */
export function writeFrenchAudioVerdicts(
    db: AppDatabase,
    playlistId: string,
    entries: readonly (readonly [string, HeardFrenchEntry])[]
): boolean {
    const shown = writeHeardFrench(sqliteOf(db), playlistId, entries);
    if (shown === null) return false;
    noteHeardFrenchWrite(`${HEARD_FRENCH_PREFIX}${playlistId}`, shown);
    return true;
}

/**
 * C335 c, after each account write: an account of a deleted account's
 * provider took its titles back (the `heard_french_take_*` triggers); their
 * row of the titles shown made again, and the worker's filter told at once.
 * The number of accounts told; nothing taken back costs one read.
 */
export function noteHeardFrenchTakenBack(db: AppDatabase): number {
    const changed = refreshTakenBackHeardFrench(sqliteOf(db));
    for (const [key, value] of changed) noteHeardFrenchWrite(key, value);
    return changed.length;
}

/** An account write, then the titles it took back shown; that step never fails the write. */
export async function withHeardFrenchTakenBack<T>(
    db: AppDatabase,
    write: Promise<T> | T
): Promise<T> {
    const result = await write;
    try {
        noteHeardFrenchTakenBack(db);
    } catch (error) {
        console.warn('[DB] heard_french take-back failed:', error);
    }
    return result;
}

/** Exported for its spec: the choice, without the database. */
export function chooseCandidates(
    playlistId: string,
    rows: readonly CatalogRow[],
    heard: Readonly<Record<string, HeardFrenchEntry>>
): FrenchAudioCandidate[] {
    const shownTwins = new Set<string>();
    const hidden: (CatalogRow & { twin: string; key: string })[] = [];
    for (const row of rows) {
        if (row.type === 'live' || !row.title) continue;
        const byLanguage =
            (isForeignLanguageCategory(row.categoryName) ||
                isForeignLanguageTitle(row.title)) &&
            !isLanguageException(
                playlistId,
                row.categoryType,
                row.categoryXtreamId
            );
        const twin = titleTwinKey(row.title);
        if (!byLanguage) {
            if (twin) shownTwins.add(twin);
            continue;
        }
        hidden.push({
            ...row,
            twin,
            key: heardFrenchKey(row.type, row.xtreamId),
        });
    }
    // A title heard in French already shows its name: its twins are not read.
    const heardTwins = new Map<string, string>();
    for (const row of hidden) {
        const entry = heard[row.key];
        if (entry && heardAsFrench(entry) && entry.n === row.title && row.twin)
            heardTwins.set(row.twin, row.key);
    }

    const steps: FrenchAudioCandidate[][] = [[], [], [], []];
    const taken = new Set<string>();
    const byCategory = new Map<string, typeof hidden>();
    const frenchCategories = new Set<string>();
    const categoryOf = (row: CatalogRow) =>
        `${row.categoryType}:${row.categoryXtreamId}`;
    const take = (row: (typeof hidden)[number], step: 1 | 2 | 3 | 4) => {
        if (row.twin && shownTwins.has(row.twin)) return;
        const heardTwin = row.twin ? heardTwins.get(row.twin) : undefined;
        if (heardTwin && heardTwin !== row.key) return;
        // Steps 1-3 read one copy of a title; the last one reads them all.
        if (step !== 4 && row.twin && taken.has(row.twin)) return;
        if (row.twin) taken.add(row.twin);
        if (!needsListening(heard[row.key], row.title)) return;
        steps[step - 1].push({
            type: row.type as 'movie' | 'series',
            xtreamId: row.xtreamId,
            title: row.title,
            step,
        });
    };

    for (const row of hidden) {
        const entry = heard[row.key];
        if (entry?.v === 'french' && entry.t > 0)
            frenchCategories.add(categoryOf(row));
    }
    const rest: typeof hidden = [];
    for (const row of hidden) {
        if (nameSaysFrenchAudio(row.title)) take(row, 1);
        else rest.push(row);
    }
    for (const row of rest) {
        if (isAfricaOrMaghrebCategory(row.categoryName)) {
            take(row, 2);
            continue;
        }
        const category = categoryOf(row);
        const list = byCategory.get(category) ?? [];
        list.push(row);
        byCategory.set(category, list);
    }
    for (const [category, list] of byCategory) {
        if (frenchCategories.has(category)) {
            for (const row of list) take(row, 3);
            continue;
        }
        const sorted = [...list].sort((a, b) => a.xtreamId - b.xtreamId);
        const count = Math.min(FRENCH_AUDIO_SAMPLE_SIZE, sorted.length);
        for (let index = 0; index < count; index++)
            take(sorted[Math.floor((index * sorted.length) / count)], 3);
    }
    // Every title the first three steps left, the newest first: the films
    // and series he is likeliest to look for.
    const chosen = new Set<string>();
    for (const list of steps)
        for (const candidate of list)
            chosen.add(heardFrenchKey(candidate.type, candidate.xtreamId));
    const left = hidden.filter((row) => !chosen.has(row.key));
    left.sort((a, b) => b.xtreamId - a.xtreamId);
    for (const row of left) take(row, 4);
    return steps.flat();
}
