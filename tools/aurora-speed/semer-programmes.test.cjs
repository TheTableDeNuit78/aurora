// node --test semer-programmes.test.cjs (window 2, 24 Dec 2026) — the made-up guide of the part « programmes », on a small base in the temporary folder: every
// guide number of a live channel has a programme on air, far from both its ends, no address to download; a copy that is not a measure's is refused.
// Window 6, 25 Dec 2026: and the Home's 24 favorites, one per guide number, that no other category shows.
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
    db.exec(`CREATE TABLE categories (id INTEGER PRIMARY KEY, playlist_id TEXT NOT NULL, name TEXT NOT NULL);
        CREATE TABLE content (id INTEGER PRIMARY KEY, type TEXT, epg_channel_id TEXT, title TEXT NOT NULL DEFAULT 'x', xtream_id INTEGER, category_id INTEGER DEFAULT 1);
        CREATE TABLE favorites (id INTEGER PRIMARY KEY AUTOINCREMENT, content_id INTEGER, playlist_id TEXT NOT NULL, xtream_id INTEGER NOT NULL,
            type TEXT NOT NULL, title TEXT NOT NULL, added_at TEXT DEFAULT CURRENT_TIMESTAMP, position INTEGER DEFAULT 0, UNIQUE (playlist_id, type, xtream_id));
        INSERT INTO categories VALUES (1, 'compte', '|EU| FRANCE HD'), (2, 'compte', '|EU| BELGIQUE HD'),
            (3, 'compte', '|EU| BELGIUM VL');
        INSERT INTO favorites (playlist_id, xtream_id, type, title) VALUES ('compte', 101, 'live', 'Un vrai favori'), ('compte', 7, 'movie', 'Un film');
        CREATE TABLE epg_channels (id TEXT PRIMARY KEY, display_name TEXT NOT NULL, source_url TEXT NOT NULL, updated_at TEXT);
        CREATE TABLE epg_programs (id INTEGER PRIMARY KEY AUTOINCREMENT, channel_id TEXT NOT NULL REFERENCES epg_channels(id), start TEXT NOT NULL,
            stop TEXT NOT NULL, title TEXT NOT NULL, description TEXT, category TEXT, source_url TEXT);
        INSERT INTO content (type, epg_channel_id) VALUES ('live', 'TF1.fr'), ('live', ' tf1.FR '), ('live', 'Arte.fr'), ('live', ''), ('live', NULL),
            ('movie', 'Film.fr');
        UPDATE content SET xtream_id = id;`);
    // « BELGIQUE HD » : a channel without a number, two whose number is also in another category, then 25 numbers, the first of them on two channels.
    const belgian = db.prepare(
        "INSERT INTO content (type, epg_channel_id, title, xtream_id, category_id) VALUES ('live', ?, ?, ?, ?)"
    );
    belgian.run('', 'BE - Sans guide', 100, 2);
    belgian.run('Een.be', 'BE - EEN UHD', 201, 2);
    belgian.run('tf1.fr', 'BE - TF1 HD', 202, 2);
    for (let i = 1; i <= 25; i++) {
        belgian.run(`Be${i}.be`, `BE - Chaîne ${i}`, 100 + i, 2);
        if (i === 1) belgian.run(' be1.BE ', 'BE - Chaîne 1 bis', 200, 2);
    }
    belgian.run('een.be', 'BE - EEN HD', 203, 3);
    db.close();
    return { profile, open };
}

test('chaque numéro de guide du Direct a une émission en ce moment, loin de ses deux bouts, et aucune adresse', (t) => {
    const { profile, open } = copyNamed(t, 'profil-mesure-speed-f2');
    assert.deepEqual(sow(profile, NOW), {
        chaines: 28,
        programmes: 112,
        favoris: 24,
    });
    const db = open();
    const air = db
        .prepare(
            'SELECT lower(channel_id) AS id, start, stop FROM epg_programs WHERE start <= ?1 AND stop > ?1 ORDER BY 1'
        )
        .all(new Date(NOW).toISOString());
    assert.equal(air.length, 28);
    assert.deepEqual(
        air.map((p) => p.id).filter((id) => !id.endsWith('.be')),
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

/** The live favorites as the Home reads them: the last one added first. */
const liveFavorites = (db) =>
    db
        .prepare(
            `SELECT f.title, f.playlist_id AS playlist, f.position, x.title AS channel, x.xtream_id = f.xtream_id AS same
             FROM favorites f LEFT JOIN content x ON x.id = f.content_id WHERE f.type = 'live' ORDER BY f.added_at DESC`
        )
        .all();

test('les 24 favoris de l’Accueil : une chaîne par numéro qu’aucune autre catégorie n’a, à la place de ceux de la copie ; le film reste', (t) => {
    const { profile, open } = copyNamed(t, 'profil-mesure-speed-f2');
    sow(profile, NOW);
    const db = open();
    assert.deepEqual(
        liveFavorites(db).map((f) => ({ ...f })),
        Array.from({ length: 24 }, (_, i) => ({
            title: `BE - Chaîne ${i + 1}`,
            playlist: 'compte',
            position: 0,
            channel: `BE - Chaîne ${i + 1}`,
            same: 1,
        }))
    );
    assert.deepEqual(
        db
            .prepare("SELECT title FROM favorites WHERE type <> 'live'")
            .all()
            .map((f) => f.title),
        ['Un film']
    );
});

test('les 24 favoris, de n’importe quelle catégorie (le faux portail) ; trop peu de chaînes dans la sienne : refusé, rien d’écrit', (t) => {
    const any = copyNamed(t, 'profil-essai-accueil');
    assert.equal(sow(any.profile, NOW, '').favoris, 24);
    assert.equal(liveFavorites(any.open())[1].playlist, 'compte');
    const { profile, open } = copyNamed(t, 'profil-mesure-speed-f2');
    assert.throws(
        () => sow(profile, NOW, 'FRANCE HD'),
        /1 chaînes à mettre en favori dans « FRANCE HD », il en faut 24/
    );
    const db = open();
    assert.deepEqual(
        liveFavorites(db).map((f) => f.title),
        ['Un vrai favori']
    );
    assert.equal(
        db.prepare('SELECT count(*) AS n FROM epg_programs').get().n,
        0
    );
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
        112
    );
    assert.throws(
        () => sow(copyNamed(t, 'profil-copie').profile, NOW),
        /pas une copie de mesure/
    );
});
