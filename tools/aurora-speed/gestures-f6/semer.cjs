// La 6, 22 déc. 2026 — la source M3U de la copie du profil d'une mesure devient une fausse liste : 10 000 chaînes en 100 groupes, pour la sonde des
// gestes de la suite 4 (lignes 80, 81 et 133). La sienne n'a que 4 chaînes : aucune lenteur ne s'y verrait. Chaque adresse est morte, sur ce PC
// (127.0.0.1:9) : rien ne part chez personne, ni la liste, ni un guide, ni une chaîne. mirror-profile.cjs remet la vraie copie au passage suivant.
// pass.sh l'appelle juste avant l'exe (SPEED_BEFORE_EXE).
//   node semer.cjs <profil>      codes : 0 semée ; 1 refus, rien d'écrit ; 2 usage
'use strict';
const fs = require('node:fs');
const path = require('node:path');
/** Une copie de mesure ou d'essai, jamais ses vraies données ni la copie de référence. */
function refuser(profil) {
    if (!/^profil-(mesure|essai)/.test(path.basename(path.resolve(profil))))
        return `ce n'est pas une copie de mesure : ${profil}`;
    if (fs.existsSync(path.join(profil, 'firebase-backup.json')))
        return 'cette copie est branchée à la sauvegarde en ligne';
    return '';
}
const GROUPES = 100;
const PAR_GROUPE = 100;
const MORTE = 'http://127.0.0.1:9';
const NOM = 'Liste de mesure';
const chiffres = (n, combien) => String(n).padStart(combien, '0');
/** Les mêmes clés, vidées : une chaîne garde la forme que l'app a écrite, sans rien garder de la sienne. */
const vider = (o) =>
    Object.fromEntries(
        Object.entries(o ?? {}).map(([k, v]) => [
            k,
            typeof v === 'string'
                ? ''
                : v && typeof v === 'object'
                  ? vider(v)
                  : v,
        ])
    );

function chaines(modele) {
    const vide = vider(modele);
    return Array.from({ length: GROUPES * PAR_GROUPE }, (_, i) => {
        const n = i + 1;
        // Never in the order of the names: « Nom (A→Z) » would change nothing on the screen (window 2, 24 Dec 2026). 7919 is prime: each number once.
        const name = `Chaîne ${chiffres(((n * 7919) % (GROUPES * PAR_GROUPE)) + 1, 5)}`;
        const title = `Groupe ${chiffres(Math.floor(i / PAR_GROUPE) + 1, 3)}`;
        const url = `${MORTE}/${n}.ts`;
        return {
            ...vide,
            id: `mesure-${chiffres(n, 5)}`,
            name,
            tvg: { ...vide.tvg, name },
            group: { title },
            url,
            raw: `#EXTINF:-1 group-title="${title}",${name}\n${url}`,
            line: n * 2,
        };
    });
}

function semer(profil) {
    const refus = refuser(profil);
    if (refus) throw new Error(`REFUS : ${refus}`);
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(profil, 'databases', 'iptvnator.db'));
    try {
        db.exec('PRAGMA busy_timeout = 5000');
        const sources = db
            .prepare("SELECT id, payload FROM playlists WHERE type = 'm3u-url'")
            .all();
        if (sources.length !== 1)
            throw new Error(
                `REFUS : ${sources.length} sources M3U dans la copie, une seule attendue`
            );
        const [{ id, payload }] = sources;
        const avant = JSON.parse(payload);
        const modele = avant.playlist?.items?.[0];
        if (!modele?.group || !modele.tvg || typeof modele.url !== 'string')
            throw new Error(
                'REFUS : la forme d’une chaîne a changé, semer.cjs est à revoir'
            );
        const items = chaines(modele);
        const apres = {
            ...avant,
            title: NOM,
            filename: NOM,
            count: items.length,
            url: `${MORTE}/liste.m3u`,
            autoRefresh: false,
            playlist: {
                ...avant.playlist,
                header: { attrs: {}, raw: '#EXTM3U' },
                items,
            },
            ...Object.fromEntries(
                [
                    'favorites',
                    'recentlyViewed',
                    'epgUrls',
                    'detectedEpgUrls',
                    'manualEpgUrls',
                    'disabledEpgUrls',
                ]
                    .filter((k) => k in avant)
                    .map((k) => [k, []])
            ),
        };
        const ecrites = db
            .prepare(
                `UPDATE playlists SET name = ?, url = ?, count = ?, autoRefresh = 0, epg_urls = '[]', detected_epg_urls = '[]', manual_epg_urls = '[]', disabled_epg_urls = '[]',
           favorites = '[]', recently_viewed = '[]', payload = ? WHERE id = ?`
            )
            .run(
                NOM,
                apres.url,
                items.length,
                JSON.stringify(apres),
                id
            ).changes;
        if (Number(ecrites) !== 1)
            throw new Error(
                `REFUS : ${ecrites} lignes écrites, une seule attendue`
            );
        return { chaines: items.length, groupes: GROUPES };
    } finally {
        db.close();
    }
}

module.exports = { semer, commande, chaines, GROUPES, PAR_GROUPE, NOM, MORTE };

if (require.main === module) commande(process.argv[2]);

/** La ligne de commande ; aussi appelée par le petit semer.cjs que depart.sh écrit à côté de la sonde. */
function commande(profil) {
    if (!profil) {
        console.error('usage : node semer.cjs <profil>');
        process.exit(2);
    }
    try {
        const r = semer(profil);
        console.log(`semée : ${r.chaines} chaînes en ${r.groupes} groupes`);
    } catch (e) {
        console.error(e.message);
        process.exit(1);
    }
}
