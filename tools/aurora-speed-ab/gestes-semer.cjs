// La 8, 22 déc. 2026, 19:30 — de faux téléchargements dans la copie du profil d'une mesure, pour suite-3.cjs : 36 films, 3 séries (46 épisodes),
// 6 échecs. De petits fichiers dans son dossier « telechargements », des lignes dans sa base, une adresse qui ne répond pas (127.0.0.1:9).
// Rejouable : il remet ce qui manque, et rien d'autre ; mirror-profile.cjs efface tout au passage suivant.
//   node gestes-semer.cjs <profil>      avant l'exe (depart-gestes.sh, GESTES_SUITE=3) ; preparer(page, profil, quoi) : pendant, par la sonde
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const FILMS = 36;
const ECHECS = 6;
const SERIES = [[8, 8, 8], [10], [6, 6]];
const PREMIER = 900001; // des numéros à part, pour ne jamais toucher une vraie ligne
const JOUR = Date.UTC(2026, 11, 1, 12);
const deux = (n) => String(n).padStart(2, '0');
const quand = (minutes) =>
    new Date(JOUR - minutes * 60000)
        .toISOString()
        .slice(0, 19)
        .replace('T', ' ');
const image = (taille, chemin) =>
    chemin ? `https://image.tmdb.org/t/p/${taille}${chemin}` : undefined;

/** Une copie de mesure ou d'essai, jamais ses vraies données ni la copie de référence. */
function refuser(profil) {
    if (!/^profil-(mesure|essai)/.test(path.basename(path.resolve(profil))))
        return `ce n'est pas une copie de mesure : ${profil}`;
    if (fs.existsSync(path.join(profil, 'firebase-backup.json')))
        return 'cette copie est branchée à la sauvegarde en ligne';
    return '';
}

/** La fiche gardée avec le fichier, complète et fraîche : l'app n'a rien à demander (download-metadata-refresh.ts, isSparse et isFresh). */
function fiche(genre, p, episode) {
    const date = p.release_date || p.first_air_date || undefined;
    return JSON.stringify({
        version: 1,
        language: 'fr',
        mediaKind: genre,
        title: p.title || p.name,
        originalTitle: p.original_title || p.original_name || undefined,
        plot: p.overview,
        releaseDate: date,
        year: date ? Number(date.slice(0, 4)) : undefined,
        durationMinutes: p.runtime || undefined,
        genres: (p.genres || []).map((g) => g.name),
        rating: p.vote_average,
        posterUrl: image('w342', p.poster_path),
        backdropUrl: image('w1280', p.backdrop_path),
        tmdbId: p.id,
        providerCategoryId: '1',
        cast: (p.credits?.cast || []).slice(0, 20).map((a) => ({
            tmdbPersonId: a.id,
            name: a.name,
            role: a.character || undefined,
            profileUrl: image('w185', a.profile_path),
        })),
        episode,
        enrichedAt: new Date(Date.now() - 3600000).toISOString(),
    });
}

function semer(profil) {
    const refus = refuser(profil);
    if (refus) throw new Error(`REFUS : ${refus}`);
    const { DatabaseSync } = require('node:sqlite');
    const dossier = path.resolve(profil, 'telechargements');
    fs.mkdirSync(dossier, { recursive: true });
    const db = new DatabaseSync(path.join(profil, 'databases', 'iptvnator.db'));
    try {
        db.exec('PRAGMA busy_timeout = 5000');
        // (la 1, 19:36) La suite 3 retire un film du disque POUR DE VRAI, et une ligne venue de sa vraie base porte le chemin de son vrai film :
        // une seule, et rien ne part. profil-copie n'en a aucune le 22 déc. 2026 ; une copie refaite peut en avoir.
        const vraies = db
            .prepare('SELECT count(*) AS n FROM main.downloads WHERE id < ?')
            .get(PREMIER).n;
        if (vraies)
            throw new Error(
                `REFUS : la copie porte ${vraies} vrais téléchargements de Hugo, « Retirer du disque » pourrait ôter un vrai film`
            );
        // Les fiches TMDB, gardées à côté au 1er appel : « vider le cache » les ôte, l'appel d'après les remet.
        db.prepare('ATTACH DATABASE ? AS garde').run(
            path.resolve(profil, 'mesure-fiches.db')
        );
        db.exec(
            'CREATE TABLE IF NOT EXISTS garde.fiches AS SELECT * FROM main.tmdb_metadata'
        );
        const lues = (type) =>
            db
                .prepare(
                    "SELECT payload FROM garde.fiches WHERE media_type = ? AND language = 'fr-FR' AND lookup_key LIKE 'id:%' AND payload IS NOT NULL ORDER BY id"
                )
                .all(type)
                .map((r) => JSON.parse(r.payload))
                .filter(
                    (p) =>
                        p.overview &&
                        p.poster_path &&
                        (type === 'movie'
                            ? p.title
                            : p.name && p.number_of_seasons)
                );
        const films = lues('movie');
        const series = lues('tv');
        const compte = db
            .prepare(
                "SELECT id FROM playlists WHERE type = 'xtream' ORDER BY id LIMIT 1"
            )
            .get()?.id;
        if (!films.length || !series.length || !compte)
            throw new Error(
                `la copie n'a pas de quoi semer : ${films.length} films, ${series.length} séries, compte ${compte ? 'lu' : 'absent'}`
            );
        const poser = db.prepare(
            `INSERT OR IGNORE INTO main.downloads (id, playlist_id, xtream_id, content_type, series_xtream_id, season_number, episode_number, title, url, file_name, file_path, poster_url,
         metadata_snapshot, status, bytes_downloaded, total_bytes, error_message, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        let id = PREMIER;
        let poses = 0;
        const ligne = ({
            type,
            serie = null,
            saison = null,
            episode = null,
            titre,
            octets,
            affiche,
            gardee,
            rate,
            minutes,
        }) => {
            const nom = `mesure-${id}.mp4`;
            const fichier = rate ? null : path.join(dossier, nom);
            // La taille écrite est celle du fichier : « Retirer du disque » refuse un fichier d'une autre taille (download-file-deletion.ts).
            if (fichier && !fs.existsSync(fichier))
                fs.writeFileSync(fichier, Buffer.alloc(octets));
            poses += Number(
                poser.run(
                    id,
                    compte,
                    id,
                    type,
                    serie,
                    saison,
                    episode,
                    titre,
                    `http://127.0.0.1:9/${nom}`,
                    nom,
                    fichier,
                    affiche ?? null,
                    gardee,
                    rate ? 'failed' : 'completed',
                    rate ? 0 : octets,
                    octets,
                    rate ? 'Network error' : null,
                    quand(minutes),
                    quand(minutes)
                ).changes
            );
            id++;
        };
        db.exec('BEGIN IMMEDIATE');
        for (let i = 0; i < FILMS; i++) {
            const p = films[i % films.length];
            ligne({
                type: 'vod',
                titre: `Film de mesure ${deux(i + 1)}`,
                octets: (((i * 7 + 10) % FILMS) + 1) * 1000,
                affiche: image('w342', p.poster_path),
                gardee: fiche('movie', p),
                minutes: i,
            });
        }
        SERIES.forEach((saisons, s) => {
            const p = series[s % series.length];
            saisons.forEach((combien, n) => {
                for (let e = 1; e <= combien; e++)
                    ligne({
                        type: 'episode',
                        serie: PREMIER + 10000 + s,
                        saison: n + 1,
                        episode: e,
                        titre: `Série de mesure ${s + 1} - S${deux(n + 1)}E${deux(e)} - Épisode ${e}`,
                        octets: 5000 + e * 100,
                        affiche: image('w342', p.poster_path),
                        gardee: fiche('series', p, {
                            title: `Épisode ${e}`,
                            plot: p.overview,
                            seasonNumber: n + 1,
                            episodeNumber: e,
                        }),
                        minutes: FILMS + s * 100 + n * 20 + e,
                    });
            });
        });
        for (let i = 0; i < ECHECS; i++) {
            const p = films[(FILMS + i) % films.length];
            ligne({
                type: 'vod',
                titre: `Échec de mesure ${deux(i + 1)}`,
                octets: 9000,
                affiche: image('w342', p.poster_path),
                gardee: fiche('movie', p),
                rate: true,
                minutes: 1000 + i,
            });
        }
        const fiches = Number(
            db
                .prepare(
                    'INSERT OR IGNORE INTO main.tmdb_metadata SELECT * FROM garde.fiches'
                )
                .run().changes
        );
        db.exec('COMMIT');
        return { poses, fiches };
    } finally {
        db.close();
    }
}

/** Pendant la mesure, entre deux gestes. */
/** Une émission en cours, sur la 1re chaîne française montrée qui a un guide : « À la télé » de la Recherche la trouve (gestes-suite-4.cjs). */
const EMISSION = 'Titanic, l’émission de mesure';
function semerEmission(profil) {
    const refus = refuser(profil);
    if (refus) throw new Error(`REFUS : ${refus}`);
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(profil, 'databases', 'iptvnator.db'));
    try {
        db.exec('PRAGMA busy_timeout = 5000');
        const chaine = db
            .prepare(
                `SELECT content.epg_channel_id AS guide, content.title FROM content JOIN categories ON content.category_id = categories.id
         WHERE content.type = 'live' AND categories.hidden = 0 AND content.title LIKE 'FR%' AND content.epg_channel_id <> '' ORDER BY content.id LIMIT 1`
            )
            .get();
        if (!chaine)
            throw new Error(
                'aucune chaîne française avec un guide dans la copie'
            );
        const la = (heures) =>
            new Date(Date.now() + heures * 3600000).toISOString();
        db.prepare(
            "INSERT OR IGNORE INTO epg_channels (id, display_name, source_url) VALUES (?, ?, 'mesure')"
        ).run(chaine.guide, chaine.title);
        // Rejouée au 2e tour : une seule, jamais deux. Assez longue pour le décalage d'heure du fournisseur.
        db.prepare(
            "DELETE FROM epg_programs WHERE source_url = 'mesure'"
        ).run();
        db.prepare(
            "INSERT INTO epg_programs (channel_id, start, stop, title, source_url) VALUES (?, ?, ?, ?, 'mesure')"
        ).run(chaine.guide, la(-14), la(14), EMISSION);
        return chaine;
    } finally {
        db.close();
    }
}

/** Des chaînes au guide, comme dans le sien : la copie n'en a aucune, et lier une chaîne à son guide n'y trouverait rien (séries 2 et 5). */
const CHAINES_DU_GUIDE = ['TF1', 'TF1 4K', 'TF1 HD', 'TF1 Séries Films'];
function semerGuide(profil) {
    const refus = refuser(profil);
    if (refus) throw new Error(`REFUS : ${refus}`);
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(profil, 'databases', 'iptvnator.db'));
    try {
        db.exec('PRAGMA busy_timeout = 5000');
        const poser = db.prepare(
            "INSERT OR IGNORE INTO epg_channels (id, display_name, source_url) VALUES (?, ?, 'mesure')"
        );
        for (const nom of CHAINES_DU_GUIDE) poser.run(`mesure ${nom}`, nom);
    } finally {
        db.close();
    }
}

/** Ce qui s'écrit dans la base de la copie, entre deux gestes. */
const DANS_LA_BASE = {
    telechargements: semer,
    'emission-a-la-tele': semerEmission,
    'chaines-au-guide': semerGuide,
};

/** Dans la page, pour gestes-suite-5.cjs : rien ne s'écrit dans la base. */
const DANS_LA_PAGE = {
    // Le presse-papiers du PC est celui de Hugo : l'app croit copier. Un lien vide, ou aucun, ne pose pas la marque que le geste attend.
    'presse-papiers-ferme': () => {
        delete document.documentElement.dataset.mesureLien;
        navigator.clipboard.writeText = async (lien) => {
            if (lien) document.documentElement.dataset.mesureLien = '1';
        };
        document.execCommand = () => false;
    },
    // Les films vus, sous le nom que l'app leur donne : l'Historique sur « Films ».
    'noms-des-films': () => {
        window.mesureFilms = [
            ...document.querySelectorAll(
                'app-content-card .content-card__activation'
            ),
        ].map((e) => e.getAttribute('aria-label'));
    },
    // Une suggestion peut être une chaîne, et l'ouvrir la lirait : seule une du nom d'un film vu est marquée. Aucune : le geste se dit raté.
    'suggestion-d-un-film': () => {
        const films = new Set(window.mesureFilms);
        const film = [
            ...document.querySelectorAll('.fav-suggestions__item'),
        ].find((e) => films.has(e.getAttribute('title')));
        if (film) film.dataset.mesure = 'film';
    },
    // « Annuler » ne vit que 4 s (SOURCE_REMOVAL_UNDO_MS), la mesure peut en prendre plus : une minute, le temps de ces deux gestes.
    'compte-retenu': () => {
        window.mesureMinuterie ??= window.setTimeout;
        window.setTimeout = (f, ms, ...reste) =>
            window.mesureMinuterie(f, ms === 4000 ? 60000 : ms, ...reste);
    },
    'compte-rendu': () => {
        window.setTimeout = window.mesureMinuterie;
    },
};

async function preparer(page, profil, quoi) {
    if (Object.hasOwn(DANS_LA_BASE, quoi)) DANS_LA_BASE[quoi](profil);
    else if (Object.hasOwn(DANS_LA_PAGE, quoi))
        await page.evaluate(DANS_LA_PAGE[quoi]);
    else if (quoi === 'titres-caches')
        // Des noms que rien ne porte : aucun film ni aucune série ne se cache pour de vrai (xtream-hidden-titles.service.ts).
        await page.evaluate(() => {
            const noms = Array.from({ length: 20 }, (_, i) => ({
                type: i % 2 ? 'series' : 'vod',
                name: `Titre caché de mesure ${i + 1}`,
            }));
            localStorage.setItem('aurora-hidden-titles', JSON.stringify(noms));
            dispatchEvent(new Event('aurora-lists-taken'));
        });
    // (la 3, 24 déc.) Un mot du 1er favori montré, écrit dans la loupe sans Entrée : son groupe a donc toujours une carte.
    else if (quoi === 'mot-d-un-favori')
        await page.evaluate(() => {
            const nom = document
                .querySelector('app-content-card .content-card__activation')
                .getAttribute('aria-label');
            const loupe = document.querySelector(
                '#workspace-shell-search-input'
            );
            loupe.value = (nom.match(/\p{L}{4,}/u) ?? [nom])[0];
            loupe.dispatchEvent(new Event('input', { bubbles: true }));
        });
    // (la 1, 23 déc., 14:20) Le tri de Films, choisi dans sa liste comme à la souris ; il se garde dans la copie seulement.
    else if (quoi === 'films-par-nom' || quoi === 'films-par-date') {
        await page
            .locator('[data-test-id="catalog-sort-select"]')
            .first()
            .selectOption(quoi === 'films-par-nom' ? 'name-asc' : 'date-desc');
        await page
            .locator('app-grid-list mat-card[data-poster-flight]')
            .first()
            .waitFor({ state: 'visible', timeout: 20000 });
    } else throw new Error(`rien à préparer sous ce nom : ${quoi}`);
    await new Promise((r) => setTimeout(r, 700));
}

module.exports = {
    semer,
    semerEmission,
    preparer,
    DANS_LA_BASE,
    DANS_LA_PAGE,
    refuser,
    FILMS,
    ECHECS,
    SERIES,
};

if (require.main === module) {
    const profil = process.argv[2];
    if (!profil) {
        console.error('usage : node gestes-semer.cjs <profil>');
        process.exit(2);
    }
    try {
        const { poses, fiches } = semer(profil);
        console.log(
            `semé : ${poses} téléchargements, ${fiches} fiches remises`
        );
    } catch (e) {
        console.error(e.message);
        process.exit(1);
    }
}
