// La 5, 22 déc. 2026 — la copie du profil d'une mesure, branchée sur le faux fournisseur de ce PC (lecteur-serveur.cjs) AVANT que l'exe s'ouvre : le compte
// garde son catalogue, son adresse change. L'app entière la lit là (la page, le processus principal, le convertisseur) : rien ne peut partir chez le vrai.
// Les réponses de fiche gardées sur le disque partent (elles diraient le vrai format du film), les reprises aussi (à 40 min d'un film de 5).
// mirror-profile.cjs remet tout au passage suivant. Aucune adresse n'est écrite dans la sortie.
// SPEED_PROVIDER_ARCHIVE=<jours> : autant de jours d’archive sur chaque chaîne de la copie (chaine-passages.sh).
// SPEED_PROVIDER_GUIDE=1 : un guide importé qui sait l’émission en cours de chaque chaîne, comme celui de Hugo (chaine-passages.sh).
//   node lecteur-brancher.cjs <profil de mesure> <port>     code 0 : branché, et relu ; 4 : refusé, rien ne doit s'ouvrir
'use strict';
const fs = require('node:fs');
const path = require('node:path');

/** Une copie de mesure, jamais ses vraies données ni la copie de référence. */
function refuser(profil) {
    if (!/^profil-(mesure|essai)/.test(path.basename(path.resolve(profil))))
        return 'ce n’est pas une copie de mesure';
    if (fs.existsSync(path.join(profil, 'firebase-backup.json')))
        return 'cette copie est branchée à la sauvegarde en ligne';
    if (!fs.existsSync(path.join(profil, 'databases', 'iptvnator.db')))
        return 'cette copie n’a pas de base';
    return '';
}

/** Un compte et son adresse neuve ; l'adresse d'avant peut porter un port, un « / » à la fin, et se redire dans `payload`. */
function rebranche(serverUrl, payload, base) {
    const avant = serverUrl.replace(/\/+$/, '');
    return {
        serverUrl: base,
        payload: payload ? payload.replaceAll(avant, base) : payload,
    };
}

function brancher(profil, port) {
    const refus = refuser(profil);
    if (refus) throw new Error(refus);
    const base = `http://127.0.0.1:${port}`;
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(profil, 'databases', 'iptvnator.db'));
    try {
        db.exec('PRAGMA busy_timeout = 5000');
        const comptes = db
            .prepare(
                "SELECT id, serverUrl, payload FROM playlists WHERE type = 'xtream'"
            )
            .all();
        if (!comptes.length || comptes.some((c) => !c.serverUrl))
            throw new Error('un compte Xtream sans adresse, ou aucun');
        const hotes = new Set(
            comptes.map((c) => new URL(c.serverUrl).hostname)
        );
        db.exec('BEGIN IMMEDIATE');
        const poser = db.prepare(
            'UPDATE playlists SET serverUrl = ?, payload = ? WHERE id = ?'
        );
        for (const c of comptes) {
            const n = rebranche(c.serverUrl, c.payload, base);
            poser.run(n.serverUrl, n.payload, c.id);
        }
        const fiches = Number(
            db.prepare('DELETE FROM xtream_detail_answers').run().changes
        );
        const reprises = Number(
            db.prepare('DELETE FROM playback_positions').run().changes
        );
        // Relu partout : l'hôte d'avant, dans n'importe quelle colonne de texte, et rien n'est gardé.
        const tables = db
            .prepare(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '%fts%'"
            )
            .all()
            .map((t) => t.name);
        for (const t of tables)
            for (const c of db
                .prepare(`PRAGMA table_info(${t})`)
                .all()
                .filter((x) => /TEXT/i.test(x.type)))
                for (const h of hotes)
                    if (
                        db
                            .prepare(
                                `SELECT 1 FROM ${t} WHERE instr("${c.name}", ?) > 0 LIMIT 1`
                            )
                            .get(h)
                    )
                        throw new Error(
                            `l’adresse d’avant est encore dans ${t}.${c.name}`
                        );
        db.exec('COMMIT');
        return { comptes: comptes.length, fiches, reprises };
    } finally {
        // Une erreur avant COMMIT : la base se ferme sans rien garder.
        db.close();
    }
}

/** Sans archive, ni « depuis le début », ni une émission passée à revoir. */
function archiver(profil, jours) {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(profil, 'databases', 'iptvnator.db'));
    try {
        db.exec('PRAGMA busy_timeout = 5000');
        return Number(
            db
                .prepare(
                    "UPDATE content SET tv_archive = 1, tv_archive_duration = ? WHERE type = 'live'"
                )
                .run(jours).changes
        );
    } finally {
        db.close();
    }
}

/** Le guide de ce PC, le même que celui du fournisseur (104 ms chez lui, 1 ms ici) : sans lui, une chaîne ouverte n'a rien à montrer en l'attendant. */
function guider(profil) {
    const { DatabaseSync } = require('node:sqlite');
    const { GUIDES, programme } = require('./chaine-serveur.cjs');
    const db = new DatabaseSync(path.join(profil, 'databases', 'iptvnator.db'));
    const lu = (t) => Buffer.from(t, 'base64').toString('utf8');
    const iso = (s) => new Date(Number(s) * 1000).toISOString();
    try {
        db.exec('PRAGMA busy_timeout = 5000');
        db.exec('BEGIN IMMEDIATE');
        // Le nombre écrit dans le texte : donné à part, node le passe en réel, et « 5 % 97.0 » s’écrit « 5.0 ».
        const chaines = Number(
            db
                .prepare(
                    `UPDATE content SET epg_channel_id = 'mesure.' || (xtream_id % ${GUIDES}) WHERE type = 'live'`
                )
                .run().changes
        );
        const guide = db.prepare(
            "INSERT INTO epg_channels (id, display_name, source_url) VALUES (?, ?, 'mesure')"
        );
        const emission = db.prepare(
            'INSERT INTO epg_programs (channel_id, start, stop, title, description) VALUES (?, ?, ?, ?, ?)'
        );
        for (let n = 0; n < GUIDES; n++) {
            guide.run(`mesure.${n}`, `Chaîne ${n}`);
            for (const e of programme(n, -72, 48))
                emission.run(
                    `mesure.${n}`,
                    iso(e.start_timestamp),
                    iso(e.stop_timestamp),
                    lu(e.title),
                    lu(e.description)
                );
        }
        db.exec('COMMIT');
        return chaines;
    } finally {
        // Une erreur avant COMMIT : la base se ferme sans rien garder.
        db.close();
    }
}

module.exports = { refuser, rebranche, brancher, archiver, guider };

if (require.main === module) {
    const [profil, port] = process.argv.slice(2);
    if (!profil || !/^\d+$/.test(port ?? '')) {
        console.error(
            'usage : node lecteur-brancher.cjs <profil de mesure> <port>'
        );
        process.exit(2);
    }
    try {
        const r = brancher(profil, port);
        console.log(
            `branché sur ce PC : ${r.comptes} compte, ${r.fiches} fiches gardées et ${r.reprises} reprises ôtées de la copie`
        );
        const jours = Number(process.env.SPEED_PROVIDER_ARCHIVE || 0);
        if (jours > 0)
            console.log(
                `${jours} jours d’archive sur ${archiver(profil, jours)} chaînes de la copie`
            );
        if (process.env.SPEED_PROVIDER_GUIDE === '1')
            console.log(
                `le guide de ce PC sur ${guider(profil)} chaînes de la copie`
            );
    } catch (e) {
        console.error(`REFUS : ${e.message}`);
        process.exit(4);
    }
}
