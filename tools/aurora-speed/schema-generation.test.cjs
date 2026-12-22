// node --test tools/aurora-speed/schema-generation.test.cjs (window 2, 21 Dec 2026) — schema-generation.cjs: the generation of a
// profile's base, read from its SQLite header, or through SQLite when a -wal holds a newer page 1 (3R-VERROUS-MIGRATION-MESUREE-SANS-ALERTE-F2).
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { DatabaseSync } = require('node:sqlite');
const { generationOf } = require('./schema-generation.cjs');

function profil() {
    const t = fs.mkdtempSync(path.join(os.tmpdir(), 'schema-gen-test-'));
    fs.mkdirSync(path.join(t, 'databases'));
    return { t, base: path.join(t, 'databases', 'iptvnator.db') };
}

test('a closed base: its user_version, from the header', () => {
    const { t, base } = profil();
    try {
        const db = new DatabaseSync(base);
        db.exec('CREATE TABLE x (a); PRAGMA user_version = 3;');
        db.close();
        assert.equal(generationOf(t), 3);
        const p = spawnSync(
            process.execPath,
            [path.join(__dirname, 'schema-generation.cjs'), t],
            { encoding: 'utf8' }
        );
        assert.equal(p.status, 0, p.stderr);
        assert.equal(p.stdout.trim(), '3');
    } finally {
        fs.rmSync(t, { recursive: true, force: true });
    }
});

test('a -wal that holds the newer page 1: read through SQLite, not the stale header', () => {
    const { t, base } = profil();
    const db = new DatabaseSync(base);
    try {
        db.exec(
            'PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE x (a);'
        );
        db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
        db.exec('PRAGMA user_version = 5;');
        // The file's header still says 0: the raise sits in the -wal, as when an exe is killed before its checkpoint.
        const head = Buffer.alloc(100);
        const fd = fs.openSync(base, 'r');
        fs.readSync(fd, head, 0, 100, 0);
        fs.closeSync(fd);
        assert.equal(
            head.readUInt32BE(60),
            0,
            'the header is stale (else this test proves nothing)'
        );
        assert.ok(fs.statSync(`${base}-wal`).size > 32);
        assert.equal(generationOf(t), 5);
        // The profile itself is left as it was: no -shm or copy written beside it by the reader.
        assert.deepEqual(fs.readdirSync(path.join(t, 'databases')).sort(), [
            'iptvnator.db',
            'iptvnator.db-shm',
            'iptvnator.db-wal',
        ]);
    } finally {
        db.close();
        fs.rmSync(t, { recursive: true, force: true });
    }
});

test('no base, or a file that is not SQLite: null (nothing judged)', () => {
    const { t, base } = profil();
    try {
        assert.equal(generationOf(t), null);
        fs.writeFileSync(base, Buffer.alloc(4096, 5));
        assert.equal(generationOf(t), null);
        const p = spawnSync(
            process.execPath,
            [path.join(__dirname, 'schema-generation.cjs'), t],
            { encoding: 'utf8' }
        );
        assert.equal(p.stdout.trim(), 'null');
        const q = spawnSync(
            process.execPath,
            [path.join(__dirname, 'schema-generation.cjs')],
            { encoding: 'utf8' }
        );
        assert.equal(q.status, 2);
    } finally {
        fs.rmSync(t, { recursive: true, force: true });
    }
});
