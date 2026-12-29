// La 4, 22 déc. 2026 — le faux fournisseur des gestes de lecture (lignes 4, 23, 55, 108, 109), sur le banc de la 5 (gestes-lecteur) : le même film de
// CE PC (`node ../../lecteur-serveur.cjs --films` le fabrique), plus les épisodes d'une série et des comptes neufs.
//   node serveur.cjs <port>           sert, jusqu'à ce qu'on l'arrête ; « prêt » quand il écoute
// Le compte de la copie : ses fiches seulement ; tout le reste est une panne (503), et la copie garde son catalogue tel quel.
// Un compte « mesure-… » : un petit catalogue, et `get_series` retenu jusqu'à /mesure?lacher=<compte>, pour que l'écran de chargement reste.
// Un seul serveur pour toute la série : /mesure?neuf=1, en tête de chaque passage, oublie les comptes lâchés (la série du 26 déc. à 07:48 est
// tombée à son 2e passage : « mesure-1 », lâché au 1er, n'était plus retenu, et son écran de chargement passait sans attendre).
// Jamais une adresse écrite dans la sortie : celles de l'app portent le nom et le mot de passe du compte.
'use strict';
const fs = require('node:fs');
const http = require('node:http');
const { FILM, plageDe } = require('../../lecteur-serveur.cjs');
const SECONDES = 300;
const SAISONS = 3;
// Une longue saison (la 7, 23 déc. 2026) : avec six épisodes, rebâtir toute la saison au clic ne se verrait pas dans les temps.
const EPISODES = 300;
const NEUF = /^mesure-\d+$/;

const titreEpisode = (saison, n) => `Épisode ${n} de la saison ${saison}`;
const idEpisode = (serie, saison, n) => serie * 10000 + saison * 1000 + n;

function compteDe(maintenant) {
    const s = Math.floor(maintenant / 1000);
    return {
        user_info: {
            auth: 1,
            status: 'Active',
            message: '',
            exp_date: String(s + 86400 * 90),
            is_trial: '0',
            active_cons: '0',
            max_connections: '1',
            created_at: '1700000000',
            allowed_output_formats: ['m3u8', 'ts'],
        },
        server_info: {
            url: '127.0.0.1',
            server_protocol: 'http',
            timezone: 'Europe/Paris',
            timestamp_now: s,
        },
    };
}

function film(id) {
    const name = `Film de mesure ${id}`;
    return {
        info: {
            name,
            o_name: name,
            plot: 'Un film fabriqué sur ce PC pour mesurer la lecture.',
            movie_image: '',
            genre: '',
            releasedate: '2026-12-22',
            duration_secs: SECONDES,
            duration: '00:05:00',
            video: { codec_name: 'h264', width: 1920, height: 1080 },
            audio: { codec_name: 'aac', channels: 2 },
            bitrate: 4000,
        },
        movie_data: {
            stream_id: id,
            name,
            added: '1700000000',
            category_id: '1',
            container_extension: 'mp4',
            custom_sid: '',
            direct_source: '',
        },
    };
}

/** Trois longues saisons : le bandeau du plein écran les montre toutes (quatre au plus), et chaque titre dit sa saison. */
function serie(id) {
    const rang = (n) => Array.from({ length: n }, (_, i) => i + 1);
    const episode = (saison) => (n) => ({
        id: String(idEpisode(id, saison, n)),
        episode_num: n,
        title: titreEpisode(saison, n),
        container_extension: 'mp4',
        info: {
            duration_secs: SECONDES,
            duration: '00:05:00',
            plot: '',
            movie_image: '',
        },
        custom_sid: '',
        added: '1700000000',
        season: saison,
        direct_source: '',
    });
    return {
        seasons: rang(SAISONS).map((s) => ({
            id: s,
            season_number: s,
            name: `Saison ${s}`,
            episode_count: EPISODES,
            air_date: '',
            overview: '',
            cover: '',
            cover_big: '',
        })),
        info: {
            name: `Série de mesure ${id}`,
            cover: '',
            plot: 'Une série fabriquée sur ce PC pour mesurer la lecture.',
            cast: '',
            director: '',
            genre: '',
            releaseDate: '2026-12-22',
            last_modified: '1700000000',
            rating: '',
            rating_5based: 0,
            backdrop_path: [],
            youtube_trailer: '',
            episode_run_time: '5',
            category_id: '1',
        },
        episodes: Object.fromEntries(
            rang(SAISONS).map((s) => [
                String(s),
                rang(EPISODES).map(episode(s)),
            ])
        ),
    };
}

/** Le petit catalogue d'un compte neuf : une catégorie et trois titres de chaque sorte. */
const CATALOGUE = (() => {
    const categorie = (nom) => [
        { category_id: '1', category_name: nom, parent_id: 0 },
    ];
    const trois = (faire) => [1, 2, 3].map(faire);
    return {
        get_live_categories: categorie('Chaînes de mesure'),
        get_vod_categories: categorie('Films de mesure'),
        get_series_categories: categorie('Séries de mesure'),
        get_live_streams: trois((n) => ({
            num: n,
            name: `Chaîne de mesure ${n}`,
            stream_type: 'live',
            stream_id: 900 + n,
            stream_icon: '',
            epg_channel_id: null,
            added: '1700000000',
            category_id: '1',
            custom_sid: '',
            tv_archive: 0,
            direct_source: '',
            tv_archive_duration: 0,
        })),
        get_vod_streams: trois((n) => ({
            num: n,
            name: `Film de mesure ${n}`,
            stream_type: 'movie',
            stream_id: 910 + n,
            stream_icon: '',
            rating: '',
            rating_5based: 0,
            added: '1700000000',
            category_id: '1',
            container_extension: 'mp4',
            custom_sid: '',
            direct_source: '',
        })),
        get_series: trois((n) => ({
            num: n,
            name: `Série de mesure ${n}`,
            series_id: 920 + n,
            cover: '',
            plot: '',
            cast: '',
            director: '',
            genre: '',
            releaseDate: '',
            last_modified: '1700000000',
            rating: '',
            rating_5based: 0,
            backdrop_path: [],
            youtube_trailer: '',
            episode_run_time: '5',
            category_id: '1',
        })),
    };
})();

/** Ce que répond un serveur Xtream, pour le peu que l'app demande ici. `null` : une panne (503). */
function repondre(action, q, maintenant = Date.now()) {
    if (!action || action === 'get_account_info') return compteDe(maintenant);
    if (action === 'get_vod_info') return film(Number(q.get('vod_id')));
    if (action === 'get_series_info') return serie(Number(q.get('series_id')));
    return NEUF.test(q.get('username') ?? '')
        ? (CATALOGUE[action] ?? null)
        : null;
}

/** Un film ou un épisode, en mp4 seulement : le seul fichier de ce banc. */
const fichierDe = (chemin) =>
    /^\/(movie|series)\/[^/]+\/[^/]+\/\d+\.mp4$/.test(chemin) ? FILM : null;

function servir(port) {
    const etat = { fiches: 0, films: 0, pannes: 0, inconnus: 0 };
    const laches = new Set();
    const retenues = new Map();
    const tete = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': '*',
        'Access-Control-Expose-Headers': '*',
        'Cache-Control': 'no-store',
    };
    const serveur = http.createServer((q, r) => {
        const u = new URL(q.url, 'http://127.0.0.1');
        const json = (code, o) =>
            r
                .writeHead(code, {
                    ...tete,
                    'Content-Type': 'application/json',
                })
                .end(JSON.stringify(o));
        if (q.method === 'OPTIONS') return r.writeHead(204, tete).end();
        if (u.pathname === '/mesure') {
            // Un passage commence : ses comptes neufs portent les mêmes noms qu'au passage d'avant, et doivent être retenus encore.
            if (u.searchParams.has('neuf')) laches.clear();
            const compte = u.searchParams.get('lacher');
            if (compte) {
                laches.add(compte);
                for (const repondreMaintenant of retenues.get(compte) ?? [])
                    repondreMaintenant();
                retenues.delete(compte);
            }
            return json(200, {
                ...etat,
                retenus: [...retenues]
                    .filter(([, d]) => d.size)
                    .map(([c]) => c),
            });
        }
        if (u.pathname === '/player_api.php') {
            const action = u.searchParams.get('action');
            const compte = u.searchParams.get('username') ?? '';
            const o = repondre(action, u.searchParams);
            if (/_info$/.test(action ?? '') && action !== 'get_account_info')
                etat.fiches++;
            if (!o) etat.pannes++;
            const dire = () => (o ? json(200, o) : json(503, {}));
            if (
                action !== 'get_series' ||
                !NEUF.test(compte) ||
                laches.has(compte)
            )
                return dire();
            const attente = retenues.get(compte) ?? new Set();
            retenues.set(compte, attente.add(dire));
            // « Arrêter » coupe la demande : elle s'oublie, personne n'attend plus sa réponse.
            return void r.on('close', () => attente.delete(dire));
        }
        const fichier = fichierDe(u.pathname);
        if (!fichier) {
            etat.inconnus++;
            return r.writeHead(404, tete).end();
        }
        etat.films++;
        const taille = fs.statSync(fichier).size;
        const plage = plageDe(q.headers.range, taille);
        if (plage === false)
            return r
                .writeHead(416, {
                    ...tete,
                    'Content-Range': `bytes */${taille}`,
                })
                .end();
        const [debut, fin] = plage ?? [0, taille - 1];
        r.writeHead(plage ? 206 : 200, {
            ...tete,
            'Content-Type': 'video/mp4',
            'Accept-Ranges': 'bytes',
            'Content-Length': fin - debut + 1,
            ...(plage
                ? { 'Content-Range': `bytes ${debut}-${fin}/${taille}` }
                : {}),
        });
        if (q.method === 'HEAD') return r.end();
        const flux = fs.createReadStream(fichier, { start: debut, end: fin });
        // Un saut coupe la réponse d'avant : le fichier se ferme avec elle.
        r.on('close', () => flux.destroy());
        flux.on('error', () => r.destroy());
        flux.pipe(r);
    });
    return new Promise((ok, non) => {
        serveur.once('error', non);
        serveur.listen(port, '127.0.0.1', () =>
            ok({
                port: serveur.address().port,
                fermer: () => (serveur.closeAllConnections(), serveur.close()),
            })
        );
    });
}

module.exports = {
    FILM,
    SAISONS,
    EPISODES,
    titreEpisode,
    idEpisode,
    repondre,
    fichierDe,
    servir,
};

if (require.main === module) {
    const [port] = process.argv.slice(2);
    if (!/^\d+$/.test(port ?? '')) {
        console.error('usage : node serveur.cjs <port>');
        process.exit(2);
    }
    servir(Number(port)).then(
        () => console.log('prêt'),
        (e) => {
            console.error(`le port ${port} ne s'ouvre pas : ${e.code}`);
            process.exit(1);
        }
    );
}
