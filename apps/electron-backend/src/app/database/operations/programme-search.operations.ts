import { and, asc, eq, or, sql } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import {
    buildXtreamEpgMappingKey,
    type ProgrammeSearchChannel,
    type ProgrammeSearchHit,
    type ProgrammeSearchRequest,
} from '@iptvnator/shared/interfaces';
import { frenchContentCondition } from '../content-language-filter';
import type { AppDatabase } from '../database.types';
import { enabledXtreamCatalogCondition } from './xtream-content-selection';

/** « À la télé » is a group under the titles, not a guide of its own. */
const PROGRAMMES_SHOWN = 20;

interface ProgrammeRow {
    readonly guide: string;
    readonly title: string;
    readonly description: string | null;
    readonly start: string;
    readonly stop: string;
}

/**
 * The words typed, asked of the titles in the guide's own word index: all of
 * them, the last one maybe not finished. The index folds the accents and the
 * case, and cuts its words where this cuts them. Null when no word is typed.
 */
function titleMatchQuery(term: string): string | null {
    const words = term
        .normalize('NFC')
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean)
        .map((word) => `"${word}"`);
    return words.length > 0 ? `title : (${words.join(' AND ')}*)` : null;
}

const oneOf = (values: readonly (string | number)[]) =>
    sql`(SELECT value FROM json_each(${JSON.stringify(values)}))`;

/** The account's channels whose guide was chosen by hand: it replaces theirs. */
async function guidesChosenByHand(
    db: AppDatabase,
    playlistId: string
): Promise<ReadonlyMap<number, string>> {
    const prefix = buildXtreamEpgMappingKey(playlistId, '');
    const rows = (await db.all(sql`
        SELECT substr(channel_key, ${prefix.length + 1}) AS id, epg_channel_id AS guide
        FROM epg_channel_mappings
        WHERE channel_key > ${prefix} AND substr(channel_key, 1, ${prefix.length}) = ${prefix}
    `)) as { id: string; guide: string }[];
    return new Map(rows.map(({ id, guide }) => [Number(id), guide]));
}

/** The account's channels each of these guides is for, in the account's order. */
async function channelsByGuide(
    db: AppDatabase,
    { playlistId, excludeHidden }: ProgrammeSearchRequest,
    guides: ReadonlySet<string>
): Promise<ReadonlyMap<string, readonly ProgrammeSearchChannel[]>> {
    const byHand = await guidesChosenByHand(db, playlistId);
    const chosen = [...byHand]
        .filter(([, guide]) => guides.has(guide))
        .map(([xtreamId]) => xtreamId);
    const theirs = sql`${schema.content.epgChannelId} IN ${oneOf([...guides])}`;
    const rows = await db
        .select({
            guide: schema.content.epgChannelId,
            xtreamId: schema.content.xtreamId,
            categoryId: schema.content.categoryId,
            title: schema.content.title,
            posterUrl: schema.content.posterUrl,
        })
        .from(schema.content)
        .innerJoin(
            schema.categories,
            eq(schema.content.categoryId, schema.categories.id)
        )
        .where(
            and(
                // « + »: found by their guide, not among every channel
                // (0.1 ms instead of 5 on 21,850 of them).
                sql`+${schema.content.type} = 'live'`,
                eq(schema.categories.playlistId, playlistId),
                chosen.length > 0
                    ? or(
                          theirs,
                          sql`${schema.content.xtreamId} IN ${oneOf(chosen)}`
                      )
                    : theirs,
                excludeHidden ? eq(schema.categories.hidden, false) : undefined,
                enabledXtreamCatalogCondition(),
                frenchContentCondition()
            )
        )
        .orderBy(asc(schema.content.id));
    const channels = new Map<string, ProgrammeSearchChannel[]>();
    for (const { guide: own, ...channel } of rows) {
        const guide = byHand.get(channel.xtreamId) ?? own;
        if (!guide) continue;
        const known = channels.get(guide);
        if (known) known.push(channel);
        else channels.set(guide, [channel]);
    }
    return channels;
}

/**
 * Idea 57: the programmes on now or to come whose title holds the words
 * typed, on the account's channels — on now first, then by time. The guide
 * on the PC is read, by its word index: the provider is asked nothing, and
 * the programmes gone by, most of a guide, are left out at once.
 *
 * One line per programme: a channel in two guides, or one programme a guide
 * gives several of them (its regional or « HD » channels), is not said twice.
 * Two programmes of one name at one hour (« Journal » on France 2 and on
 * TF1) stay two: what the guide tells of them differs, or tells nothing.
 */
export async function searchProgrammes(
    db: AppDatabase,
    request: ProgrammeSearchRequest
): Promise<ProgrammeSearchHit[]> {
    const matchQuery = titleMatchQuery(request.term);
    if (!matchQuery) return [];
    const now = new Date(request.nowMs).toISOString();
    // A guide is written in the order it is received: the first programme not
    // over yet leaves most of those gone by unread (« the »: 195 → 118 ms on
    // 600,749 of them). « + » and the index named: 8 ms, 170 without them.
    const programmes = (await db.all(sql`
        SELECT p.channel_id AS guide, p.title, p.description, p.start, p.stop
        FROM epg_programs_fts f
        JOIN epg_programs p ON p.id = f.rowid
        WHERE epg_programs_fts MATCH ${matchQuery}
            AND f.rowid >= (
                SELECT min(+id)
                FROM epg_programs INDEXED BY idx_epg_programs_stop
                WHERE stop > ${now}
            )
            AND p.stop > ${now}
        ORDER BY p.start, p.id
    `)) as ProgrammeRow[];
    if (programmes.length === 0) return [];

    const channels = await channelsByGuide(
        db,
        request,
        new Set(programmes.map(({ guide }) => guide))
    );
    const hits = new Map<
        string,
        ProgrammeSearchHit & { channels: ProgrammeSearchChannel[] }
    >();
    const read = new Set<string>();
    for (const { guide, title, description, start, stop } of programmes) {
        const shownOn = channels.get(guide);
        const place = JSON.stringify([guide, start]);
        if (!shownOn || read.has(place)) continue;
        read.add(place);
        const told = description?.trim() || null;
        const key = JSON.stringify([title, start, stop, told ?? { guide }]);
        const hit = hits.get(key);
        if (hit) {
            hit.channels.push(...shownOn);
            continue;
        }
        if (hits.size === PROGRAMMES_SHOWN) break;
        hits.set(key, {
            title,
            description: told,
            start,
            stop,
            channels: [...shownOn],
        });
    }
    return [...hits.values()];
}
