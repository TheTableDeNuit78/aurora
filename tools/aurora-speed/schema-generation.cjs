// 3R-VERROUS-MIGRATION-MESUREE-SANS-ALERTE-F2 (window 2, 21 Dec 2026): the schema generation of a profile's base, so pass.sh can
// tell a pass whose exe migrated the profile copy it measured on. On 21 Dec 2026 the copy (`.aurora/profil-copie`, from 5-8 Dec) was
// at generation 0: every pass rebuilt the title index on 106 174 films, start-up measured 3815 ms instead of 528 — read as a
// regression of the app for hours (VERDICT.md § 1 of notes/fenetre-2-plan-lourd/verrous-nuit21). The generation is the base's
// `user_version` (libs/shared/database/src/lib/schema-generation.ts); an exe newer than the copy raises it during the pass.
//   node schema-generation.cjs <profile dir>
// Prints the generation, or `null` when there is no SQLite base to read (pass.sh then judges nothing); exit 2 on a bad call.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MAGIC = 'SQLite format 3\u0000';

/** The base's `user_version`, or null when there is no SQLite base to read. */
function generationOf(profileDir) {
    const base = path.join(profileDir, 'databases', 'iptvnator.db');
    if (!fs.existsSync(base)) return null;
    const head = Buffer.alloc(100);
    const fd = fs.openSync(base, 'r');
    const read = fs.readSync(fd, head, 0, 100, 0);
    fs.closeSync(fd);
    if (read < 100 || head.toString('latin1', 0, 16) !== MAGIC) return null;
    const wal = `${base}-wal`;
    // A -wal left with frames may hold a newer page 1 than the file: read it through SQLite, on a throwaway copy (never the
    // profile itself: SQLite would write its -shm there).
    if (fs.existsSync(wal) && fs.statSync(wal).size > 32) {
        const t = fs.mkdtempSync(path.join(os.tmpdir(), 'schema-generation-'));
        try {
            fs.copyFileSync(base, path.join(t, 'b.db'));
            fs.copyFileSync(wal, path.join(t, 'b.db-wal'));
            const { DatabaseSync } = require('node:sqlite');
            const db = new DatabaseSync(path.join(t, 'b.db'));
            const v = db.prepare('PRAGMA user_version').get().user_version;
            db.close();
            return v;
        } finally {
            fs.rmSync(t, { recursive: true, force: true });
        }
    }
    return head.readUInt32BE(60);
}

if (require.main === module) {
    const [dir] = process.argv.slice(2);
    if (!dir) {
        console.error('usage : node schema-generation.cjs <dossier du profil>');
        process.exit(2);
    }
    console.log(String(generationOf(dir)));
}

module.exports = { generationOf };
