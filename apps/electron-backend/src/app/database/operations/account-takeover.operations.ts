import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type {
    AccountTakeoverCandidate,
    AccountTakeoverChoice,
    AccountTakeoverPreview,
    AccountTakeoverTitle,
    AccountTakeoverType,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import {
    TakeoverMatcher,
    type TakeoverMatch,
    type TakeoverRow,
} from './account-takeover-match';
import {
    checkpointOperation,
    chunkValues,
    type OperationControl,
} from './operation-control';
import { renumberEpisodePositions } from './series-episode-renumber';
import { readGoneTitles } from './xtream-gone-titles';
import { recordRecoveredHistory } from './xtream-history-recovery';

/**
 * Idea 159 (Hugo, 22 Dec 2026: « Est-ce que ça serait possible de reprendre
 * les films que j'ai vus, les séries que j'ai vues, favoris, historiques et
 * tout le bordel sur l'autre compte? »): what he has on one account goes on
 * on another one. The account he leaves is only read; played twice, it
 * changes nothing more; what he already did on the new one is never undone.
 */

/** An episode's number on the new account is known once its sheet opens. */
const EPISODE_TO_NUMBER = 1_000_000_000_000_000;
/** Read by slices: the worker answers the page in between. */
const CATALOG_SLICE = 5_000;

type Position = typeof schema.playbackPositions.$inferSelect;
type Favorite = typeof schema.favorites.$inferSelect;

interface HisTitle extends AccountTakeoverTitle {
    readonly tmdbId: number | null;
    readonly favorite?: Favorite;
    readonly viewedAt?: string;
    readonly positions: readonly Position[];
}

const keyOf = (type: AccountTakeoverType, xtreamId: number) =>
    `${type}:${xtreamId}`;

/** Everything he has on this account, by title; one without a name is left. */
async function hisTitles(
    db: AppDatabase,
    playlistId: string
): Promise<HisTitle[]> {
    const favorites = new Map(
        db
            .select()
            .from(schema.favorites)
            .where(eq(schema.favorites.playlistId, playlistId))
            .all()
            .map((row) => [keyOf(row.type, row.xtreamId), row])
    );
    const watched = new Map(
        db
            .select({
                type: schema.content.type,
                xtreamId: schema.content.xtreamId,
                viewedAt: schema.recentlyViewed.viewedAt,
            })
            .from(schema.recentlyViewed)
            .innerJoin(
                schema.content,
                eq(schema.recentlyViewed.contentId, schema.content.id)
            )
            .where(eq(schema.recentlyViewed.playlistId, playlistId))
            // Listed in two categories, it may be there twice: the last one stays.
            .orderBy(schema.recentlyViewed.viewedAt)
            .all()
            .map((row) => [keyOf(row.type, row.xtreamId), row.viewedAt])
    );
    const positions = new Map<string, Position[]>();
    for (const row of db
        .select()
        .from(schema.playbackPositions)
        .where(eq(schema.playbackPositions.playlistId, playlistId))
        .all()) {
        const film = row.contentType === 'vod';
        const xtreamId = film ? row.contentXtreamId : row.seriesXtreamId;
        if (xtreamId === null) continue;
        const key = keyOf(film ? 'movie' : 'series', xtreamId);
        positions.set(key, [...(positions.get(key) ?? []), row]);
    }
    // Titles the provider took out: named by the last update (idea 126).
    const gone = new Map(
        readGoneTitles(db, playlistId).map((title) => [
            keyOf(title.type, title.xtreamId),
            title,
        ])
    );

    const keys = [
        ...new Set([
            ...favorites.keys(),
            ...watched.keys(),
            ...positions.keys(),
            ...gone.keys(),
        ]),
    ];
    const listed = new Map<
        string,
        { title: string; posterUrl: string | null; tmdbId: number | null }
    >();
    const numbers = [...new Set(keys.map((key) => Number(key.split(':')[1])))];
    for (const chunk of chunkValues(numbers, 500))
        for (const row of db
            .select({
                type: schema.content.type,
                xtreamId: schema.content.xtreamId,
                title: schema.content.title,
                posterUrl: schema.content.posterUrl,
                tmdbId: schema.content.tmdbId,
            })
            .from(schema.content)
            .innerJoin(
                schema.categories,
                eq(schema.content.categoryId, schema.categories.id)
            )
            .where(
                and(
                    eq(schema.categories.playlistId, playlistId),
                    inArray(schema.content.xtreamId, chunk)
                )
            )
            .all())
            listed.set(keyOf(row.type, row.xtreamId), row);

    return keys.flatMap((key) => {
        const [type, xtreamId] = key.split(':');
        const favorite = favorites.get(key);
        // A favourite keeps the name he chose, whatever its number names now.
        const named = favorite ?? listed.get(key) ?? gone.get(key);
        if (!named) return [];
        // Its number names another title too: whose watch it is, nobody knows.
        const alone = !favorite?.identityConflict;
        return [
            {
                type: type as AccountTakeoverType,
                xtreamId: Number(xtreamId),
                title: named.title,
                posterUrl:
                    favorite?.posterUrl ?? listed.get(key)?.posterUrl ?? null,
                tmdbId: favorite?.tmdbId ?? listed.get(key)?.tmdbId ?? null,
                favorite,
                viewedAt: alone
                    ? (watched.get(key) ?? gone.get(key)?.viewedAt ?? undefined)
                    : undefined,
                positions: alone ? (positions.get(key) ?? []) : [],
            },
        ];
    });
}

async function matchTitles(
    db: AppDatabase,
    from: string,
    to: string,
    control?: OperationControl
): Promise<Array<{ mine: HisTitle; match: TakeoverMatch }>> {
    const titles = await hisTitles(db, from);
    if (from === to || titles.length === 0) return [];
    const matcher = new TakeoverMatcher(titles);
    const types = new Set(titles.map(({ type }) => type));
    // Read apart: joined, SQLite sorts all that is left of the catalog for
    // each slice, instead of reading the next one.
    const categories = new Map(
        db
            .select({ id: schema.categories.id, name: schema.categories.name })
            .from(schema.categories)
            .where(eq(schema.categories.playlistId, to))
            .all()
            .map(({ id, name }) => [id, name])
    );
    let after = 0;
    for (;;) {
        await checkpointOperation(control);
        const rows = db
            .select({
                contentId: schema.content.id,
                categoryId: schema.content.categoryId,
                type: schema.content.type,
                xtreamId: schema.content.xtreamId,
                title: schema.content.title,
                posterUrl: schema.content.posterUrl,
                tmdbId: schema.content.tmdbId,
            })
            .from(schema.content)
            .where(gt(schema.content.id, after))
            .orderBy(asc(schema.content.id))
            .limit(CATALOG_SLICE)
            .all();
        for (const { categoryId, ...row } of rows) {
            const category = categories.get(categoryId);
            if (category !== undefined && types.has(row.type))
                matcher.add({ ...row, category });
        }
        if (rows.length < CATALOG_SLICE) break;
        after = rows[rows.length - 1].contentId;
    }
    return titles.map((mine) => ({ mine, match: matcher.match(mine) }));
}

const shown = ({
    type,
    xtreamId,
    title,
    posterUrl,
}: HisTitle): AccountTakeoverTitle => ({ type, xtreamId, title, posterUrl });

const offered = ({
    xtreamId,
    title,
    posterUrl,
    category,
}: TakeoverRow): AccountTakeoverCandidate => ({
    xtreamId,
    title,
    posterUrl,
    category,
});

/** What would go on, what he must choose, what the new account lacks. */
export async function previewAccountTakeover(
    db: AppDatabase,
    from: string,
    to: string,
    control?: OperationControl
): Promise<AccountTakeoverPreview> {
    const matches = await matchTitles(db, from, to, control);
    return {
        found: matches.flatMap(({ mine, match }) =>
            match.sure ? [shown(mine)] : []
        ),
        doubtful: matches.flatMap(({ mine, match }) =>
            !match.sure && match.candidates.length > 0
                ? [
                      {
                          ...shown(mine),
                          candidates: match.candidates.map(offered),
                      },
                  ]
                : []
        ),
        missing: matches.flatMap(({ mine, match }) =>
            match.candidates.length === 0 ? [shown(mine)] : []
        ),
    };
}

/** The sure ones, found again here, and those he chose: all or nothing. */
export async function applyAccountTakeover(
    db: AppDatabase,
    from: string,
    to: string,
    choices: readonly AccountTakeoverChoice[],
    control?: OperationControl
): Promise<{ success: boolean }> {
    const chosen = new Map(
        choices.map((choice) => [keyOf(choice.type, choice.from), choice.to])
    );
    const pairs = (await matchTitles(db, from, to, control)).flatMap(
        ({ mine, match }) => {
            // Only one the preview offered: never a number from elsewhere.
            const row =
                match.sure ??
                match.candidates.find(
                    ({ xtreamId }) =>
                        xtreamId === chosen.get(keyOf(mine.type, mine.xtreamId))
                );
            return row ? [{ mine, row }] : [];
        }
    );
    db.transaction((tx) => {
        for (const { mine, row } of pairs) {
            if (mine.favorite) takeFavorite(tx, to, mine.favorite, row);
            if (mine.viewedAt) {
                tx.insert(schema.recentlyViewed)
                    .values({
                        contentId: row.contentId,
                        playlistId: to,
                        viewedAt: mine.viewedAt,
                    })
                    .onConflictDoUpdate({
                        target: [
                            schema.recentlyViewed.contentId,
                            schema.recentlyViewed.playlistId,
                        ],
                        set: { viewedAt: mine.viewedAt },
                        setWhere: sql`julianday(excluded.viewed_at) > julianday(recently_viewed.viewed_at)`,
                    })
                    .run();
                recordRecoveredHistory(tx, to, row.contentId);
            }
            if (mine.type === 'movie')
                for (const position of mine.positions)
                    takePosition(tx, to, position, row.xtreamId);
            if (mine.type === 'series')
                takeEpisodes(tx, to, mine.positions, row.xtreamId);
        }
    });
    return { success: true };
}

/** At the same place in the list, under the new account's name and poster. */
function takeFavorite(
    db: AppDatabase,
    to: string,
    favorite: Favorite,
    row: TakeoverRow
): void {
    const content = db
        .select()
        .from(schema.content)
        .where(eq(schema.content.id, row.contentId))
        .get();
    if (!content) return;
    db.insert(schema.favorites)
        .values({
            contentId: content.id,
            playlistId: to,
            xtreamId: content.xtreamId,
            type: content.type,
            title: content.title,
            posterUrl: content.posterUrl,
            backdropUrl: content.backdropUrl,
            tmdbId: content.tmdbId,
            releaseYear: content.releaseYear,
            originalTitle: content.originalTitle,
            addedAt: favorite.addedAt,
            position: favorite.position,
        })
        .onConflictDoNothing()
        .run();
}

/** The most recent of the two accounts' stays. */
function takePosition(
    db: AppDatabase,
    to: string,
    position: Position,
    contentXtreamId: number,
    seriesXtreamId = position.seriesXtreamId
): void {
    const values = {
        ...position,
        id: undefined,
        playlistId: to,
        contentXtreamId,
        seriesXtreamId,
    };
    db.insert(schema.playbackPositions)
        .values(values)
        .onConflictDoUpdate({
            target: [
                schema.playbackPositions.contentXtreamId,
                schema.playbackPositions.playlistId,
                schema.playbackPositions.contentType,
            ],
            set: values,
            setWhere: sql`julianday(excluded.updated_at) > julianday(playback_positions.updated_at)`,
        })
        .run();
}

/**
 * The catalog does not list a series' episodes: each waits under a number no
 * provider gives, with its season and its own, until the sheet says the real
 * one (`series-episode-renumber.ts`; the page shows it from the first
 * opening). Positive: the Home resumes no episode numbered under 1.
 */
function takeEpisodes(
    db: AppDatabase,
    to: string,
    positions: readonly Position[],
    seriesXtreamId: number
): void {
    if (positions.length === 0) return;
    const theirs = new Map(
        db
            .select()
            .from(schema.playbackPositions)
            .where(
                and(
                    eq(schema.playbackPositions.playlistId, to),
                    eq(schema.playbackPositions.contentType, 'episode'),
                    eq(schema.playbackPositions.seriesXtreamId, seriesXtreamId)
                )
            )
            .all()
            .map((row) => [
                `${row.seasonNumber}:${row.episodeNumber}`,
                row.contentXtreamId,
            ])
    );
    for (const position of positions) {
        const { seasonNumber, episodeNumber } = position;
        // Without them, nothing would ever say which episode it is.
        if (seasonNumber === null || episodeNumber === null) continue;
        takePosition(
            db,
            to,
            position,
            theirs.get(`${seasonNumber}:${episodeNumber}`) ??
                EPISODE_TO_NUMBER + position.contentXtreamId,
            seriesXtreamId
        );
    }
    // Its sheet was opened before: the real numbers are known already.
    const sheet = db
        .select({ answer: schema.xtreamDetailAnswers.answer })
        .from(schema.xtreamDetailAnswers)
        .where(
            and(
                eq(schema.xtreamDetailAnswers.playlistId, to),
                eq(schema.xtreamDetailAnswers.kind, 'series'),
                eq(schema.xtreamDetailAnswers.itemId, String(seriesXtreamId))
            )
        )
        .get();
    if (sheet) renumberEpisodePositions(db, to, seriesXtreamId, sheet.answer);
}
