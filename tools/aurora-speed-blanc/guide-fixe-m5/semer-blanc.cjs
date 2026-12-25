// La 1, 25 déc. 2026 (Hugo #2910) — JETABLE : un guide inventé dans le profil d'un passage à blanc, sur GitHub (faire-blanc.cjs). Une émission par
// heure et par chaîne, de 12 h avant à 36 h après, dont des « Journal » et des « Film » que la sonde du Guide cherche. Sans adresse de source,
// exprès : l'app efface au démarrage un guide dont l'adresse n'est pas dans ses réglages.
//   node semer-blanc.cjs <profil>
'use strict';
const path = require('node:path');
const HEURE = 3600000;
const TITRES = ['Journal du soir', 'Film : la grande évasion', 'Météo', 'Magazine de la maison', 'Série : les voisins', 'Film : le dernier train', 'Documentaire', 'Jeu'];

function semer(profil, maintenant = Date.now()) {
    if (!/[\\/]\.aurora[\\/]profil-mesure-[^\\/]+$/.test(path.resolve(profil))) throw new Error('REFUS : ce n’est pas le profil d’une mesure');
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(profil, 'databases', 'iptvnator.db'));
    try {
        const ids = db
            .prepare("SELECT min(trim(epg_channel_id)) AS id FROM content WHERE type = 'live' AND trim(coalesce(epg_channel_id, '')) <> '' GROUP BY lower(trim(epg_channel_id))")
            .all();
        if (!ids.length) throw new Error('REFUS : aucune chaîne n’a de numéro de guide');
        const chaine = db.prepare("INSERT INTO epg_channels (id, display_name, source_url, updated_at) VALUES (?, ?, '', ?)");
        const emission = db.prepare('INSERT INTO epg_programs (channel_id, start, stop, title, description, category) VALUES (?, ?, ?, ?, ?, ?)');
        const debut = Math.floor(maintenant / HEURE) * HEURE - 12 * HEURE;
        const a = (n) => new Date(debut + n * HEURE).toISOString();
        db.exec('BEGIN');
        ids.forEach(({ id }, i) => {
            chaine.run(id, `Chaîne ${i + 1}`, new Date(maintenant).toISOString());
            for (let n = 0; n < 48; n++) emission.run(id, a(n), a(n + 1), `${TITRES[(i + n) % TITRES.length]} ${i + 1}-${n + 1}`, 'Une émission inventée.', 'Mesure');
        });
        db.exec('COMMIT');
        db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
        return { chaines: ids.length, emissions: ids.length * 48 };
    } finally {
        db.close();
    }
}
module.exports = { semer };

if (require.main === module) {
    try {
        console.log(JSON.stringify(semer(process.argv[2])));
    } catch (e) {
        console.error(e.message);
        process.exit(1);
    }
}
