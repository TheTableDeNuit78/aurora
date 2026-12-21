// node --test tools/aurora-speed/mirror-profile.test.cjs (window 5, 27 Nov 2026) — mirror-profile.cjs, run as pass.sh runs it, on a
// stand-in profile: after the mirror, dest has the same files and folders as the source, each with the same size and the same sha256,
// nothing more (the SQLite -wal/-shm, a pass's cache entries), whatever the dates. MIRROR_PROFILE_CJS may point at another version
// of the script (to see a wrong one fail).
'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const SCRIPT =
    process.env.MIRROR_PROFILE_CJS ||
    path.join(__dirname, 'mirror-profile.cjs');
const MiB = 1 << 20;

// The whole tree, read on its own (not through the script): every folder, and every file with its size and sha256.
function snapshot(root) {
    const out = {};
    const stack = [''];
    while (stack.length) {
        const rel = stack.pop();
        for (const e of fs.readdirSync(path.join(root, rel), {
            withFileTypes: true,
        })) {
            const r = rel ? `${rel}/${e.name}` : e.name;
            if (e.isDirectory()) {
                out[`${r}/`] = 'folder';
                stack.push(r);
            } else {
                const buf = fs.readFileSync(path.join(root, r));
                out[r] =
                    `${buf.length} ${crypto.createHash('sha256').update(buf).digest('hex')}`;
            }
        }
    }
    return out;
}

function run(src, dst) {
    const p = spawnSync(process.execPath, [SCRIPT, src, dst], {
        encoding: 'utf8',
    });
    assert.equal(p.status, 0, `mirror-profile: code ${p.status}\n${p.stderr}`);
    return JSON.parse(p.stdout.trim().split('\n').pop());
}

function write(root, rel, content) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content);
}

// A small profile: a database over several blocks, its folders, an empty folder, small files.
function makeSource(root) {
    const db = Buffer.alloc(3 * MiB + 1234);
    for (let i = 0; i < db.length; i++) db[i] = (i * 7) & 0xff;
    write(root, 'databases/iptvnator.db', db);
    write(root, 'config/config.json', '{"a":1}');
    write(root, 'user-data/Cache/Cache_Data/data_0', Buffer.alloc(4096, 1));
    write(root, 'user-data/Cache/Cache_Data/f_000001', 'poster');
    write(root, 'user-data/Local Storage/leveldb/000003.log', 'ls');
    fs.mkdirSync(path.join(root, 'user-data/empty'), { recursive: true });
}

function tmp() {
    const t = fs.mkdtempSync(path.join(os.tmpdir(), 'mirror-profile-'));
    return {
        src: path.join(t, 'profil-copie'),
        dst: path.join(t, 'profil-mesure'),
        done: () => fs.rmSync(t, { recursive: true, force: true }),
    };
}

test('a dest that does not exist yet comes out identical', () => {
    const t = tmp();
    try {
        makeSource(t.src);
        const r = run(t.src, t.dst);
        assert.deepEqual(snapshot(t.dst), snapshot(t.src));
        assert.equal(r.copied, 5);
    } finally {
        t.done();
    }
});

test('what a pass changed comes back to the source, and nothing more stays', () => {
    const t = tmp();
    try {
        makeSource(t.src);
        run(t.src, t.dst);
        const old = new Date('2020-01-01T00:00:00Z');
        // The database rewritten in place, same size, one byte changed in its 2nd block — and the same whole-second date on both
        // sides (a file's own date is finer than the millisecond a utimes sets), so that only the bytes tell.
        const dbPath = path.join(t.dst, 'databases/iptvnator.db');
        const fd = fs.openSync(dbPath, 'r+');
        fs.writeSync(fd, Buffer.from([0xee]), 0, 1, MiB + 10);
        fs.closeSync(fd);
        fs.utimesSync(dbPath, old, old);
        fs.utimesSync(path.join(t.src, 'databases/iptvnator.db'), old, old);
        assert.equal(
            fs.statSync(dbPath).mtimeMs,
            fs.statSync(path.join(t.src, 'databases/iptvnator.db')).mtimeMs
        );
        // A same-size file rewritten with the same bytes, a newer date: nothing to write.
        fs.utimesSync(
            path.join(t.dst, 'config/config.json'),
            new Date(),
            new Date()
        );
        // The SQLite companions and a pass's new cache entries, a folder of its own, a grown index.
        write(t.dst, 'databases/iptvnator.db-wal', Buffer.alloc(8192, 2));
        write(t.dst, 'databases/iptvnator.db-shm', Buffer.alloc(32768, 3));
        write(t.dst, 'user-data/Cache/Cache_Data/f_00009b', 'new entry');
        write(t.dst, 'user-data/v8-compile-cache/v24-x64/abc', 'code');
        write(
            t.dst,
            'user-data/Cache/Cache_Data/data_0',
            Buffer.alloc(8192, 1)
        );
        // A file the pass removed, and a file turned into a folder.
        fs.rmSync(
            path.join(t.dst, 'user-data/Local Storage/leveldb/000003.log')
        );
        fs.rmSync(path.join(t.dst, 'user-data/Cache/Cache_Data/f_000001'));
        write(t.dst, 'user-data/Cache/Cache_Data/f_000001/inside', 'x');
        fs.utimesSync(
            path.join(t.dst, 'user-data/Cache/Cache_Data/data_0'),
            old,
            old
        );
        const r = run(t.src, t.dst);
        assert.deepEqual(snapshot(t.dst), snapshot(t.src));
        assert.equal(r.patched, 1, 'the database is patched, not copied');
        assert.equal(r.blocks, 1, 'only its changed block is written');
        assert.equal(
            r.copied,
            3,
            'the grown index, the removed file, the file that had become a folder'
        );
        assert.equal(
            r.removed,
            5,
            '-wal, -shm, the new entry, the compile cache file, the file inside the folder'
        );
        assert.equal(
            r.removedDirs,
            3,
            'the compile cache folders and the folder in place of a file'
        );
    } finally {
        t.done();
    }
});

test('a second mirror with nothing changed writes nothing', () => {
    const t = tmp();
    try {
        makeSource(t.src);
        run(t.src, t.dst);
        const r = run(t.src, t.dst);
        assert.deepEqual(snapshot(t.dst), snapshot(t.src));
        assert.equal(
            r.copied + r.patched + r.removed + r.removedDirs + r.bytesWritten,
            0
        );
        assert.equal(r.same, 5);
    } finally {
        t.done();
    }
});

test('a source that does not exist stops it, code 2, and dest is left alone', () => {
    const t = tmp();
    try {
        makeSource(t.dst);
        const before = snapshot(t.dst);
        const p = spawnSync(process.execPath, [SCRIPT, t.src, t.dst], {
            encoding: 'utf8',
        });
        assert.equal(p.status, 2);
        assert.deepEqual(snapshot(t.dst), before);
    } finally {
        t.done();
    }
});
