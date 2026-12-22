import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const moduleUrl = (path: string) =>
    pathToFileURL(resolve(process.cwd(), path)).href;

/**
 * The worker's real SQLite (better-sqlite3 built for Electron), the schema
 * and the « Seulement le français » functions of the app, as the other
 * sqlite specs of the French-names pass build them.
 */
function onWorkerDatabase(body: string): Record<string, unknown> {
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const filter = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/content-language-filter.ts'))});
        const sources = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/tmdb-card-sheet-source.operations.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        filter.registerContentLanguageFunctions(sqlite);
        const db = drizzle(sqlite, { schema });
        ${body}
        sqlite.close();
    `;
    return JSON.parse(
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
}

describe('the source of a shown film’s provider sheet (C204 c)', () => {
    let out: Record<string, unknown>;

    beforeAll(() => {
        out = onWorkerDatabase(`
        db.insert(schema.playlists).values([
            { id: 'synthetic-a', name: 'Synthetic A', type: 'xtream', serverUrl: 'http://a.example', username: 'user-a', password: 'pass-a', userAgent: ' Synthetic/1.0 ' },
            { id: 'synthetic-b', name: 'Synthetic B', type: 'xtream', serverUrl: 'http://b.example', username: 'user-b', password: 'pass-b' },
            { id: 'synthetic-off', name: 'Synthetic Series Only', type: 'xtream', serverUrl: 'http://off.example', username: 'user-o', password: 'pass-o', payload: JSON.stringify({ xtreamContentTypes: ['series'] }) },
            { id: 'synthetic-nopass', name: 'Synthetic No Password', type: 'xtream', serverUrl: 'http://np.example', username: 'user-n', password: '  ' },
        ]).run();
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'synthetic-a', xtreamId: 101, name: 'VOD | Action', type: 'movies' },
            { id: 2, playlistId: 'synthetic-b', xtreamId: 201, name: 'VOD | Films', type: 'movies' },
            { id: 3, playlistId: 'synthetic-a', xtreamId: 102, name: 'VOD | Cachée', type: 'movies', hidden: true },
            { id: 4, playlistId: 'synthetic-off', xtreamId: 301, name: 'VOD | Coupée', type: 'movies' },
            { id: 5, playlistId: 'synthetic-nopass', xtreamId: 401, name: 'VOD | Sans mot de passe', type: 'movies' },
            { id: 6, playlistId: 'synthetic-a', xtreamId: 103, name: 'SERIES | Drame', type: 'series' },
        ]).run();
        db.insert(schema.content).values([
            // Two accounts, added at the same time: one row, always the same.
            { id: 11, categoryId: 2, xtreamId: 12, title: 'FR - The Odyssey (2026)', type: 'movie', added: '1700000010' },
            { id: 12, categoryId: 1, xtreamId: 11, title: 'FR - The Odyssey (2026)', type: 'movie', added: '1700000010' },
            // The newest shown copy (account B: only the date puts it
            // before A's older one); newer ones hidden, or switched off.
            { id: 13, categoryId: 2, xtreamId: 13, title: 'FR - Dune (2021)', type: 'movie', added: '1700000025' },
            { id: 14, categoryId: 1, xtreamId: 14, title: 'FR - Dune (2021)', type: 'movie', added: '1700000020' },
            { id: 15, categoryId: 3, xtreamId: 15, title: 'FR - Dune (2021)', type: 'movie', added: '1700000030' },
            { id: 16, categoryId: 4, xtreamId: 16, title: 'FR - Dune (2021)', type: 'movie', added: '1700000040' },
            { id: 17, categoryId: 5, xtreamId: 17, title: 'FR - Dune (2021)', type: 'movie', added: '1700000050' },
            { id: 21, categoryId: 3, xtreamId: 21, title: 'FR - Hidden (2024)', type: 'movie', added: '1700000001' },
            { id: 22, categoryId: 4, xtreamId: 22, title: 'FR - Off (2024)', type: 'movie', added: '1700000001' },
            { id: 23, categoryId: 5, xtreamId: 23, title: 'FR - No Password (2024)', type: 'movie', added: '1700000001' },
            { id: 24, categoryId: 1, xtreamId: 24, title: 'NL - Spookhuis (2018)', type: 'movie', added: '1700000001' },
            { id: 25, categoryId: 6, xtreamId: 25, title: 'The Ark', type: 'series', added: '1700000001' },
        ]).run();
        const ask = (title) => sources.getTmdbCardSheetSource(db, title);
        const out = {};
        out.odyssey = await ask('FR - The Odyssey (2026)');
        out.odysseyAgain = await ask('FR - The Odyssey (2026)');
        out.dune = await ask('FR - Dune (2021)');
        out.hidden = await ask('FR - Hidden (2024)');
        out.off = await ask('FR - Off (2024)');
        out.noPassword = await ask('FR - No Password (2024)');
        out.series = await ask('The Ark');
        out.empty = await ask('');
        out.unknown = await ask('FR - Nowhere (2020)');
        out.dutch = await ask('NL - Spookhuis (2018)');
        filter.setFrenchContentOnlyFilter(true);
        out.dutchFrenchOnly = await ask('NL - Spookhuis (2018)');
        out.odysseyFrenchOnly = await ask('FR - The Odyssey (2026)');
        filter.setFrenchContentOnlyFilter(false);
        console.log(JSON.stringify(out));
    `);
    });

    it('gives the account and the number of the newest shown row', () => {
        expect(out['dune']).toEqual({
            serverUrl: 'http://b.example',
            username: 'user-b',
            password: 'pass-b',
            userAgent: null,
            xtreamId: 13,
        });
    });

    it('gives one row of a title two accounts show, the same at each asking, its user agent trimmed', () => {
        expect(out['odyssey']).toEqual({
            serverUrl: 'http://a.example',
            username: 'user-a',
            password: 'pass-a',
            userAgent: 'Synthetic/1.0',
            xtreamId: 11,
        });
        expect(out['odysseyAgain']).toEqual(out['odyssey']);
    });

    it('reads no row of a hidden category, of a catalog whose films are off, of an account without its password', () => {
        expect(out['hidden']).toBeNull();
        expect(out['off']).toBeNull();
        expect(out['noPassword']).toBeNull();
    });

    it('reads no series, no empty title, no title the app does not have', () => {
        expect(out['series']).toBeNull();
        expect(out['empty']).toBeNull();
        expect(out['unknown']).toBeNull();
    });

    it('follows « Seulement le français » as Films reads it', () => {
        expect(out['dutch']).toMatchObject({ xtreamId: 24 });
        expect(out['dutchFrenchOnly']).toBeNull();
        expect(out['odysseyFrenchOnly']).toMatchObject({ xtreamId: 11 });
    });
});
