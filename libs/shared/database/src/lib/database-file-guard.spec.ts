import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    isDatabaseDamageError,
    isTransientDatabaseError,
    restoreSetAsideDatabase,
    setAsideDatabase,
    setAsideFolderName,
    type SetAsideFileSystem,
} from './database-file-guard';

/** 4-24 (idea 32): a base that cannot be used is set aside, never lost. */
describe('database file guard', () => {
    let dir: string;
    let base: string;
    const when = new Date(2026, 11, 16, 0, 14, 5);

    beforeEach(() => {
        dir = fs.mkdtempSync(join(tmpdir(), 'aurora-guard-'));
        base = join(dir, 'iptvnator.db');
        fs.writeFileSync(base, 'base');
        fs.writeFileSync(`${base}-wal`, 'wal');
        fs.writeFileSync(`${base}-shm`, 'shm');
    });

    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    it('names the folder by its reason and second', () => {
        expect(setAsideFolderName('base-illisible', when)).toBe(
            'base-illisible-2026-12-16_00-14-05'
        );
    });

    it('moves the base and its journal files under their own names', () => {
        const folder = setAsideDatabase(base, 'unreadable', when);

        expect(folder).toBe(join(dir, 'base-illisible-2026-12-16_00-14-05'));
        expect(fs.readdirSync(folder as string).sort()).toEqual([
            'iptvnator.db',
            'iptvnator.db-shm',
            'iptvnator.db-wal',
        ]);
        expect(
            fs.readFileSync(join(folder as string, 'iptvnator.db-wal'), 'utf8')
        ).toBe('wal');
        expect(fs.existsSync(base)).toBe(false);
        expect(fs.existsSync(`${base}-wal`)).toBe(false);
        expect(fs.existsSync(`${base}-shm`)).toBe(false);
    });

    it('never overwrites an earlier set-aside of the same second', () => {
        const first = setAsideDatabase(base, 'migration-failed', when);
        fs.writeFileSync(base, 'second base');

        const second = setAsideDatabase(base, 'migration-failed', when);

        expect(second).toBe(`${first}-2`);
        expect(
            fs.readFileSync(join(first as string, 'iptvnator.db'), 'utf8')
        ).toBe('base');
        expect(
            fs.readFileSync(join(second as string, 'iptvnator.db'), 'utf8')
        ).toBe('second base');
    });

    it('copies, then removes, a file the system will not rename', () => {
        const io = fileSystem({ refuseRename: true });

        const folder = setAsideDatabase(base, 'unreadable', when, io);

        expect(
            fs.readFileSync(join(folder as string, 'iptvnator.db'), 'utf8')
        ).toBe('base');
        expect(fs.existsSync(base)).toBe(false);
    });

    it('puts every moved file back when one will not leave, and keeps no folder', () => {
        const io = fileSystem({ stuck: `${base}-wal` });

        const folder = setAsideDatabase(base, 'unreadable', when, io);

        expect(folder).toBeNull();
        expect(fs.readFileSync(base, 'utf8')).toBe('base');
        expect(fs.readFileSync(`${base}-wal`, 'utf8')).toBe('wal');
        expect(fs.readFileSync(`${base}-shm`, 'utf8')).toBe('shm');
        expect(fs.readdirSync(dir).sort()).toEqual([
            'iptvnator.db',
            'iptvnator.db-shm',
            'iptvnator.db-wal',
        ]);
    });

    it('brings a set-aside base back as it was', () => {
        const folder = setAsideDatabase(
            base,
            'migration-failed',
            when
        ) as string;
        fs.writeFileSync(base, 'fresh');
        fs.rmSync(base);

        expect(restoreSetAsideDatabase(folder, base)).toBe(true);
        expect(fs.readFileSync(base, 'utf8')).toBe('base');
        expect(fs.readFileSync(`${base}-wal`, 'utf8')).toBe('wal');
        expect(fs.existsSync(folder)).toBe(false);
    });

    it('calls a base damaged only when SQLite says so', () => {
        const error = (code: string) =>
            Object.assign(new Error(code), { code });

        expect(isDatabaseDamageError(error('SQLITE_NOTADB'))).toBe(true);
        expect(isDatabaseDamageError(error('SQLITE_CORRUPT'))).toBe(true);
        expect(isDatabaseDamageError(error('SQLITE_CORRUPT_INDEX'))).toBe(true);
        expect(isDatabaseDamageError(new Error('file is not a database'))).toBe(
            true
        );
        expect(isDatabaseDamageError(error('SQLITE_BUSY'))).toBe(false);
        expect(isDatabaseDamageError(error('SQLITE_CANTOPEN'))).toBe(false);
        expect(isDatabaseDamageError(new Error('no such column: x'))).toBe(
            false
        );
    });

    it('never sets aside a busy, locked, full or read-only base', () => {
        const error = (code: string) =>
            Object.assign(new Error(code), { code });

        for (const code of [
            'SQLITE_BUSY',
            'SQLITE_BUSY_SNAPSHOT',
            'SQLITE_LOCKED',
            'SQLITE_IOERR_READ',
            'SQLITE_FULL',
            'SQLITE_CANTOPEN',
            'SQLITE_READONLY',
            'SQLITE_PERM',
        ]) {
            expect(isTransientDatabaseError(error(code))).toBe(true);
        }
        expect(isTransientDatabaseError(error('SQLITE_ERROR'))).toBe(false);
        expect(isTransientDatabaseError(error('SQLITE_CONSTRAINT'))).toBe(
            false
        );
        expect(isTransientDatabaseError(new TypeError('x'))).toBe(false);
        // Its text alone, from another thread or from the phone's app (4.17).
        for (const [text, passes] of [
            ['Error code: 13, message: database or disk is full', true],
            ['database is locked', true],
            ['disk I/O error', true],
            ['UNIQUE constraint failed: content.category_id', false],
            ['database disk image is malformed', false],
        ] as const) {
            expect(isTransientDatabaseError(new Error(text))).toBe(passes);
        }
    });
});

/** The real file system, with a refused rename, or one file stuck in place. */
function fileSystem(options: {
    refuseRename?: boolean;
    stuck?: string;
}): SetAsideFileSystem {
    const refuse = (path: string) => {
        throw Object.assign(new Error(`EBUSY: ${path}`), { code: 'EBUSY' });
    };
    return {
        existsSync: fs.existsSync,
        mkdirSync: fs.mkdirSync,
        rmdirSync: fs.rmdirSync,
        renameSync: (from, to) =>
            options.refuseRename || from === options.stuck
                ? refuse(from)
                : fs.renameSync(from, to),
        copyFileSync: (from, to) =>
            from === options.stuck ? refuse(from) : fs.copyFileSync(from, to),
        rmSync: (path, rmOptions) => fs.rmSync(path, rmOptions),
    };
}
