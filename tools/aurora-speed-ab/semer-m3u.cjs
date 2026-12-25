// The made-up list of run-speed-locks.sh's part « m3u » (window 8, 23 Dec 2026; the 10,000 channels are window 6's): the one M3U source of the pass's
// copy of the profile becomes 10,000 channels in 100 groups and, last, a film (.mp4: the app opens its sheet) — Hugo's own list has 4 channels, no
// slowness would show there. Every address is dead, on this PC (127.0.0.1:9): nothing leaves, neither the list, nor a guide, nor a channel.
// pass.sh runs it just before the exe opens (SPEED_BEFORE_EXE); mirror-profile.cjs brings the true copy back at the next pass.
//   node semer-m3u.cjs <profile>      0 written; 1 refused, nothing written; 2 usage
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const GROUPS = 100;
const PER_GROUP = 100;
const TOTAL = GROUPS * PER_GROUP + 1;
const DEAD = 'http://127.0.0.1:9';
const LIST = 'Liste de mesure';
const FILM = 'Film de mesure';
// The source of its made-up guide, and the list's own: at its start the app wipes the guide of a source no list names (reconcileEpgSources), and this
// one was gone before the first gesture (window 4, 24 Dec 2026, 08:39). Not an address: the app keeps it and never fetches it (isRemoteEpgSourceUrl).
const GUIDE = 'mesure';
const NUMBER = (n) => `Chaîne ${String(n).padStart(5, '0')}`;
// The list on the side shows one of its two ends: its first rows, or those next to the film. A programme for them, not for 10,000.
const ENDS = 40;
const EMPTIED = [
    'favorites',
    'recentlyViewed',
    'epgUrls',
    'detectedEpgUrls',
    'manualEpgUrls',
    'disabledEpgUrls',
];

/** A copy made to measure or to test, never Hugo's data nor the reference copy, never one plugged on his online backup. */
function refusal(profile) {
    if (!/^profil-(mesure|essai)/.test(path.basename(path.resolve(profile))))
        return `ce n'est pas une copie de mesure : ${profile}`;
    if (fs.existsSync(path.join(profile, 'firebase-backup.json')))
        return 'cette copie est branchée à la sauvegarde en ligne';
    return '';
}

/** The same keys, emptied: a channel keeps the shape the app wrote, and nothing of Hugo's. */
const emptied = (o) =>
    Object.fromEntries(
        Object.entries(o ?? {}).map(([k, v]) => [
            k,
            typeof v === 'string'
                ? ''
                : v && typeof v === 'object'
                  ? emptied(v)
                  : v,
        ])
    );

function entries(model) {
    const empty = emptied(model);
    const entry = (n, id, name, title, url) => ({
        ...empty,
        id,
        name,
        tvg: { ...empty.tvg, name },
        group: { title },
        url,
        raw: `#EXTINF:-1 group-title="${title}",${name}\n${url}`,
        line: n * 2,
    });
    const channels = Array.from({ length: TOTAL - 1 }, (_, i) => {
        const digits = String(i + 1).padStart(5, '0');
        const group = String(Math.floor(i / PER_GROUP) + 1).padStart(3, '0');
        return entry(
            i + 1,
            `mesure-${digits}`,
            `Chaîne ${digits}`,
            `Groupe ${group}`,
            `${DEAD}/${i + 1}.ts`
        );
    });
    return [
        ...channels,
        entry(TOTAL, 'mesure-film', FILM, 'Films', `${DEAD}/film.mp4`),
    ];
}

/** A programme on the air, all day: the « i » of a channel's row opens it (line 77 of the inventory, window 1, 24 Dec 2026). */
function onAir(db) {
    const at = (hours) => new Date(Date.now() + hours * 3600000).toISOString();
    const channel = db.prepare(
        'INSERT OR IGNORE INTO epg_channels (id, display_name, source_url) VALUES (?, ?, ?)'
    );
    const programme = db.prepare(
        'INSERT INTO epg_programs (channel_id, start, stop, title, description, source_url) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (let n = 1; n < TOTAL; n++) {
        if (n > ENDS && n < TOTAL - ENDS) continue;
        channel.run(NUMBER(n), NUMBER(n), GUIDE);
        programme.run(
            NUMBER(n),
            at(-14),
            at(14),
            `Émission de mesure ${n}`,
            'Le résumé d’une émission de mesure, sur une ligne ou deux.',
            GUIDE
        );
    }
}

function sow(profile) {
    const refused = refusal(profile);
    if (refused) throw new Error(`REFUS : ${refused}`);
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(
        path.join(profile, 'databases', 'iptvnator.db')
    );
    try {
        db.exec('PRAGMA busy_timeout = 5000');
        const sources = db
            .prepare("SELECT id, payload FROM playlists WHERE type = 'm3u-url'")
            .all();
        if (sources.length !== 1)
            throw new Error(
                `REFUS : ${sources.length} sources M3U dans la copie, une seule attendue`
            );
        const before = JSON.parse(sources[0].payload);
        const model = before.playlist?.items?.[0];
        if (!model?.group || !model.tvg || typeof model.url !== 'string')
            throw new Error(
                'REFUS : la forme d’une chaîne a changé, semer-m3u.cjs est à revoir'
            );
        const after = {
            ...before,
            title: LIST,
            filename: LIST,
            count: TOTAL,
            url: `${DEAD}/liste.m3u`,
            autoRefresh: false,
            playlist: {
                ...before.playlist,
                header: { attrs: {}, raw: '#EXTM3U' },
                items: entries(model),
            },
            ...Object.fromEntries(
                EMPTIED.filter((k) => k in before).map((k) => [k, []])
            ),
            epgUrls: [GUIDE],
        };
        db.prepare(
            `UPDATE playlists SET name = ?, url = ?, count = ?, autoRefresh = 0, epg_urls = ?, detected_epg_urls = '[]',
               manual_epg_urls = '[]', disabled_epg_urls = '[]', favorites = '[]', recently_viewed = '[]', payload = ? WHERE id = ?`
        ).run(
            LIST,
            after.url,
            TOTAL,
            JSON.stringify(after.epgUrls),
            JSON.stringify(after),
            sources[0].id
        );
        onAir(db);
    } finally {
        db.close();
    }
}

module.exports = { sow, TOTAL, GUIDE };

if (require.main === module) {
    const profile = process.argv[2];
    if (!profile) {
        console.error('usage : node semer-m3u.cjs <profil>');
        process.exit(2);
    }
    try {
        sow(profile);
        console.log(`semée : ${TOTAL} entrées, la dernière est un film`);
    } catch (e) {
        console.error(e.message);
        process.exit(1);
    }
}
