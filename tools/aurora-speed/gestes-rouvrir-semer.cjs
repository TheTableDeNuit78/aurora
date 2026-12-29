// La 4, 24 déc. 2026, 07:10 — ce que la série « rouvrir » (gestes-rouvrir.cjs) demande à la copie du profil d'une mesure, posé juste avant l'exe :
//   - les faux téléchargements de la 3e série (gestes-semer.cjs), et où en sont douze de ces films : la colonne « Où tu en es » a de quoi se remplir ;
//   - la fausse liste M3U de 10 000 chaînes (semer-m3u.cjs), six d'entre elles en favori, et un guide pour toutes : trois émissions et un logo chacune.
//     Un guide d'une seule chaîne répond avant la première image, et l'attente ne se verrait pas (run 51509870505) : le sien a une vraie taille ;
//   - la soirée de ces six favoris, pour « Ce soir à la télé » (la 8).
// Ses vraies chaînes n'ont rien ici : le fournisseur dit leurs émissions, comme chez lui (aucun guide dans sa base le 24 déc. 2026).
// Rien ne part du PC : la liste a des adresses mortes, le guide aucune, et ses logos sont écrits dedans. mirror-profile.cjs remet la copie après.
//   node gestes-rouvrir-semer.cjs <profil>      0 semé ; 1 refusé ; 2 usage
'use strict';
const path = require('node:path');
const { semer: semerTelechargements } = require('./gestes-semer.cjs');
const { sow: semerListe, TOTAL, GUIDE } = require('./semer-m3u.cjs');
const COMMENCES = 12;
const FAVORIS = 6;
const EMISSIONS = 3;
const HEURE = 3600000;
// Ce qui commence entre 18:00, ou l'heure qu'il est, et minuit (tonight-on-favorites.model.ts) ; la dernière, assez tard pour une mesure de fin de soirée.
const SOIREE = [
    [20, 0],
    [21, 30],
    [23, 45],
];
const LOGO =
    'data:image/svg+xml,' +
    encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" rx="12" fill="#7c5cff"/></svg>'
    );

/** Où en sont les plus gros films de la 3e série, ceux que la liste montre d'abord : commencés, jamais finis. D'il y a un mois : « Reprendre » de l'Accueil
 * n'en change pas. */
function semerPositions(db) {
    const poser = db.prepare(
        `INSERT OR IGNORE INTO playback_positions (playlist_id, content_xtream_id, content_type, position_seconds, duration_seconds, updated_at)
         VALUES (?, ?, 'vod', ?, 6000, datetime('now', '-30 days'))`
    );
    const films = db
        .prepare(
            "SELECT playlist_id AS compte, xtream_id AS film FROM downloads WHERE content_type = 'vod' AND status = 'completed' ORDER BY total_bytes DESC, id LIMIT ?"
        )
        .all(COMMENCES);
    films.forEach(({ compte, film }, i) =>
        poser.run(compte, film, 600 + i * 300)
    );
    return films.length;
}

/** Le guide de la liste : une chaîne y porte son nom pour numéro, ce que l'app demande quand la liste n'en donne aucun (channel-epg-lookup.util.ts). */
function semerGuide(db, chaines, maintenant) {
    const chaine = db.prepare(
        'INSERT OR REPLACE INTO epg_channels (id, display_name, icon_url, source_url) VALUES (?, ?, ?, ?)'
    );
    const emission = db.prepare(
        'INSERT OR IGNORE INTO epg_programs (channel_id, start, stop, title, source_url) VALUES (?, ?, ?, ?, ?)'
    );
    // Quatre heures chacune, celle d'à présent à sa moitié : elle dure encore quand la page a avancé l'heure à chaque geste. Une avant, une après,
    // pas plus : à dix, le semis prenait 10 s à chaque passage (l'index de recherche et sept autres à chaque ligne).
    const bornes = Array.from({ length: EMISSIONS + 1 }, (_, i) =>
        new Date(maintenant + 4 * (i - EMISSIONS / 2) * HEURE).toISOString()
    );
    for (const { name } of chaines) {
        chaine.run(name, name, LOGO, GUIDE);
        for (let i = 0; i < EMISSIONS; i++)
            emission.run(
                name,
                bornes[i],
                bornes[i + 1],
                `Émission ${i + 1} de ${name}`,
                GUIDE
            );
    }
}

/** Le soir même et le lendemain : une mesure peut passer minuit. Cinq minutes chacune : « en ce moment » reste l'émission du guide, presque toujours. */
function semerSoirees(db, favoris, maintenant) {
    const emission = db.prepare(
        'INSERT OR IGNORE INTO epg_programs (channel_id, start, stop, title, source_url) VALUES (?, ?, ?, ?, ?)'
    );
    for (const { name } of favoris)
        for (const jour of [0, 1])
            for (const [heure, minute] of SOIREE) {
                const debut = new Date(maintenant);
                debut.setDate(debut.getDate() + jour);
                debut.setHours(heure, minute, 0, 0);
                emission.run(
                    name,
                    debut.toISOString(),
                    new Date(debut.getTime() + HEURE / 12).toISOString(),
                    `Ce soir à ${heure} h sur ${name}`,
                    GUIDE
                );
            }
}

function semer(profil, maintenant = Date.now()) {
    // Les deux refusent ce qui n'est pas une copie de mesure, avant d'écrire quoi que ce soit.
    semerTelechargements(profil);
    semerListe(profil);
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(profil, 'databases', 'iptvnator.db'));
    try {
        db.exec('PRAGMA busy_timeout = 5000');
        // Cette connexion seule : à 2 Mo, les index du guide sortent du cache à chaque ligne.
        db.exec('PRAGMA cache_size = -65536');
        db.exec('BEGIN IMMEDIATE');
        const commences = semerPositions(db);
        const { id, payload } = db
            .prepare("SELECT id, payload FROM playlists WHERE type = 'm3u-url'")
            .get();
        const liste = JSON.parse(payload);
        // La dernière entrée est un film : il n'a pas de guide.
        const chaines = liste.playlist.items.slice(0, TOTAL - 1);
        const favoris = chaines.slice(0, FAVORIS).map(({ url }) => url);
        db.prepare(
            'UPDATE playlists SET favorites = ?, payload = ? WHERE id = ?'
        ).run(
            JSON.stringify(favoris),
            JSON.stringify({ ...liste, favorites: favoris }),
            id
        );
        semerGuide(db, chaines, maintenant);
        semerSoirees(db, chaines.slice(0, FAVORIS), maintenant);
        db.exec('COMMIT');
        return { commences, favoris: favoris.length, chaines: chaines.length };
    } finally {
        db.close();
    }
}

module.exports = { semer, COMMENCES, FAVORIS, EMISSIONS, SOIREE };

if (require.main === module) {
    const profil = process.argv[2];
    if (!profil) {
        console.error('usage : node gestes-rouvrir-semer.cjs <profil>');
        process.exit(2);
    }
    try {
        const { commences, favoris, chaines } = semer(profil);
        console.log(
            `semé : ${commences} films commencés, ${chaines} chaînes et leur guide, ${favoris} en favori`
        );
    } catch (e) {
        console.error(e.message);
        process.exit(1);
    }
}
