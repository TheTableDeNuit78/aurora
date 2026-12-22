import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * 3R-FIREBASE-TOUT-PETIT: the window's settings kept in the base, one row per
 * setting, for the backup. Run on SQLite with the app's own tables, as the
 * app runs it (better-sqlite3 is built for Electron), like
 * `backup-items.spec.ts`.
 */
function runOnSqlite<T>(body: string): T {
    const url = (file: string) =>
        JSON.stringify(pathToFileURL(resolve(__dirname, file)).href);
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { __databaseConnectionTestHooks: hooks } = await import(${url('connection.ts')});
        const settings = await import(${url('backup-settings.ts')});
        console.log = () => undefined;
        console.warn = () => undefined;
        const open = () => {
            const sqlite = new Database(':memory:');
            for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements, ...hooks.indexMigrationStatements]) {
                try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
            }
            return sqlite;
        };
        const rows = (sqlite) => Object.fromEntries(
            sqlite.prepare("SELECT key, value FROM app_state WHERE key LIKE 'aurora:settings:%' ORDER BY key").all().map((r) => [r.key, r.value])
        );
        const out = {};
        ${body}
        process.stdout.write(JSON.stringify(out));
    `;
    return JSON.parse(
        execFileSync(
            createRequire(__filename)('electron') as string,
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

interface Out {
    hadBefore: boolean;
    firstChanged: number;
    firstRows: Record<string, string>;
    hasAfter: boolean;
    sameChanged: number;
    oneChanged: number;
    oneRows: Record<string, string>;
    goneChanged: number;
    goneRows: Record<string, string>;
    read: Record<string, unknown>;
    nothing: number[];
    otherStateKept: string | null;
}

const BODY = `
    const sqlite = open();
    sqlite.prepare("INSERT INTO app_state (key, value) VALUES ('aurora:heard-french:p1', '{}')").run();
    out.hadBefore = settings.hasMirroredAppSettings(sqlite);
    const first = {
        theme: 'dark',
        language: 'fr',
        epgUrl: ['http://epg.test/a.xml'],
        tmdb: { apiKey: 'k-123', language: 'fr-FR' },
        mpvPlayerPath: 'C:/mpv/mpv.exe',
        vlcPlayerPath: 'C:/vlc/vlc.exe',
        downloadFolder: 'D:/films',
        notJson: () => 1,
        missing: undefined,
        'bad key': true,
    };
    out.firstChanged = settings.mirrorAppSettings(sqlite, first);
    out.firstRows = rows(sqlite);
    out.hasAfter = settings.hasMirroredAppSettings(sqlite);
    out.sameChanged = settings.mirrorAppSettings(sqlite, first);
    out.oneChanged = settings.mirrorAppSettings(sqlite, { ...first, theme: 'light' });
    out.oneRows = rows(sqlite);
    out.goneChanged = settings.mirrorAppSettings(sqlite, { theme: 'light', language: 'fr', epgUrl: ['http://epg.test/a.xml'] });
    out.goneRows = rows(sqlite);
    sqlite.prepare("INSERT INTO app_state (key, value) VALUES ('aurora:settings:app.broken', '{nope')").run();
    sqlite.prepare("INSERT INTO app_state (key, value) VALUES ('aurora:settings:app.mpvPlayerPath', '\\"C:/x\\"')").run();
    out.read = settings.readMirroredAppSettings(sqlite);
    out.nothing = [settings.mirrorAppSettings(sqlite, null), settings.mirrorAppSettings(sqlite, {}), settings.mirrorAppSettings(sqlite, 'x')];
    out.otherStateKept = sqlite.prepare("SELECT value FROM app_state WHERE key = 'aurora:heard-french:p1'").get()?.value ?? null;
`;

describe('backup-settings (3R-FIREBASE-TOUT-PETIT)', () => {
    let out: Out;
    beforeAll(() => {
        out = runOnSqlite<Out>(BODY);
    }, 60_000);

    it('keeps one row per setting, as JSON, and never this PC’s own paths', () => {
        expect(out.hadBefore).toBe(false);
        expect(out.firstChanged).toBe(4);
        expect(out.firstRows).toEqual({
            'aurora:settings:app.epgUrl': '["http://epg.test/a.xml"]',
            'aurora:settings:app.language': '"fr"',
            'aurora:settings:app.theme': '"dark"',
            'aurora:settings:app.tmdb': '{"apiKey":"k-123","language":"fr-FR"}',
        });
        expect(out.hasAfter).toBe(true);
    });

    it('touches only the settings that changed', () => {
        expect(out.sameChanged).toBe(0);
        expect(out.oneChanged).toBe(1);
        expect(out.oneRows['aurora:settings:app.theme']).toBe('"light"');
        expect(out.oneRows['aurora:settings:app.language']).toBe('"fr"');
    });

    it('removes a setting the window no longer has', () => {
        expect(out.goneChanged).toBe(1);
        expect(Object.keys(out.goneRows)).toEqual([
            'aurora:settings:app.epgUrl',
            'aurora:settings:app.language',
            'aurora:settings:app.theme',
        ]);
    });

    it('reads them back, without an unreadable row or a PC path', () => {
        expect(out.read).toEqual({
            theme: 'light',
            language: 'fr',
            epgUrl: ['http://epg.test/a.xml'],
        });
    });

    it('does nothing for no settings, and leaves the other app_state rows alone', () => {
        expect(out.nothing).toEqual([0, 0, 0]);
        expect(out.otherStateKept).toBe('{}');
    });
});

interface AtStartOut {
    taken: Record<string, unknown>;
    takenRows: Record<string, string>;
    same: Record<string, unknown>;
    fresh: Record<string, unknown>;
    freshRows: Record<string, string>;
    otherType: Record<string, unknown>;
    otherTypeRows: Record<string, string>;
    nothing: Record<string, unknown>[];
}

const AT_START = `
    // The other PC turned « Français seul » off while this window was closed.
    const sqlite = open();
    settings.mirrorAppSettings(sqlite, { theme: 'light', showFrenchContentOnly: true });
    sqlite.prepare("UPDATE app_state SET value = 'false' WHERE key = 'aurora:settings:app.showFrenchContentOnly'").run();
    out.taken = settings.mirrorAppSettingsAtStart(sqlite, { theme: 'dark', language: 'fr', showFrenchContentOnly: true });
    out.takenRows = rows(sqlite);
    out.same = settings.mirrorAppSettingsAtStart(sqlite, { theme: 'dark', language: 'fr', showFrenchContentOnly: false });

    // Never kept yet: the window's own goes in.
    const fresh = open();
    out.fresh = settings.mirrorAppSettingsAtStart(fresh, { theme: 'dark', showFrenchContentOnly: true });
    out.freshRows = rows(fresh);

    // A value of another type is not taken.
    const other = open();
    other.prepare("INSERT INTO app_state (key, value) VALUES ('aurora:settings:app.showFrenchContentOnly', '\\"no\\"')").run();
    out.otherType = settings.mirrorAppSettingsAtStart(other, { showFrenchContentOnly: true });
    out.otherTypeRows = rows(other);

    const empty = open();
    out.nothing = [settings.mirrorAppSettingsAtStart(empty, null), settings.mirrorAppSettingsAtStart(empty, 'x')];
`;

describe('backup-settings at the window start (C426 B)', () => {
    let out: AtStartOut;
    beforeAll(() => {
        out = runOnSqlite<AtStartOut>(AT_START);
    }, 60_000);

    it('takes « Français seul » the base read back from the other PC, keeps the window’s other settings', () => {
        expect(out.taken).toEqual({ showFrenchContentOnly: false });
        expect(out.takenRows).toEqual({
            'aurora:settings:app.language': '"fr"',
            'aurora:settings:app.showFrenchContentOnly': 'false',
            'aurora:settings:app.theme': '"dark"',
        });
        expect(out.same).toEqual({});
    });

    it('takes nothing when the base has none, or one of another type', () => {
        expect(out.fresh).toEqual({});
        expect(out.freshRows).toEqual({
            'aurora:settings:app.showFrenchContentOnly': 'true',
            'aurora:settings:app.theme': '"dark"',
        });
        expect(out.otherType).toEqual({});
        expect(out.otherTypeRows).toEqual({
            'aurora:settings:app.showFrenchContentOnly': 'true',
        });
        expect(out.nothing).toEqual([{}, {}]);
    });
});
