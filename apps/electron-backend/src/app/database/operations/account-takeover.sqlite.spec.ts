import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const EPISODE_TO_NUMBER = 1_000_000_000_000_000;

// Idea 159: what he has on one account goes on on another one, on SQLite.
it('takes over what is surely the same title, shows the rest, and leaves both what he did since and the other account as they are', () => {
    const moduleUrl = (path: string) =>
        pathToFileURL(resolve(process.cwd(), path)).href;
    const operation = (name: string) =>
        JSON.stringify(
            moduleUrl(
                `apps/electron-backend/src/app/database/operations/${name}.ts`
            )
        );
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/schema.ts'))});
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const { previewAccountTakeover, applyAccountTakeover } = await import(${operation('account-takeover.operations')});
        const { writeGoneTitles } = await import(${operation('xtream-gone-titles')});
        const { keepXtreamDetailAnswer } = await import(${operation('xtream-detail-answers.operations')});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        const db = drizzle(sqlite, { schema });
        const insert = (table, rows) => db.insert(table).values(rows).run();
        insert(schema.playlists, [
            { id: 'old', name: 'Synthetic Old', type: 'xtream' },
            { id: 'new', name: 'Synthetic New', type: 'xtream' },
        ]);
        const category = (id, playlistId, name, type) => ({ id, playlistId, xtreamId: id, name, type });
        insert(schema.categories, [
            category(1, 'old', 'Films', 'movies'),
            category(2, 'old', 'Series', 'series'),
            category(3, 'old', 'Channels', 'live'),
            category(4, 'old', 'Action', 'movies'),
            category(11, 'new', 'Films', 'movies'),
            category(12, 'new', 'Action', 'movies'),
            category(13, 'new', 'Series', 'series'),
            category(14, 'new', 'Channels', 'live'),
        ]);
        const row = (id, categoryId, type, xtreamId, title, tmdbId = null) => ({ id, categoryId, type, xtreamId, title, tmdbId });
        insert(schema.content, [
            row(1, 1, 'movie', 11, 'FR - Heat (1995)'),
            row(2, 1, 'movie', 12, 'FR - Dune (2021) [4K]'),
            row(3, 1, 'movie', 13, 'FR - Avatar (2009)'),
            row(4, 1, 'movie', 14, 'Vertigo'),
            row(5, 1, 'movie', 15, 'FR - Nulle Part (2001)'),
            row(6, 1, 'movie', 16, 'FR - Alien (1979)'),
            row(7, 1, 'movie', 17, 'FR - Le Titre (2010)', 777),
            row(8, 3, 'live', 18, 'FR - TF1 HD'),
            row(9, 2, 'series', 11, 'FR - Lost'), // the number of a film too
            row(10, 2, 'series', 78, 'FR - Dark'),
            row(11, 4, 'movie', 11, 'FR - Heat (1995)'), // listed twice, watched from both
            row(12, 1, 'movie', 20, 'FR - Jamais Vu (2000)'), // nothing of his
            row(14, 1, 'movie', 22, 'Rio', 888),
            row(13, 1, 'movie', 21, 'FR - Neuf (2024)'), // was « Vieux » before
            row(101, 11, 'movie', 501, 'FR - Heat (1995)'),
            row(102, 12, 'movie', 501, 'FR - Heat (1995)'), // listed twice
            row(103, 11, 'movie', 502, 'FR| Dune 2021'),
            row(104, 11, 'movie', 503, 'EN - Avatar (2009)'),
            row(105, 11, 'movie', 504, 'Vertigo'),
            row(106, 11, 'movie', 506, 'FR - Alien (1979)'),
            row(107, 12, 'movie', 507, 'FR - Alien (1979)'),
            row(108, 11, 'movie', 508, 'FR - Autre Nom (2010)', 777),
            row(109, 14, 'live', 601, 'FR - TF1 HD'),
            row(110, 13, 'series', 701, 'FR - Lost'),
            row(111, 13, 'series', 702, 'FR - Dark'),
            row(112, 11, 'movie', 520, 'FR - Jamais Vu (2000)'),
            row(114, 11, 'movie', 530, 'FR - Vieux (1990)'),
            row(115, 11, 'movie', 531, 'FR - Neuf (2024)'),
            row(116, 11, 'movie', 532, 'FR - Alien (2003)'), // another film
            row(117, 11, 'movie', 533, 'Rio', 888),
        ]);
        // Read by slices of 5000: one of his is in the second.
        sqlite.exec("WITH RECURSIVE n(i) AS (SELECT 1000 UNION ALL SELECT i + 1 FROM n WHERE i < 6000) INSERT INTO content (id, category_id, type, xtream_id, title) SELECT i, 11, 'movie', 10000 + i, 'FR - Autre ' || i || ' (2000)' FROM n");
        insert(schema.content, [row(7000, 11, 'movie', 519, 'FR - Parti (2015)')]);
        const favorite = (contentId, type, xtreamId, title, position, over) => ({
            playlistId: 'old', contentId, type, xtreamId, title, position, addedAt: '2026-01-0' + position + ' 10:00:00', ...over,
        });
        insert(schema.favorites, [
            favorite(1, 'movie', 11, 'FR - Heat (1995)', 3),
            favorite(4, 'movie', 14, 'Vertigo', 4),
            favorite(5, 'movie', 15, 'FR - Nulle Part (2001)', 5),
            favorite(8, 'live', 18, 'FR - TF1 HD', 6),
            favorite(9, 'series', 11, 'FR - Lost', 7),
            favorite(null, 'movie', 21, 'FR - Vieux (1990)', 8, { identityConflict: true }),
        ]);
        const viewed = (playlistId, contentId, day) => ({ playlistId, contentId, viewedAt: '2026-12-' + day + ' 10:00:00' });
        insert(schema.recentlyViewed, [
            viewed('old', 1, '03'), viewed('old', 2, '01'), viewed('old', 6, '02'),
            viewed('old', 11, '01'), viewed('old', 14, '04'),
            viewed('new', 103, '10'), // since, on the new one
        ]);
        const position = (playlistId, contentXtreamId, positionSeconds, day, episode) => ({
            playlistId, contentXtreamId, positionSeconds, durationSeconds: 3000, updatedAt: '2026-12-' + day + ' 10:00:00',
            contentType: episode ? 'episode' : 'vod', ...episode,
        });
        const episode = (seriesXtreamId, seasonNumber, episodeNumber) => ({ seriesXtreamId, seasonNumber, episodeNumber });
        insert(schema.playbackPositions, [
            position('old', 11, 1200, '03'),
            position('old', 13, 300, '03'),
            position('old', 17, 700, '03'),
            position('old', 21, 2100, '03'),
            position('old', 900, 90, '03', episode(11, 1, 1)),
            position('old', 901, 91, '05', episode(11, 1, 2)),
            position('old', 910, 95, '03', episode(78, 1, 1)),
            position('old', 920, 96, '03', episode(78, null, null)), // of no known episode
            position('new', 508, 999, '20'), // since, on the new one
            position('new', 9902, 5, '04', episode(701, 1, 2)), // before
        ]);
        writeGoneTitles(db, 'old', [{ type: 'movie', xtreamId: 19, title: 'FR - Parti (2015)', viewedAt: '2026-11-01 10:00:00' }]);
        // This series was opened on the new account: its episodes are known.
        await keepXtreamDetailAnswer(db, {
            playlistId: 'new', kind: 'series', itemId: '702',
            answer: JSON.stringify({ episodes: { 1: [{ id: 8001, season: 1, episode_num: 1 }] } }),
        });

        const all = (sql, playlistId) => sqlite.prepare(sql).all(playlistId);
        const has = (playlistId) => ({
            favorites: all('SELECT type, xtream_id AS xtreamId, content_id AS contentId, title, position, added_at AS addedAt FROM favorites WHERE playlist_id = ? ORDER BY position', playlistId),
            viewed: all('SELECT content_id AS contentId, viewed_at AS viewedAt FROM recently_viewed WHERE playlist_id = ? ORDER BY content_id', playlistId),
            positions: all('SELECT content_type AS type, content_xtream_id AS xtreamId, series_xtream_id AS series, season_number AS season, episode_number AS episode, position_seconds AS seconds, updated_at AS updatedAt FROM playback_positions WHERE playlist_id = ? ORDER BY content_type, content_xtream_id', playlistId),
        });
        const oldBefore = has('old');
        let checkpoints = 0;
        const preview = await previewAccountTakeover(db, 'old', 'new', { checkpoint: () => { checkpoints += 1; } });
        const untouched = has('new');
        const choices = [
            { type: 'movie', from: 14, to: 504 },
            { type: 'movie', from: 16, to: 520 }, // never offered for this one
        ];
        await applyAccountTakeover(db, 'old', 'new', choices);
        const taken = has('new');
        await applyAccountTakeover(db, 'old', 'new', choices);
        console.log(JSON.stringify({
            preview, checkpoints, untouched, taken,
            again: has('new'),
            oldBefore, oldAfter: has('old'),
            itself: await previewAccountTakeover(db, 'old', 'old'),
        }));
        sqlite.close();
    `;
    const seen = JSON.parse(
        execFileSync(
            createRequire(__filename)('electron'),
            ['--import', 'tsx', '--eval', script],
            {
                cwd: process.cwd(),
                encoding: 'utf8',
                env: {
                    ...process.env,
                    ELECTRON_RUN_AS_NODE: '1',
                    TSX_TSCONFIG_PATH: resolve(
                        process.cwd(),
                        'tsconfig.base.json'
                    ),
                },
            }
        )
    );
    const { preview, untouched, taken } = seen;
    const names = (titles: { type: string; title: string }[]) =>
        titles.map(({ type, title }) => `${type} ${title}`).sort();

    // Its whole name, with its year or TMDB's number; its name, year and
    // language, however written; TMDB's number; a channel or a series by its
    // name; one the provider took out.
    expect(names(preview.found)).toEqual([
        'live FR - TF1 HD',
        'movie FR - Dune (2021) [4K]',
        'movie FR - Heat (1995)',
        'movie FR - Le Titre (2010)',
        'movie FR - Parti (2015)',
        'movie FR - Vieux (1990)',
        'movie Rio',
        'series FR - Dark',
        'series FR - Lost',
    ]);
    // A film without its year, one listed under two numbers, one in another
    // language: he chooses.
    const offered = Object.fromEntries(
        preview.doubtful.map(
            (doubt: {
                title: string;
                candidates: { xtreamId: number; category: string }[];
            }) => [
                doubt.title,
                doubt.candidates.map(
                    ({ xtreamId, category }) => `${xtreamId} ${category}`
                ),
            ]
        )
    );
    expect(offered).toEqual({
        Vertigo: ['504 Films'],
        'FR - Alien (1979)': ['506 Films', '507 Action'],
        'FR - Avatar (2009)': ['503 Films'],
    });
    expect(names(preview.missing)).toEqual(['movie FR - Nulle Part (2001)']);
    // The worker answers the page in between; a look writes nothing.
    expect(seen.checkpoints).toBe(2);
    expect(untouched.favorites).toEqual([]);
    expect(untouched.positions).toHaveLength(2);

    // At the same place in his list, under the new account's own rows.
    expect(taken.favorites).toEqual(
        [
            ['movie', 501, 101, 'FR - Heat (1995)', 3],
            ['movie', 504, 105, 'Vertigo', 4],
            ['live', 601, 109, 'FR - TF1 HD', 6],
            ['series', 701, 110, 'FR - Lost', 7],
            ['movie', 530, 114, 'FR - Vieux (1990)', 8],
        ].map(([type, xtreamId, contentId, title, position]) => ({
            type,
            xtreamId,
            contentId,
            title,
            position,
            addedAt: `2026-01-0${position} 10:00:00`,
        }))
    );
    // « Dune », watched on the new account since, keeps its later date.
    expect(taken.viewed).toEqual([
        { contentId: 101, viewedAt: '2026-12-03 10:00:00' },
        { contentId: 103, viewedAt: '2026-12-10 10:00:00' },
        { contentId: 117, viewedAt: '2026-12-04 10:00:00' },
        { contentId: 7000, viewedAt: '2026-11-01 10:00:00' },
    ]);
    // An episode waits under a number of its own until the sheet says it
    // (« Dark »'s did); one begun here before keeps its own. Nothing of a
    // number that named two films.
    const at = (day: string) => `2026-12-${day} 10:00:00`;
    expect(taken.positions).toEqual([
        {
            type: 'episode',
            xtreamId: 8001,
            series: 702,
            season: 1,
            episode: 1,
            seconds: 95,
            updatedAt: at('03'),
        },
        {
            type: 'episode',
            xtreamId: 9902,
            series: 701,
            season: 1,
            episode: 2,
            seconds: 91,
            updatedAt: at('05'),
        },
        {
            type: 'episode',
            xtreamId: EPISODE_TO_NUMBER + 900,
            series: 701,
            season: 1,
            episode: 1,
            seconds: 90,
            updatedAt: at('03'),
        },
        ...[
            [501, 1200, '03'],
            [508, 999, '20'],
        ].map(([xtreamId, seconds, day]) => ({
            type: 'vod',
            xtreamId,
            series: null,
            season: null,
            episode: null,
            seconds,
            updatedAt: at(day as string),
        })),
    ]);

    // Played twice, nothing more; the other account is only read.
    expect(seen.again).toEqual(taken);
    expect(seen.oldAfter).toEqual(seen.oldBefore);
    expect(seen.itself).toEqual({ found: [], doubtful: [], missing: [] });
});
