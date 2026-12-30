import { and, eq, inArray, sql } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import {
    LostTitles,
    type NamedTitle,
    type ReplacedTitle,
} from '@iptvnator/shared/interfaces/replaced-titles';
import type { AppDatabase } from '../database.types';
import { chunkValues } from './operation-control';
import {
    readGoneTitles,
    writeGoneTitles,
    type CatalogType,
    type GoneTitle,
} from './xtream-gone-titles';
import {
    recordRecoveredHistory,
    takeRecoveredHistory,
} from './xtream-history-recovery';

/**
 * Idea 126: his favourite, where he stopped and his history follow a title
 * the provider puts back under another number. Its rule, the phone's too:
 * `replaced-titles`; here, what the base holds of his.
 *
 * A list of titles, in memory or in the base: only what is asked is read.
 */
export interface NamedTitles {
    all(): Iterable<NamedTitle>;
    /** The rows that bear one of these numbers. */
    numbered(xtreamIds: ReadonlySet<number>): Iterable<NamedTitle>;
}

interface HisTitle {
    readonly title: string;
    /** When he last watched it. */
    readonly viewedAt?: string;
}

/** One whose number names another film already keeps its own way back. */
function favoritesOf(playlistId: string, type: CatalogType) {
    return and(
        eq(schema.favorites.playlistId, playlistId),
        eq(schema.favorites.type, type),
        eq(schema.favorites.identityConflict, false)
    );
}

function positionsOf(playlistId: string, type: 'movie' | 'series') {
    return and(
        eq(schema.playbackPositions.playlistId, playlistId),
        eq(
            schema.playbackPositions.contentType,
            type === 'movie' ? 'vod' : 'episode'
        )
    );
}

/** The number of the title a position is about: the film's, or the series'. */
const positionTitle = (type: 'movie' | 'series') =>
    type === 'movie'
        ? schema.playbackPositions.contentXtreamId
        : schema.playbackPositions.seriesXtreamId;

/** The numbers of this account he has something on, and the name he saw. */
function hisTitles(
    db: AppDatabase,
    playlistId: string,
    type: CatalogType,
    kept: Pick<NamedTitles, 'numbered'>,
    gone: readonly GoneTitle[]
): Map<number, HisTitle> {
    const titles = new Map<number, HisTitle>(
        db
            .select({
                xtreamId: schema.favorites.xtreamId,
                title: schema.favorites.title,
            })
            .from(schema.favorites)
            .where(favoritesOf(playlistId, type))
            .all()
            .map(({ xtreamId, title }) => [xtreamId, { title }])
    );
    const watched = new Map(
        db
            .select({
                xtreamId: schema.content.xtreamId,
                viewedAt: schema.recentlyViewed.viewedAt,
            })
            .from(schema.recentlyViewed)
            .innerJoin(
                schema.content,
                eq(schema.recentlyViewed.contentId, schema.content.id)
            )
            .where(
                and(
                    eq(schema.recentlyViewed.playlistId, playlistId),
                    eq(schema.content.type, type)
                )
            )
            .all()
            .map((row) => [row.xtreamId, row.viewedAt ?? undefined])
    );
    const begun = new Set<number | null>(
        type === 'live'
            ? []
            : db
                  .selectDistinct({ xtreamId: positionTitle(type) })
                  .from(schema.playbackPositions)
                  .where(positionsOf(playlistId, type))
                  .all()
                  .map((row) => row.xtreamId)
    );
    const listed = new Set<number>();
    const asked = new Set([...titles.keys(), ...watched.keys()]);
    for (const xtreamId of begun) if (xtreamId !== null) asked.add(xtreamId);
    for (const { xtreamId } of gone) asked.add(xtreamId);
    for (const { xtreamId, title } of kept.numbered(asked)) {
        listed.add(xtreamId);
        if (
            titles.has(xtreamId) ||
            watched.has(xtreamId) ||
            begun.has(xtreamId)
        )
            titles.set(xtreamId, { title, viewedAt: watched.get(xtreamId) });
    }
    // Last: an update cut in the middle already gave the number its new name.
    for (const { xtreamId, title, viewedAt } of gone)
        titles.set(xtreamId, {
            title,
            viewedAt: listed.has(xtreamId) ? watched.get(xtreamId) : viewedAt,
        });
    return titles;
}

/**
 * Before the update writes anything: his titles the new list has under
 * another number. The names of all those that leave are kept first, and when
 * he watched them — a history or a position holds no name, and its row goes
 * with the title —, so one that comes back another day, or an update cut in
 * the middle, still finds them.
 */
export function planReplacedTitles(
    db: AppDatabase,
    playlistId: string,
    type: CatalogType,
    kept: Pick<NamedTitles, 'numbered'>,
    incoming: NamedTitles
): readonly ReplacedTitle[] {
    const remembered = readGoneTitles(db, playlistId);
    const others = remembered.filter((title) => title.type !== type);
    const his = hisTitles(
        db,
        playlistId,
        type,
        kept,
        remembered.filter((title) => title.type === type)
    );
    if (his.size === 0) return [];

    const lost = new LostTitles(
        type,
        his,
        incoming.numbered(new Set(his.keys()))
    );
    if (lost.searched) lost.look(incoming.all());
    const alone = lost.alone();
    const { replaced, found, missing } = lost.settle(
        alone.size > 0 ? kept.numbered(alone) : []
    );
    // Past what is kept, the found ones go first: they are about to follow.
    const leaving = [...found, ...missing].map(
        ([xtreamId, { title, viewedAt }]): GoneTitle => ({
            type,
            xtreamId,
            title,
            viewedAt,
        })
    );
    if (leaving.length > 0 || remembered.length > others.length)
        db.transaction((tx) =>
            writeGoneTitles(tx, playlistId, [...others, ...leaving])
        );
    return replaced;
}

/** The backup's own mark: a row gone by cascade left the old number in it. */
function markOldHistoryDeleted(
    db: AppDatabase,
    playlistId: string,
    type: CatalogType,
    xtreamId: number
): void {
    const key = [playlistId, type, xtreamId].join('\u001f');
    db.run(
        sql`DELETE FROM backup_outbox WHERE kind = 'recent' AND item_key = ${key}`
    );
    db.run(
        sql`INSERT INTO backup_outbox (kind, item_key, op, changed_at) VALUES ('recent', ${key}, 'delete', ${Date.now()})`
    );
}

/** Each number's rows in the catalog, one per category that lists it. */
function contentIds(
    db: AppDatabase,
    playlistId: string,
    type: CatalogType,
    xtreamIds: readonly number[]
): Map<number, number[]> {
    const ids = new Map<number, number[]>();
    for (const chunk of chunkValues([...new Set(xtreamIds)], 500))
        for (const row of db
            .select({
                id: schema.content.id,
                xtreamId: schema.content.xtreamId,
            })
            .from(schema.content)
            .innerJoin(
                schema.categories,
                eq(schema.content.categoryId, schema.categories.id)
            )
            .where(
                and(
                    eq(schema.categories.playlistId, playlistId),
                    eq(schema.content.type, type),
                    inArray(schema.content.xtreamId, chunk)
                )
            )
            .orderBy(schema.content.id)
            .all())
            ids.set(row.xtreamId, [...(ids.get(row.xtreamId) ?? []), row.id]);
    return ids;
}

/** Takes one title's history out, wherever it is kept; when it was watched. */
function takeHistory(
    db: AppDatabase,
    playlistId: string,
    type: CatalogType,
    xtreamId: number,
    contents: readonly number[],
    gone: readonly GoneTitle[]
): string | undefined {
    const live = contents.flatMap((contentId) =>
        db
            .delete(schema.recentlyViewed)
            .where(
                and(
                    eq(schema.recentlyViewed.playlistId, playlistId),
                    eq(schema.recentlyViewed.contentId, contentId)
                )
            )
            .returning({ viewedAt: schema.recentlyViewed.viewedAt })
            .all()
    );
    // Out of the journal too: its next replay would bring it back.
    const recovered = takeRecoveredHistory(db, playlistId, type, xtreamId);
    return (
        live[0]?.viewedAt ??
        recovered ??
        gone.find((title) => title.type === type && title.xtreamId === xtreamId)
            ?.viewedAt
    );
}

/**
 * Once the new rows are written: his favourites, positions and history go on
 * under the new number, all or nothing. Everything is read and taken out
 * before anything is put back: a provider that numbers its whole catalog
 * again gives one title the number another one had. What he already did on
 * the new number is his, and stays: only a more recent position replaces it.
 */
export function followReplacedTitles(
    db: AppDatabase,
    playlistId: string,
    type: CatalogType,
    replaced: readonly ReplacedTitle[]
): void {
    if (replaced.length === 0) return;
    const to = new Map(replaced.map((title) => [title.from, title.to]));
    const from = [...to.keys()];
    db.transaction((tx) => {
        const gone = readGoneTitles(tx, playlistId);
        const rows = contentIds(tx, playlistId, type, [
            ...from,
            ...to.values(),
        ]);
        const favorites = chunkValues(from, 500).flatMap((chunk) =>
            tx
                .delete(schema.favorites)
                .where(
                    and(
                        favoritesOf(playlistId, type),
                        inArray(schema.favorites.xtreamId, chunk)
                    )
                )
                .returning()
                .all()
        );
        const watched = from.flatMap((xtreamId) => {
            const viewedAt = takeHistory(
                tx,
                playlistId,
                type,
                xtreamId,
                rows.get(xtreamId) ?? [],
                gone
            );
            return viewedAt ? [{ xtreamId, viewedAt }] : [];
        });
        for (const { xtreamId } of watched)
            markOldHistoryDeleted(tx, playlistId, type, xtreamId);

        for (const favorite of favorites)
            tx.insert(schema.favorites)
                .values({
                    ...favorite,
                    id: undefined,
                    xtreamId: to.get(favorite.xtreamId) as number,
                    // Linked, and drawn again, with every other favourite.
                    contentId: null,
                })
                .onConflictDoNothing()
                .run();
        for (const { xtreamId, viewedAt } of watched) {
            const contentId = rows.get(to.get(xtreamId) as number)?.[0];
            if (contentId === undefined) continue;
            tx.insert(schema.recentlyViewed)
                .values({ contentId, playlistId, viewedAt })
                .onConflictDoNothing()
                .run();
            recordRecoveredHistory(tx, playlistId, contentId);
        }
        if (type === 'movie') followFilmPositions(tx, playlistId, to);
        if (type === 'series') followSeriesPositions(tx, playlistId, to);
        writeGoneTitles(
            tx,
            playlistId,
            gone.filter(
                (title) => title.type !== type || !to.has(title.xtreamId)
            )
        );
    });
}

function followFilmPositions(
    db: AppDatabase,
    playlistId: string,
    to: ReadonlyMap<number, number>
): void {
    const taken = chunkValues([...to.keys()], 500).flatMap((chunk) =>
        db
            .delete(schema.playbackPositions)
            .where(
                and(
                    positionsOf(playlistId, 'movie'),
                    inArray(positionTitle('movie'), chunk)
                )
            )
            .returning()
            .all()
    );
    for (const position of taken) {
        const values = {
            ...position,
            id: undefined,
            contentXtreamId: to.get(position.contentXtreamId) as number,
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
}

/** Its episodes keep their numbers until its fresh sheet says theirs. */
function followSeriesPositions(
    db: AppDatabase,
    playlistId: string,
    to: ReadonlyMap<number, number>
): void {
    const theirs = chunkValues([...to.keys()], 500).flatMap((chunk) =>
        db
            .select({
                id: schema.playbackPositions.id,
                series: schema.playbackPositions.seriesXtreamId,
            })
            .from(schema.playbackPositions)
            .where(
                and(
                    positionsOf(playlistId, 'series'),
                    inArray(positionTitle('series'), chunk)
                )
            )
            .all()
    );
    for (const { id, series } of theirs)
        db.update(schema.playbackPositions)
            .set({ seriesXtreamId: to.get(series as number) })
            .where(eq(schema.playbackPositions.id, id))
            .run();
}
