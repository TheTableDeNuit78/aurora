import assert from 'node:assert/strict';
import { sql } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../../database.types';
import { addFavorite } from '../favorites.operations';
import { onThePc, onThePhone } from './xtream-catalog-sync-devices';
import { category, type Type } from './xtream-catalog-sync-fixtures';

const ACCOUNTS = ['pc', 'phone'] as const;
type Account = (typeof ACCOUNTS)[number];
const ROUNDS = 30;

/** The same numbers at each run (mulberry32): a failure can be played again. */
function dice(seed: number) {
    const next = () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    return {
        below: (limit: number) => Math.floor(next() * limit),
        chance: (share: number) => next() < share,
    };
}
type Dice = ReturnType<typeof dice>;

interface Title {
    id: number;
    group: number;
    name: string;
    rating: string;
    poster: string;
    added: number;
    /** What only a channel has, then only a series. */
    guide: string | null;
    archive: number;
    days: number;
    direct: string;
    backdrop: string | null;
}

/** A provider that changes its list as they do, more often than they do. */
function provider({ below, chance }: Dice, type: Type) {
    const groups = new Map([1, 2, 3, 0].map((id) => [id, `Group ${id}`]));
    let titles: Title[] = [];
    let numbered = 0;
    // Two in ten share a name, one in ten has no year.
    const name = () =>
        chance(0.1)
            ? `Short ${below(20)}`
            : `FR - "Été" ${below(chance(0.2) ? 8 : 5000)} (${1990 + below(3)})`;
    const group = () => [...groups.keys()][below(groups.size)];
    const create = (): Title => ({
        id: ++numbered,
        group: group(),
        name: name(),
        rating: String(below(10)),
        poster: chance(0.2)
            ? ''
            : `https://posters.example.invalid/${numbered}`,
        added: 1_700_000_000 + below(50),
        guide: chance(0.3) ? null : `guide ${below(9)}`,
        archive: below(2),
        days: below(8),
        direct: chance(0.8) ? '' : `https://direct.example.invalid/${numbered}`,
        backdrop: chance(0.3) ? null : `https://b.example.invalid/${numbered}`,
    });
    const change = () => {
        if (chance(0.3)) groups.set(10 + below(6), `New ${below(9)}`);
        if (chance(0.3)) groups.set(group(), `Renamed ${below(9)}`);
        // Its titles may still be listed: under no category, they count as none.
        if (chance(0.3) && groups.size > 2) groups.delete(group());
        titles = titles.flatMap((title) => {
            if (chance(0.04)) return [];
            const now = { ...title };
            if (chance(0.04))
                now.name = chance(0.5) ? name() : `${now.name} 4K`;
            if (chance(0.04)) now.group = group();
            if (chance(0.04)) now.id = ++numbered;
            if (chance(0.04)) now.rating = String(below(10));
            if (chance(0.04)) now.poster = `${now.poster}?`;
            if (chance(0.04)) now.added += 1;
            if (chance(0.03)) now.guide = `guide ${below(9)}`;
            if (chance(0.03)) now.archive = 1 - now.archive;
            if (chance(0.03)) now.days += 1;
            if (chance(0.03)) now.direct = `${now.direct}?`;
            if (chance(0.03)) now.backdrop = now.backdrop ? null : now.poster;
            if (chance(0.03)) return [now, { ...now, group: group() }];
            if (chance(0.02)) return [now, { ...now, rating: 'twice' }];
            return [now];
        });
        // Two titles take each other's number.
        if (titles.length > 1 && chance(0.4)) {
            const [one, two] = [titles[0], titles[below(titles.length)]];
            [one.id, two.id] = [two.id, one.id];
        }
        for (let left = 1 + below(8); left > 0; left--)
            titles.splice(below(titles.length + 1), 0, create());
    };
    for (let left = 90; left > 0; left--) titles.push(create());
    return {
        change,
        categories: () => [...groups].map(([id, label]) => category(id, label)),
        streams: () =>
            titles.map((title) => ({
                [type === 'series' ? 'series_id' : 'stream_id']: title.id,
                category_id: String(title.group),
                name: title.name,
                rating: title.rating,
                added: String(title.added),
                stream_icon: title.poster,
                ...(type === 'series' && title.backdrop
                    ? { backdrop_path: [title.backdrop] }
                    : {}),
                ...(type === 'live'
                    ? {
                          epg_channel_id: title.guide,
                          tv_archive: title.archive,
                          tv_archive_duration: title.days,
                          direct_source: title.direct,
                      }
                    : {}),
            })),
    };
}

/** What one account holds, without what tells the two apart. */
function holds(db: AppDatabase, account: Account, type: Type) {
    const rows = db.all<Record<string, unknown> & { id: number }>(sql`
        SELECT c.*, g.xtream_id AS category_id FROM content c
        JOIN categories g ON g.id = c.category_id
        WHERE g.playlist_id = ${account} AND c.type = ${type} ORDER BY c.id`);
    const place = new Map(rows.map(({ id }, at) => [id, at]));
    const placed = (id: unknown) =>
        id === null ? null : place.get(id as number);
    return {
        ids: rows.map(({ id }) => id),
        same: {
            content: rows.map((row) => ({ ...row, id: null })),
            categories: db.all(sql`SELECT name, type, xtream_id, hidden
                FROM categories WHERE playlist_id = ${account} ORDER BY id`),
            favorites: db
                .all<Record<string, unknown>>(
                    sql`SELECT xtream_id, type, title,
                    poster_url, backdrop_url, tmdb_id, release_year,
                    identity_conflict, content_id FROM favorites
                    WHERE playlist_id = ${account} AND type = ${type}
                    ORDER BY xtream_id`
                )
                .map((row) => ({
                    ...row,
                    content_id: placed(row['content_id']),
                })),
            history: db
                .all<{ content_id: number; viewed_at: string }>(
                    sql`
                    SELECT r.content_id, r.viewed_at FROM recently_viewed r
                    JOIN content c ON c.id = r.content_id AND c.type = ${type}
                    WHERE r.playlist_id = ${account}
                    ORDER BY r.viewed_at, r.content_id`
                )
                .map((row) => [placed(row.content_id), row.viewed_at]),
            positions: db.all(sql`SELECT content_xtream_id, content_type,
                    series_xtream_id, position_seconds, updated_at
                FROM playback_positions WHERE playlist_id = ${account}
                ORDER BY content_type, content_xtream_id`),
            state: db
                .all<{ key: string; value: string }>(
                    sql`SELECT key, value
                    FROM app_state WHERE instr(key, ${`:${account}`}) > 0
                    ORDER BY key`
                )
                .map(({ key, value }) => [
                    key.replace(`:${account}`, ''),
                    value,
                ]),
        },
    };
}

/** What he does between two updates, the same on both. */
async function live(
    db: AppDatabase,
    { below, chance }: Dice,
    type: Type,
    round: number,
    ids: Readonly<Record<Account, readonly number[]>>
) {
    const total = ids.pc.length;
    const [starred, watched, resolved, begun] = [0, 0, 0, 0].map(() =>
        below(total)
    );
    const [stars, watches, begins] = [0.6, 0.6, 0.6].map((share) =>
        chance(share)
    );
    const viewedAt = new Date(Date.UTC(2026, 11, 1, 0, round)).toISOString();
    for (const account of ACCOUNTS) {
        if (stars) await addFavorite(db, ids[account][starred], account);
        if (watches)
            db.run(sql`INSERT INTO recently_viewed (content_id, playlist_id, viewed_at)
                VALUES (${ids[account][watched]}, ${account}, ${viewedAt})
                ON CONFLICT DO UPDATE SET viewed_at = excluded.viewed_at`);
        db.run(sql`UPDATE content SET tmdb_id = ${round}, release_year = 1990,
            original_title = 'Original', backdrop_url = 'https://tmdb.example.invalid/b'
            WHERE id = ${ids[account][resolved]}`);
        if (begins && type !== 'live')
            db.run(sql`INSERT INTO playback_positions (playlist_id,
                    content_xtream_id, content_type, series_xtream_id,
                    position_seconds, updated_at)
                SELECT ${account},
                    CASE type WHEN 'series' THEN 900000 + xtream_id ELSE xtream_id END,
                    CASE type WHEN 'series' THEN 'episode' ELSE 'vod' END,
                    CASE type WHEN 'series' THEN xtream_id END,
                    ${round}, ${viewedAt}
                FROM content WHERE id = ${ids[account][begun]}
                ON CONFLICT DO NOTHING`);
    }
}

/**
 * 4.13: the phone compares in the base what the PC compares in memory. Two
 * accounts get the same lists and the same clicks, one updated by each, from
 * the first import on: the same answers, the same rows, each with the id it
 * had, and the same favorites, history and positions.
 */
export async function same(db: AppDatabase) {
    const seen = { applied: 0, shrunk: 0, moved: 0, addedAndGone: 0 };
    for (const type of ['movie', 'series', 'live'] as const) {
        await db.delete(schema.playlists);
        await db.insert(schema.playlists).values(
            ACCOUNTS.map((id) => ({
                id,
                name: 'Account',
                type: 'xtream' as const,
            }))
        );
        const thrown = dice(Number(process.argv[4] ?? 20261223) + type.length);
        const { change, categories, streams } = provider(thrown, type);
        const twin = new Map<number, number>();
        for (let round = 0; round < ROUNDS; round++) {
            const what = `${type}, round ${round}`;
            if (round > 0) change();
            // Half a list now and then, taken or not.
            const list = thrown.chance(0.15)
                ? streams().slice(0, streams().length / 2)
                : streams();
            const options = { acceptShrunk: thrown.chance(0.3) };
            const lists = [
                type,
                categories(),
                list,
                undefined,
                options,
            ] as const;
            const pc = await onThePc(db, 'pc', ...lists);
            const phone = await onThePhone(db, 'phone', ...lists);
            assert.deepEqual(phone, pc, `${what}: the same answer`);
            if (pc.applied) seen.applied++;
            if (pc.skipped === 'shrunk') seen.shrunk++;
            if (pc.added > 0 && pc.removed > 0) seen.addedAndGone++;

            const [ofPc, ofPhone] = ACCOUNTS.map((id) => holds(db, id, type));
            assert.deepEqual(ofPhone.same, ofPc.same, `${what}: the same rows`);
            ofPc.ids.forEach((id, at) => {
                const known = twin.get(id);
                if (known !== undefined) {
                    assert.equal(ofPhone.ids[at], known, `${what}: its own id`);
                    seen.moved++;
                }
                twin.set(id, ofPhone.ids[at]);
            });
            await live(db, thrown, type, round, {
                pc: ofPc.ids,
                phone: ofPhone.ids,
            });
        }
    }
    const left = db.all(
        sql`SELECT name FROM sqlite_master WHERE name LIKE 'catalog_%'`
    );
    assert.deepEqual(left, [], 'nothing waits in the base once it is over');
    process.stderr.write(`4.13 ${JSON.stringify(seen)}\n`);
    assert.ok(seen.applied > 60 && seen.shrunk > 0 && seen.addedAndGone > 40);
}
