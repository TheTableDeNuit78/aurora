// An imported TV guide in the profile of a pass, like Hugo's (the copy the passes start from has none): Direct and the TV guide are
// measured on his 24 hours of programmes, not on an empty guide (window 5, 22 Dec 2026; in this folder since window 1, 24 Dec 2026).
//   node guide-importe.cjs --preparer   once: the channels of the copy HIS guide covers and their programmes since the day before the
//                                       import (his base read only, the address of his guide not kept) → .aurora/guide-de-mesure.db
//   node guide-importe.cjs <profil>     before each pass (SPEED_BEFORE_EXE of pass.sh): these programmes put in <profil>, moved by a
//                                       whole number of days (the age of the import), so that they are today's (`joursDe`)
// NO SOURCE ADDRESS, on purpose: at start the app deletes every guide whose address is not in its settings
// (epg-source-settings.service.ts), and an address in the settings would be downloaded during the measure.
// `allumerGuideImporte` turns on « guide importé avant le fournisseur » in the Settings screen, before the first gesture.
// Exit 1: refused, said; nothing is measured on half a guide. Test: node --test tools/aurora-speed/guide-importe.test.cjs
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { mainFolder } = require('./main-folder.cjs');

const JOUR = 86400000;
// His guide stops at 15:01 and was imported at 15:10: moved by its age alone, a pass played at 14:44 found 5 films left to search and few
// lines to draw (318 ms instead of 14, a false alarm; 29 Dec 2026). Five hours ahead is the least ever seen right (26 Dec, 09:58).
const RESTE = 5 * 3600000;
const aurora = () =>
    path.join(mainFolder(path.resolve(__dirname, '../..')), '.aurora');
const gardeDe = () => path.join(aurora(), 'guide-de-mesure.db');
const un = (db, sql, ...valeurs) =>
    Object.values(db.prepare(sql).get(...valeurs))[0];

function preparer(
    deHugo = path.join(os.homedir(), '.nouvelle-aurora/databases/iptvnator.db'),
    copie = path.join(aurora(), 'profil-copie/databases/iptvnator.db'),
    garde = gardeDe()
) {
    const c = new DatabaseSync(copie, { readOnly: true });
    const voulues = new Set(
        c
            .prepare(
                "SELECT DISTINCT lower(trim(epg_channel_id)) i FROM content WHERE type = 'live' AND trim(coalesce(epg_channel_id, '')) <> ''"
            )
            .all()
            .map((l) => l.i)
    );
    c.close();
    const h = new DatabaseSync(deHugo, { readOnly: true });
    const importe = un(h, 'SELECT max(updated_at) FROM epg_channels');
    const importeMs = Date.parse(
        /Z$|[+-]\d\d:?\d\d$/.test(importe)
            ? importe
            : `${String(importe).replace(' ', 'T')}Z`
    );
    if (!Number.isFinite(importeMs))
        throw new Error(`REFUS : date d'import illisible : ${importe}`);
    const depuis = new Date(importeMs - JOUR).toISOString();
    fs.rmSync(garde, { force: true });
    const g = new DatabaseSync(garde);
    g.exec(`CREATE TABLE info (importe TEXT NOT NULL);
    CREATE TABLE chaines (id TEXT PRIMARY KEY, nom TEXT NOT NULL);
    CREATE TABLE programmes (chaine TEXT NOT NULL, debut TEXT NOT NULL, fin TEXT NOT NULL, titre TEXT NOT NULL, texte TEXT, genre TEXT)`);
    g.prepare('INSERT INTO info VALUES (?)').run(
        new Date(importeMs).toISOString()
    );
    const chaine = g.prepare('INSERT INTO chaines VALUES (?, ?)');
    const programme = g.prepare(
        'INSERT INTO programmes VALUES (?, ?, ?, ?, ?, ?)'
    );
    const lire = h.prepare(
        'SELECT start, stop, title, description, category FROM epg_programs WHERE channel_id = ? AND stop > ? ORDER BY start'
    );
    let chaines = 0;
    let programmes = 0;
    g.exec('BEGIN');
    for (const l of h
        .prepare('SELECT id, display_name nom FROM epg_channels')
        .all()) {
        if (!voulues.has(l.id.trim().toLowerCase())) continue;
        const siens = lire.all(l.id, depuis);
        if (!siens.length) continue;
        chaine.run(l.id, l.nom);
        chaines++;
        for (const p of siens)
            programme.run(
                l.id,
                p.start,
                p.stop,
                p.title,
                p.description,
                p.category
            );
        programmes += siens.length;
    }
    g.exec('COMMIT');
    g.close();
    h.close();
    return { importe: new Date(importeMs).toISOString(), chaines, programmes };
}

/** The whole days to move the programmes by: the age of the import, and one more when too little would be left ahead. */
function joursDe(importe, dernier, maintenant) {
    const jours = Math.max(0, Math.floor((maintenant - importe) / JOUR));
    return dernier + jours * JOUR - maintenant < RESTE ? jours + 1 : jours;
}

/** The programmes written in the base of the pass, then what is there. */
function ecrire(base, garde, jours, maintenant) {
    const decale = (d) => new Date(Date.parse(d) + jours * JOUR).toISOString();
    const g = new DatabaseSync(garde, { readOnly: true });
    const db = new DatabaseSync(base);
    try {
        if (un(db, 'SELECT count(*) FROM epg_programs'))
            throw new Error('REFUS : ce profil a déjà un guide importé');
        const chaine = db.prepare(
            "INSERT INTO epg_channels (id, display_name, source_url, updated_at) VALUES (?, ?, '', ?)"
        );
        const programme = db.prepare(
            'INSERT INTO epg_programs (channel_id, start, stop, title, description, category, source_url) VALUES (?, ?, ?, ?, ?, ?, NULL)'
        );
        const vu = new Date(maintenant).toISOString();
        const demain = new Date(maintenant + JOUR).toISOString();
        db.exec('BEGIN');
        for (const c of g.prepare('SELECT id, nom FROM chaines').all())
            chaine.run(c.id, c.nom, vu);
        for (const p of g.prepare('SELECT * FROM programmes').all())
            programme.run(
                p.chaine,
                decale(p.debut),
                decale(p.fin),
                p.titre,
                p.texte,
                p.genre
            );
        db.exec('COMMIT');
        const dit = {
            jours,
            chaines: un(db, 'SELECT count(*) FROM epg_channels'),
            programmes: un(db, 'SELECT count(*) FROM epg_programs'),
            directCouvert24h: un(
                db,
                "SELECT count(*) FROM content WHERE type = 'live' AND lower(trim(epg_channel_id)) IN (SELECT lower(channel_id) FROM epg_programs WHERE stop > ? AND start < ?)",
                vu,
                demain
            ),
        };
        db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
        if (!dit.directCouvert24h)
            throw new Error(
                'REFUS : aucune chaîne du Direct couverte dans les 24 h ; refaire --preparer après un import récent'
            );
        return dit;
    } finally {
        db.close();
        g.close();
    }
}

function semer(profil, garde = gardeDe(), maintenant = Date.now()) {
    const base = path.join(profil, 'databases/iptvnator.db');
    // Only the profile of a pass: never the copy they all start from, nor his.
    const ou = path.resolve(profil).replaceAll('\\', '/');
    if (!/\/\.aurora\/profil-mesure-[^/]+$/.test(ou))
        throw new Error(
            'REFUS : ce n’est pas le profil d’une mesure (.aurora/profil-mesure-…)'
        );
    if (!fs.existsSync(base)) throw new Error(`REFUS : aucune base dans ${ou}`);
    if (!fs.existsSync(garde))
        throw new Error(
            'REFUS : .aurora/guide-de-mesure.db absent ; d’abord node tools/aurora-speed/guide-importe.cjs --preparer'
        );
    const debut = Date.now();
    const g = new DatabaseSync(garde, { readOnly: true });
    const jours = joursDe(
        Date.parse(un(g, 'SELECT importe FROM info')),
        Date.parse(un(g, 'SELECT max(fin) FROM programmes')),
        maintenant
    );
    g.close();
    // Written in 40 s (22 Dec 2026): the written base is kept, the next pass only copies it. Another base to start from, another day or
    // other programmes: written again.
    const gardee = garde.replace(/\.db$/, '-semee.db');
    const fiche = `${gardee}.json`;
    const { size, mtimeMs } = fs.statSync(base);
    const cle = JSON.stringify([
        size,
        Math.round(mtimeMs),
        jours,
        Math.round(fs.statSync(garde).mtimeMs),
    ]);
    const lue =
        fs.existsSync(gardee) && fs.existsSync(fiche)
            ? JSON.parse(fs.readFileSync(fiche, 'utf8'))
            : null;
    if (lue?.cle === cle) {
        for (const f of ['-wal', '-shm']) fs.rmSync(base + f, { force: true });
        fs.copyFileSync(gardee, base);
        return { ...lue.dit, repris: true, ms: Date.now() - debut };
    }
    const dit = ecrire(base, garde, jours, maintenant);
    fs.rmSync(fiche, { force: true });
    fs.copyFileSync(base, gardee);
    fs.writeFileSync(fiche, JSON.stringify({ cle, dit }));
    return { ...dit, ms: Date.now() - debut };
}

const T = (id) => `[data-test-id="${id}"]:visible`;

async function allumerGuideImporte(page) {
    const vu = { state: 'visible', timeout: 20000 };
    const cliquer = async (s) => {
        const e = page.locator(s).first();
        await e.waitFor(vu);
        await e.click();
    };
    await cliquer(T('bar-settings'));
    await cliquer(T('settings-section-epg'));
    const bouton = page.locator(
        '[data-test-id="toggle-prefer-uploaded-epg"] button[role="switch"]'
    );
    await bouton.waitFor(vu);
    if ((await bouton.getAttribute('aria-checked')) === 'true') return;
    await bouton.click();
    await cliquer(T('save-settings'));
    await page
        .locator(T('save-settings'))
        .first()
        .waitFor({ state: 'hidden', timeout: 20000 });
}

module.exports = { preparer, joursDe, semer, allumerGuideImporte };

if (require.main === module) {
    const ou = process.argv[2];
    if (!ou) {
        console.error('usage : node guide-importe.cjs --preparer | <profil>');
        process.exit(2);
    }
    try {
        console.log(
            JSON.stringify(ou === '--preparer' ? preparer() : semer(ou))
        );
    } catch (e) {
        console.error(e.message);
        process.exit(1);
    }
}
