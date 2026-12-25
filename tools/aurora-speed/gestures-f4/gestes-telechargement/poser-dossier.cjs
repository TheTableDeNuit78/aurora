// La 4, 22 déc. 2026 — avant que l'exe s'ouvre, après brancher.cjs (la 5) : la copie du profil télécharge dans un dossier À ELLE, et sa liste est vide.
// Sans ce fichier d'autorisation, l'app écrirait dans le dossier « Téléchargements » de Windows, ou dans la copie de référence (elle y pointe).
//   node poser-dossier.cjs <profil de mesure>     code 0 : posé, et relu ; 4 : refusé, rien ne doit s'ouvrir
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { refuser } = require('../../lecteur-brancher.cjs');
const NOM = 'mesure-telechargements';

/** Le dossier que l'app dit avoir : le nôtre, dans une copie de mesure, et rien d'autre. */
const dossierDeMesure = (dossier) =>
    /[\\/]profil-(mesure|essai)[^\\/]*[\\/]mesure-telechargements$/.test(
        String(dossier ?? '')
    );

function poser(profil) {
    const refus = refuser(profil);
    if (refus) throw new Error(refus);
    const dossier = path.join(path.resolve(profil), NOM);
    if (!dossierDeMesure(dossier))
        throw new Error('ce dossier n’est pas celui d’une copie de mesure');
    fs.rmSync(dossier, { recursive: true, force: true });
    fs.mkdirSync(dossier);
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(profil, 'databases', 'iptvnator.db'));
    let lignes;
    try {
        db.exec('PRAGMA busy_timeout = 5000');
        lignes = Number(db.prepare('DELETE FROM downloads').run().changes);
        if (db.prepare('SELECT count(*) AS n FROM downloads').get().n)
            throw new Error('la liste des téléchargements n’est pas vide');
    } finally {
        db.close();
    }
    const autorise = path.join(
        profil,
        'user-data',
        'download-directory-authorization.json'
    );
    fs.mkdirSync(path.dirname(autorise), { recursive: true });
    fs.writeFileSync(
        autorise,
        JSON.stringify({ directory: dossier, version: 1 })
    );
    if (JSON.parse(fs.readFileSync(autorise, 'utf8')).directory !== dossier)
        throw new Error('le dossier autorisé n’est pas le bon');
    return { lignes, dossier };
}

module.exports = { poser, dossierDeMesure, NOM };

if (require.main === module) {
    const [profil] = process.argv.slice(2);
    if (!profil) {
        console.error('usage : node poser-dossier.cjs <profil de mesure>');
        process.exit(2);
    }
    try {
        const r = poser(profil);
        console.log(
            `téléchargements dans ${path.basename(path.dirname(r.dossier))}/${NOM} ; ${r.lignes} ligne ôtée de la liste`
        );
    } catch (e) {
        console.error(`REFUS : ${e.message}`);
        process.exit(4);
    }
}
