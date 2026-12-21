#!/usr/bin/env node
// Makes <dest> byte-identical to <source> (window 5, 27 Nov 2026), for pass.sh: the profile of a speed pass back to `profil-copie`
// without deleting and copying its 239 MB again. Usage: node mirror-profile.cjs <source> <dest>
// - what <source> lacks goes (files, then folders): the SQLite -wal/-shm, the cache entries and the compile cache a pass writes;
// - a file that is new, or whose size changed, is copied whole;
// - a file of the same size is compared byte for byte, block by block, WHATEVER ITS DATE (nothing rests on a date), and only the
//   blocks that differ are written back (a pass hands back the 79 MB database rewritten, a few pages changed);
// - copied and patched files get the source's dates back.
// A link, or anything that is neither a file nor a folder, stops it (code 2). Prints one JSON line: what it did and how long it took.
// Test: node --test tools/aurora-speed/mirror-profile.test.cjs
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const BLOCK = 1 << 20;

function walk(root) {
    const files = new Map();
    const dirs = new Set();
    const stack = [''];
    while (stack.length) {
        const rel = stack.pop();
        for (const e of fs.readdirSync(path.join(root, rel), {
            withFileTypes: true,
        })) {
            const r = rel ? `${rel}/${e.name}` : e.name;
            if (e.isDirectory()) {
                dirs.add(r);
                stack.push(r);
            } else if (e.isFile()) {
                files.set(r, fs.statSync(path.join(root, r)));
            } else {
                throw new Error(
                    `neither a file nor a folder: ${path.join(root, r)}`
                );
            }
        }
    }
    return { files, dirs };
}

function readFull(fd, buf, n, pos) {
    let got = 0;
    while (got < n) {
        const k = fs.readSync(fd, buf, got, n - got, pos + got);
        if (k === 0) throw new Error('file shorter than its size');
        got += k;
    }
}

function writeFull(fd, buf, n, pos) {
    let put = 0;
    while (put < n) put += fs.writeSync(fd, buf, put, n - put, pos + put);
}

// Rewrites the blocks of d that differ from s (same size). Returns the number of blocks written.
function patch(s, d, size, a, b) {
    const fs1 = fs.openSync(s, 'r');
    const fd = fs.openSync(d, 'r+');
    let written = 0;
    try {
        for (let pos = 0; pos < size; pos += BLOCK) {
            const n = Math.min(BLOCK, size - pos);
            readFull(fs1, a, n, pos);
            readFull(fd, b, n, pos);
            if (a.compare(b, 0, n, 0, n) !== 0) {
                writeFull(fd, a, n, pos);
                written++;
            }
        }
    } finally {
        fs.closeSync(fs1);
        fs.closeSync(fd);
    }
    return written;
}

function mirror(src, dst) {
    const t0 = performance.now();
    if (!fs.statSync(src).isDirectory())
        throw new Error(`not a folder: ${src}`);
    fs.mkdirSync(dst, { recursive: true });
    const S = walk(src);
    const D = walk(dst);
    const r = {
        files: S.files.size,
        removed: 0,
        removedDirs: 0,
        copied: 0,
        patched: 0,
        blocks: 0,
        same: 0,
        bytesWritten: 0,
        bytesCompared: 0,
    };
    for (const f of D.files.keys()) {
        if (!S.files.has(f)) {
            fs.rmSync(path.join(dst, f), { force: true });
            r.removed++;
        }
    }
    // Deepest first, so that a folder is gone before its parent is looked at.
    for (const f of [...D.dirs].sort((x, y) => y.length - x.length)) {
        if (!S.dirs.has(f)) {
            fs.rmSync(path.join(dst, f), { recursive: true, force: true });
            r.removedDirs++;
        }
    }
    for (const f of [...S.dirs].sort((x, y) => x.length - y.length))
        fs.mkdirSync(path.join(dst, f), { recursive: true });
    const a = Buffer.allocUnsafe(BLOCK);
    const b = Buffer.allocUnsafe(BLOCK);
    for (const [f, st] of S.files) {
        const s = path.join(src, f);
        const d = path.join(dst, f);
        const size = st.size;
        // A folder of that name in dest is already gone (S.dirs lacks it), so D.files has no size for it either.
        if (D.files.get(f)?.size !== size) {
            fs.copyFileSync(s, d);
            fs.utimesSync(d, st.atime, st.mtime);
            r.copied++;
            r.bytesWritten += size;
            continue;
        }
        const n = patch(s, d, size, a, b);
        r.bytesCompared += size;
        if (n) {
            fs.utimesSync(d, st.atime, st.mtime);
            r.patched++;
            r.blocks += n;
            r.bytesWritten += Math.min(size, n * BLOCK);
        } else r.same++;
    }
    r.ms = Math.round(performance.now() - t0);
    return r;
}

module.exports = { mirror };

if (require.main === module) {
    const [src, dst] = process.argv.slice(2);
    if (!src || !dst) {
        console.error('usage: node mirror-profile.cjs <source> <dest>');
        process.exit(2);
    }
    try {
        console.log(JSON.stringify(mirror(src, dst)));
    } catch (e) {
        console.error(`mirror-profile: ${e.message}`);
        process.exit(2);
    }
}
