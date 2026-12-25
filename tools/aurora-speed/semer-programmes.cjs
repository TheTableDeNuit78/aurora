// The made-up guide of run-speed-locks.sh's part « programmes » (window 2, 24 Dec 2026, 5-DIRECT-LIGNES-… and 5-DIRECT-TUILES-PROGRAMME-300-MS-F6):
// every guide number of the copy's live channels gets four made-up programmes, the one on air an hour in and two hours from its end — it cannot
// change during a pass. The copy itself holds none: without them no channel of Direct would have a programme to show, and nothing to measure.
// NO SOURCE ADDRESS, on purpose: at start-up the app removes a guide whose address is not in its settings, and an address in the settings would be
// downloaded during the measure. pass.sh runs it just before the exe opens (SPEED_BEFORE_EXE); mirror-profile.cjs brings the true copy back after.
//   node semer-programmes.cjs <profile>      0 written; 1 refused, nothing written; 2 usage
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const HOUR = 3600000;
/** Where each programme starts, in hours from now; each lasts three. */
const STARTS = [-4, -1, 2, 5];
const LASTS = 3;

/** A copy made to measure or to test, never Hugo's data nor the reference copy, never one plugged on his online backup. */
function refusal(profile) {
    if (!/^profil-(mesure|essai)/.test(path.basename(path.resolve(profile))))
        return `ce n'est pas une copie de mesure : ${profile}`;
    if (fs.existsSync(path.join(profile, 'firebase-backup.json')))
        return 'cette copie est branchée à la sauvegarde en ligne';
    return '';
}

function sow(profile, now = Date.now()) {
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
        db.exec('COMMIT');
        db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
        return {
            chaines: numbers.length,
            programmes: numbers.length * STARTS.length,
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
        const { chaines, programmes } = sow(profile);
        console.log(
            `semé : ${programmes} émissions inventées sur ${chaines} numéros de guide`
        );
    } catch (e) {
        console.error(e.message);
        process.exit(1);
    }
}
