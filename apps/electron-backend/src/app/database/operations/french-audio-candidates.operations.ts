import { and, eq, inArray } from 'drizzle-orm';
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
    parseHeardFrench,
    titleTwinKey,
    type HeardFrenchEntry,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import { isLanguageException } from '../content-language-filter';
import { getAppState } from './playlist.operations';
import { enabledXtreamCatalogCondition } from './xtream-content-selection';

/**
 * What the main process's listening reads next (C142 a, Hugo, 25 Nov 2026 at
 * 16:22: « je ne veux pas cacher un film en fr »): the films and series
 * "Show French content only" hides, in the order of the choice —
 * 1. those whose name says a French sound (shown at once, then checked);
 * 2. those of the African and Maghreb categories (the most French dubs);
 * 3. five of every other category, spread over it, and every title of a
 *    category where one sheet said French.
 * A title whose French twin is shown already is never read; a title already
 * read under the same name is read again only after a week of silence.
 */
export interface FrenchAudioCandidate {
    readonly type: 'movie' | 'series';
    readonly xtreamId: number;
    readonly title: string;
    readonly step: 1 | 2 | 3;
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
    db: AppDatabase,
    now: number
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

    const result: FrenchAudioAccount[] = [];
    for (const account of accounts) {
        if (!account.serverUrl || !account.username || !account.password)
            continue;
        const heard = parseHeardFrench(
            await getAppState(db, `${HEARD_FRENCH_PREFIX}${account.id}`)
        );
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
        result.push({
            playlistId: account.id,
            serverUrl: account.serverUrl,
            username: account.username,
            password: account.password,
            userAgent: account.userAgent?.trim() || null,
            heard,
            candidates: chooseCandidates(account.id, rows, heard, now),
        });
    }
    return result;
}

/** Exported for its spec: the choice, without the database. */
export function chooseCandidates(
    playlistId: string,
    rows: readonly CatalogRow[],
    heard: Readonly<Record<string, HeardFrenchEntry>>,
    now: number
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

    const steps: FrenchAudioCandidate[][] = [[], [], []];
    const taken = new Set<string>();
    const byCategory = new Map<string, typeof hidden>();
    const frenchCategories = new Set<string>();
    const categoryOf = (row: CatalogRow) =>
        `${row.categoryType}:${row.categoryXtreamId}`;
    const take = (row: (typeof hidden)[number], step: 1 | 2 | 3) => {
        if (row.twin && shownTwins.has(row.twin)) return;
        const heardTwin = row.twin ? heardTwins.get(row.twin) : undefined;
        if (heardTwin && heardTwin !== row.key) return;
        if (row.twin && taken.has(row.twin)) return;
        if (row.twin) taken.add(row.twin);
        if (!needsListening(heard[row.key], row.title, now)) return;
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
    return steps.flat();
}
