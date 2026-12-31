// node --test tools/aurora-speed/guide-importe.test.cjs (window 5, 22 Dec 2026; in this folder since window 1, 24 Dec 2026) — the
// imported guide the passes of Direct and the TV guide are measured on, on real tables (the app's own SQL, read in connection.ts), in a
// throwaway folder. Nothing of the app opens. GUIDE_IMPORTE_SOURCE: another guide-importe.cjs to test in its place (its mutants).
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const test = require('node:test');

const SOURCE =
    process.env.GUIDE_IMPORTE_SOURCE ||
    path.join(__dirname, 'guide-importe.cjs');
const { preparer, joursDe, semer, allumerGuideImporte } = require(SOURCE);
const HEURE = 3600000;
const JOUR = 24 * HEURE;
const IMPORT = '2026-12-21T14:10:18.000Z';
const SECRET = 'http://secret/?mdp=x';

const sql = fs
    .readFileSync(
        path.resolve(
            __dirname,
            '../../libs/shared/database/src/lib/connection.ts'
        ),
        'utf8'
    )
    .replaceAll('\r', '');
const creation = (nom) => {
    const m = sql.match(
        new RegExp(
            '`(CREATE (?:VIRTUAL )?(?:TABLE|TRIGGER) IF NOT EXISTS ' +
                nom +
                '\\b[^`]*)`'
        )
    );
    assert.ok(m, `${nom} introuvable dans connection.ts`);
    return m[1];
};

const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'guide-importe-'));
test.after(() => fs.rmSync(dossier, { recursive: true, force: true }));

/** A base with the app's guide tables and these channels. */
function baseDe(rel, chaines = []) {
    const f = path.join(dossier, rel, 'databases/iptvnator.db');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const db = new DatabaseSync(f);
    for (const t of [
        'epg_channels',
        'epg_programs',
        'epg_programs_fts',
        'epg_programs_ai',
    ])
        db.exec(creation(t));
    db.exec(
        'CREATE TABLE content (id INTEGER PRIMARY KEY, type TEXT, title TEXT, epg_channel_id TEXT)'
    );
    const met = db.prepare(
        'INSERT INTO content (type, title, epg_channel_id) VALUES (?, ?, ?)'
    );
    for (const c of chaines) met.run(...c);
    return [f, db];
}

const DIRECT = [
    ['live', 'Un', 'un.fr'],
    ['live', 'Deux', 'DEUX.fr'],
    ['live', 'Sans', null],
    ['movie', 'Film', 'film.fr'],
];

/** His base: four channels with a guide, two of them in the Direct of the copy, one programme too old. */
function sienne(rel, importe) {
    const [f, db] = baseDe(rel);
    const chaine = db.prepare(
        'INSERT INTO epg_channels (id, display_name, source_url, updated_at) VALUES (?, ?, ?, ?)'
    );
    for (const id of ['un.fr', 'Deux.fr', 'film.fr', 'ailleurs.fr'])
        chaine.run(id, id, SECRET, importe);
    const met = db.prepare(
        "INSERT INTO epg_programs (channel_id, start, stop, title, description, source_url) VALUES (?, ?, ?, ?, 'x', ?)"
    );
    const a = (h) => new Date(Date.parse(importe) + h * HEURE).toISOString();
    met.run('un.fr', a(-150), a(-149), 'trop vieux', SECRET);
    met.run('un.fr', a(6), a(7), 'Journal', SECRET);
    met.run('Deux.fr', a(11), a(12), 'Nuit', SECRET);
    met.run('film.fr', a(6), a(7), 'pas une chaîne', SECRET);
    met.run('ailleurs.fr', a(6), a(7), 'pas dans le Direct', SECRET);
    db.close();
    return f;
}

const garde = path.join(dossier, 'garde.db');
const quand = Date.parse(IMPORT) + JOUR + 5 * HEURE;

test('--preparer : only the channels of the Direct, since the day before the import, never the address of his guide', () => {
    const [copie, c] = baseDe('copie', DIRECT);
    c.close();
    assert.deepEqual(preparer(sienne('hugo', IMPORT), copie, garde), {
        importe: IMPORT,
        chaines: 2,
        programmes: 2,
    });
    assert.ok(
        !fs.readFileSync(garde).includes('secret'),
        'l’adresse du guide de Hugo est restée'
    );
});

test('only the profile of a pass is written: never the copy they start from, nor his', () => {
    for (const autre of ['copie', 'hugo'])
        assert.throws(
            () => semer(path.join(dossier, autre), garde, quand),
            /pas le profil d’une mesure/
        );
    assert.throws(
        () =>
            semer(
                path.join(dossier, '.aurora/profil-mesure-rien'),
                garde,
                quand
            ),
        /aucune base/
    );
});

test('the programmes are today’s, searched by the app, with no source it would delete at start', () => {
    const profil = path.join(dossier, '.aurora/profil-mesure-f2');
    const [cible, p] = baseDe('.aurora/profil-mesure-f2', DIRECT);
    p.close();
    const depart = fs.readFileSync(cible);
    const { mtime } = fs.statSync(cible);
    // The copy brought back between two passes (mirror-profile.cjs gives it its date again).
    const revenir = () => {
        fs.writeFileSync(cible, depart);
        fs.utimesSync(cible, mtime, mtime);
    };
    const { ms, ...dit } = semer(profil, garde, quand);
    assert.equal(typeof ms, 'number');
    assert.deepEqual(dit, {
        jours: 1,
        chaines: 2,
        programmes: 2,
        // DEUX.fr and Deux.fr: the same channel.
        directCouvert24h: 2,
    });
    const semee = fs.readFileSync(cible);
    const lu = new DatabaseSync(cible, { readOnly: true });
    assert.deepEqual(
        lu
            .prepare(
                'SELECT channel_id c, start s, stop f, source_url u FROM epg_programs ORDER BY c'
            )
            .all()
            .map((l) => ({ ...l })),
        [
            {
                c: 'Deux.fr',
                s: '2026-12-23T01:10:18.000Z',
                f: '2026-12-23T02:10:18.000Z',
                u: null,
            },
            {
                c: 'un.fr',
                s: '2026-12-22T20:10:18.000Z',
                f: '2026-12-22T21:10:18.000Z',
                u: null,
            },
        ]
    );
    assert.equal(
        lu
            .prepare(
                "SELECT count(*) n FROM epg_channels WHERE trim(source_url) <> ''"
            )
            .get().n,
        0,
        'une source nommée serait effacée au démarrage'
    );
    assert.equal(
        lu
            .prepare(
                "SELECT count(*) n FROM epg_programs_fts WHERE epg_programs_fts MATCH 'journal'"
            )
            .get().n,
        1,
        'la recherche ne le trouve pas'
    );
    lu.close();
    assert.throws(() => semer(profil, garde, quand + JOUR), /déjà un guide/);

    // The next pass copies the written base, byte for byte; another day, it is written again.
    revenir();
    assert.equal(semer(profil, garde, quand).repris, true, 'semée une 2e fois');
    assert.ok(fs.readFileSync(cible).equals(semee));
    revenir();
    const lendemain = semer(profil, garde, quand + JOUR);
    assert.deepEqual([lendemain.repris, lendemain.jours], [undefined, 2]);
    revenir();
    assert.equal(
        semer(profil, garde, quand).repris,
        undefined,
        'la base gardée d’un autre jour a servi'
    );
});

test('whatever the hour, at least five hours of programmes are left ahead, never more than a day beyond', () => {
    // His own guide: it stops at 15:01, imported at 15:10.
    const importe = Date.parse('2026-12-21T14:10:18.000Z');
    const dernier = Date.parse('2026-12-22T14:01:00.000Z');
    for (let h = 0; h < 72; h += 0.25) {
        const maintenant = importe + h * HEURE;
        const jours = joursDe(importe, dernier, maintenant);
        const reste = (dernier + jours * JOUR - maintenant) / HEURE;
        assert.ok(reste >= 5 && reste <= 29, `${h} h après : ${reste} h`);
        // Where enough was left, nothing moves: the ceilings were measured there.
        const age = Math.floor(h / 24);
        const avant = (dernier + age * JOUR - maintenant) / HEURE;
        if (avant >= 5) assert.equal(jours, age, `${h} h après`);
    }
    // And the pass takes it: four hours left (12 h after the import, the last programme ends), moved by one more day.
    const [, p] = baseDe('.aurora/profil-mesure-tard', DIRECT);
    p.close();
    const tard = path.join(dossier, '.aurora/profil-mesure-tard');
    assert.equal(semer(tard, garde, quand + 3 * HEURE).jours, 2);
});

test('nothing in the 24 hours: said, never measured for nothing', () => {
    const [, v] = baseDe('.aurora/profil-mesure-vide', [
        ['live', 'Autre', 'autre.fr'],
    ]);
    v.close();
    assert.throws(
        () =>
            semer(
                path.join(dossier, '.aurora/profil-mesure-vide'),
                garde,
                quand
            ),
        /aucune chaîne du Direct couverte/
    );
});

test('run by pass.sh: the guide kept in the main folder; without it, code 1 and what to do', () => {
    const [, p] = baseDe('.aurora/profil-mesure-f4', DIRECT);
    p.close();
    const lancer = () =>
        spawnSync(
            process.execPath,
            [SOURCE, path.join(dossier, '.aurora/profil-mesure-f4')],
            {
                encoding: 'utf8',
                windowsHide: true,
                env: { ...process.env, AURORA_MAIN: dossier },
            }
        );
    const sans = lancer();
    assert.equal(sans.status, 1, sans.stdout);
    assert.match(sans.stderr, /guide-de-mesure\.db absent.*--preparer/);
    // Imported just now: its programmes are in the 24 hours whatever the time of the test.
    const [copie, c] = baseDe('copie-2', DIRECT);
    c.close();
    preparer(
        sienne('hugo-2', new Date().toISOString()),
        copie,
        path.join(dossier, '.aurora/guide-de-mesure.db')
    );
    const avec = lancer();
    assert.equal(avec.status, 0, avec.stderr);
    assert.equal(JSON.parse(avec.stdout).directCouvert24h, 2);
});

/** A page that only says what is touched; `allume`: the switch as it is found. */
function fausse(allume) {
    const fait = [];
    const element = (s) => ({
        first: () => element(s),
        waitFor: async ({ state }) =>
            void (state === 'hidden' && fait.push(`parti ${s}`)),
        click: async () => void fait.push(s),
        getAttribute: async () => String(allume),
    });
    return { fait, locator: element };
}

test('« guide importé avant le fournisseur » : turned on and saved, left alone when it is on', async () => {
    const vu = (id) => `[data-test-id="${id}"]:visible`;
    const eteint = fausse(false);
    await allumerGuideImporte(eteint);
    assert.deepEqual(eteint.fait, [
        vu('bar-settings'),
        vu('settings-section-epg'),
        '[data-test-id="toggle-prefer-uploaded-epg"] button[role="switch"]',
        vu('save-settings'),
        `parti ${vu('save-settings')}`,
    ]);
    const allume = fausse(true);
    await allumerGuideImporte(allume);
    assert.deepEqual(allume.fait, [
        vu('bar-settings'),
        vu('settings-section-epg'),
    ]);
});

test('the probe takes it in this folder, never by a path of one PC', () => {
    const sonde = fs.readFileSync(
        path.join(__dirname, 'measure-direct-guide.cjs'),
        'utf8'
    );
    assert.match(
        sonde,
        /require\('\.\/guide-importe\.cjs'\)\.allumerGuideImporte\(/
    );
    assert.doesNotMatch(sonde, /require\('[A-Z]:/);
});
