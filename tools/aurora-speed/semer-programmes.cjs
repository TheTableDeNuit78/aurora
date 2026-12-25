// The made-up guide of run-speed-locks.sh's part « programmes » (window 2, 24 Dec 2026, 5-DIRECT-LIGNES-… and 5-DIRECT-TUILES-PROGRAMME-300-MS-F6):
// every guide number of the copy's live channels gets four made-up programmes, the one on air an hour in and two hours from its end — it cannot
// change during a pass. The copy itself holds none: without them no channel of Direct would have a programme to show, and nothing to measure.
// NO SOURCE ADDRESS, on purpose: at start-up the app removes a guide whose address is not in its settings, and an address in the settings would be
// downloaded during the measure. pass.sh runs it just before the exe opens (SPEED_BEFORE_EXE); mirror-profile.cjs brings the true copy back after.
// AND 24 FAVORITES (window 6, 25 Dec 2026, 5-ACCUEIL-EN-COURS-GUIDE-DU-PC-F7): the Home's row « En direct » is turned on them, so each must be a channel with
// a guide number of its own, that no other gesture of the part shows (its programme would already be in memory). They replace the copy's live favorites.
//   node semer-programmes.cjs <profile>      0 written; 1 refused, nothing written; 2 usage
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const HOUR = 3600000;
/** Where each programme starts, in hours from now; each lasts three. */
const STARTS = [-4, -1, 2, 5];
const LASTS = 3;
/** As many as the Home's row shows (RAIL_ITEM_LIMIT, dashboard-rail.utils.ts): BELGIQUE HD and BELGIUM WL, French titles. */
const FAVORITES = 24;
const FAVORITES_FROM = 'BELGI';
/** One of measure-programmes.cjs's CATEGORIES. */
const NEVER_FROM = 'BELGIUM VL';

/** A copy made to measure or to test, never Hugo's data nor the reference copy, never one plugged on his online backup. */
function refusal(profile) {
    if (!/^profil-(mesure|essai)/.test(path.basename(path.resolve(profile))))
        return `ce n'est pas une copie de mesure : ${profile}`;
    if (fs.existsSync(path.join(profile, 'firebase-backup.json')))
        return 'cette copie est branchée à la sauvegarde en ligne';
    return '';
}

/** One channel per guide number that only these categories have ('' : any category), in the order of the list. */
function chooseFavorites(db, category) {
    const chosen = db
        .prepare(
            `SELECT min(x.id) AS id, x.xtream_id AS number, x.title, c.playlist_id AS playlist
             FROM content x JOIN categories c ON c.id = x.category_id
             WHERE x.type = 'live' AND trim(coalesce(x.epg_channel_id, '')) <> ''
             GROUP BY lower(trim(x.epg_channel_id))
             HAVING sum(instr(c.name, ?) = 0 OR instr(c.name, ?) > 0) = 0
             ORDER BY 1 LIMIT ?`
        )
        .all(category, NEVER_FROM, FAVORITES);
    if (chosen.length < FAVORITES)
        throw new Error(
            `REFUS : ${chosen.length} chaînes à mettre en favori dans « ${category} », il en faut ${FAVORITES}`
        );
    return chosen;
}

function sowFavorites(db, chosen, now) {
    db.exec("DELETE FROM favorites WHERE type = 'live'");
    const favorite = db.prepare(
        "INSERT INTO favorites (content_id, playlist_id, xtream_id, type, title, added_at, position) VALUES (?, ?, ?, 'live', ?, ?, 0)"
    );
    // The Home puts the last one added first: a second between two keeps the order of the list. Written as SQLite writes them.
    chosen.forEach(({ id, playlist, number, title }, i) =>
        favorite.run(
            id,
            playlist,
            number,
            title,
            new Date(now - i * 1000)
                .toISOString()
                .slice(0, 19)
                .replace('T', ' ')
        )
    );
}

function sow(profile, now = Date.now(), category = FAVORITES_FROM) {
    const refused = refusal(profile);
    if (refused) throw new Error(`REFUS : ${refused}`);
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(
        path.join(profile, 'databases', 'iptvnator.db')
    );
    try {
        db.exec('PRAGMA busy_timeout = 5000');
        if (db.prepare('SELECT count(*) AS n FROM epg_channels').get().n)
            throw new Error('REFUS : cette copie a déjà un guide');
        // One spelling per number: the app compares them without their capitals.
        const numbers = db
            .prepare(
                `SELECT min(trim(epg_channel_id)) AS id FROM content
                 WHERE type = 'live' AND trim(coalesce(epg_channel_id, '')) <> ''
                 GROUP BY lower(trim(epg_channel_id))`
            )
            .all();
        if (!numbers.length)
            throw new Error(
                'REFUS : aucune chaîne du Direct n’a de numéro de guide'
            );
        const chosen = chooseFavorites(db, category);
        const channel = db.prepare(
            "INSERT INTO epg_channels (id, display_name, source_url, updated_at) VALUES (?, ?, '', ?)"
        );
        const programme = db.prepare(
            'INSERT INTO epg_programs (channel_id, start, stop, title, description, category) VALUES (?, ?, ?, ?, ?, ?)'
        );
        const at = (hours) => new Date(now + hours * HOUR).toISOString();
        db.exec('BEGIN');
        numbers.forEach(({ id }, i) => {
            channel.run(id, `Chaîne de mesure ${i + 1}`, at(0));
            STARTS.forEach((start, n) =>
                programme.run(
                    id,
                    at(start),
                    at(start + LASTS),
                    `Émission ${i + 1}-${n + 1}`,
                    'Une émission inventée pour la mesure.',
                    'Mesure'
                )
            );
        });
        sowFavorites(db, chosen, now);
        db.exec('COMMIT');
        db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
        return {
            chaines: numbers.length,
            programmes: numbers.length * STARTS.length,
            favoris: chosen.length,
        };
    } finally {
        db.close();
    }
}

module.exports = { sow };

if (require.main === module) {
    const profile = process.argv[2];
    if (!profile) {
        console.error('usage : node semer-programmes.cjs <profil>');
        process.exit(2);
    }
    try {
        const { chaines, programmes, favoris } = sow(profile);
        console.log(
            `semé : ${programmes} émissions inventées sur ${chaines} numéros de guide, ${favoris} chaînes en favori`
        );
    } catch (e) {
        console.error(e.message);
        process.exit(1);
    }
}
