// node --test semer-programmes.test.cjs (window 2, 24 Dec 2026) — the made-up guide of the part « programmes », on a small base in the temporary folder: every
// guide number of a live channel has a programme on air, far from both its ends, no address to download; a copy that is not a measure's is refused.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const test = require('node:test');
const { sow } = require('./semer-programmes.cjs');

const NOW = Date.parse('2026-12-24T03:00:00.000Z');

function copyNamed(t, name) {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'semer-programmes-'));
    // Windows refuses to remove a file still open: the bases close first (hooks run in the order they were added).
    const opened = [];
    t.after(() => {
        for (const db of opened) if (db.isOpen) db.close();
        fs.rmSync(folder, { recursive: true, force: true });
    });
    const profile = path.join(folder, name);
    fs.mkdirSync(path.join(profile, 'databases'), { recursive: true });
    const open = () => {
        const db = new DatabaseSync(
            path.join(profile, 'databases', 'iptvnator.db')
        );
        opened.push(db);
        return db;
    };
    const db = open();
    db.exec(`CREATE TABLE content (id INTEGER PRIMARY KEY, type TEXT, epg_channel_id TEXT);
        CREATE TABLE epg_channels (id TEXT PRIMARY KEY, display_name TEXT NOT NULL, source_url TEXT NOT NULL, updated_at TEXT);
        CREATE TABLE epg_programs (id INTEGER PRIMARY KEY AUTOINCREMENT, channel_id TEXT NOT NULL REFERENCES epg_channels(id), start TEXT NOT NULL,
            stop TEXT NOT NULL, title TEXT NOT NULL, description TEXT, category TEXT, source_url TEXT);
        INSERT INTO content (type, epg_channel_id) VALUES ('live', 'TF1.fr'), ('live', ' tf1.FR '), ('live', 'Arte.fr'), ('live', ''), ('live', NULL),
            ('movie', 'Film.fr');`);
    db.close();
    return { profile, open };
}

test('chaque numéro de guide du Direct a une émission en ce moment, loin de ses deux bouts, et aucune adresse', (t) => {
    const { profile, open } = copyNamed(t, 'profil-mesure-speed-f2');
    assert.deepEqual(sow(profile, NOW), { chaines: 2, programmes: 8 });
    const db = open();
    const air = db
        .prepare(
            'SELECT lower(channel_id) AS id, start, stop FROM epg_programs WHERE start <= ?1 AND stop > ?1 ORDER BY 1'
        )
        .all(new Date(NOW).toISOString());
    assert.deepEqual(
        air.map((p) => p.id),
        ['arte.fr', 'tf1.fr']
    );
    for (const p of air) {
        assert.equal(NOW - Date.parse(p.start), 3600000);
        assert.equal(Date.parse(p.stop) - NOW, 7200000);
    }
    const addresses = db
        .prepare(
            "SELECT (SELECT count(*) FROM epg_channels WHERE source_url <> '') + (SELECT count(source_url) FROM epg_programs) AS n"
        )
        .get().n;
    assert.equal(addresses, 0);
});

test('refusé, rien d’écrit : un guide déjà là, une copie qui n’est pas une mesure, une copie branchée à la sauvegarde', (t) => {
    const { profile, open } = copyNamed(t, 'profil-mesure-speed-f2');
    sow(profile, NOW);
    assert.throws(() => sow(profile, NOW), /a déjà un guide/);
    fs.writeFileSync(path.join(profile, 'firebase-backup.json'), '{}');
    assert.throws(() => sow(profile, NOW), /sauvegarde en ligne/);
    const db = open();
    assert.equal(
        db.prepare('SELECT count(*) AS n FROM epg_programs').get().n,
        8
    );
    assert.throws(
        () => sow(copyNamed(t, 'profil-copie').profile, NOW),
        /pas une copie de mesure/
    );
});
