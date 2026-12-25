// La 5, 22 déc. 2026 — le faux fournisseur de la sonde des gestes du lecteur : un film de CE PC, et ce que l'app demande pour l'ouvrir. La copie du
// profil est branchée sur lui (lecteur-brancher.cjs) : ni la page, ni le processus principal, ni le convertisseur ne connaissent plus l'adresse du vrai.
//   node lecteur-serveur.cjs --films          fabrique les films une fois (~1 min) dans .aurora/gestes-lecteur (~200 Mo)
//   node lecteur-serveur.cjs <port>           sert, jusqu'à ce qu'on l'arrête ; « prêt » quand il écoute
// Le film : 5 min, 1080p, 25 images/s, ~4 Mb/s, deux sons AAC (français 440 Hz, anglais 880 Hz). Le même en HLS, 2 min, deux qualités (1080 et 480).
// Une série aussi (la 2, 24 déc. 2026, measure-fiches-rouvertes.cjs) : trois saisons de 300 épisodes, chacun joue le même film.
// Muet à la demande (la 2, 24 déc. 2026) : /mesure?muet=<ms>, et la 1re demande de chaque fiche attend ce temps, les suivantes non ; « tues » les
// compte. Le vrai fournisseur fait pareil par moments (8 demandes sur 160 à plus d'une seconde, la même redemandée répond aussitôt).
// Lent à la demande (la 3, 25 déc. 2026) : /mesure?lent=<ms>, et chaque demande d'une fiche attend ce temps, la même redemandée aussi ; lent=0 : plus
// aucune. Le vrai met environ 600 ms à dire une série, 50 un film.
// Une bande-annonce à la demande (la 2, 24 déc. 2026) : /mesure?annonce=1, et chaque film dit la sienne ; annonce=0 : plus aucun.
// Un numéro TMDB à la demande (la 6, 25 déc. 2026) : /mesure?numero=1, et chaque série dit le sien et son année, comme chez le vrai ; numero=0 : plus
// aucune. « serie » : la dernière dont la fiche a été demandée.
// Un second film, le même entre deux barres noires (la 5, 25 déc. 2026) : /mesure?barres=1, et chaque .mp4 est lui. Sans barre, le bouton du format
// et la touche Z ne changent rien à l'image (l'idée 3) : la sonde du lecteur attendait en vain.
// Jamais une adresse écrite dans la sortie : celles de l'app portent le nom et le mot de passe du compte.
'use strict';
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { numeroDuFournisseur } = require('./fiches-rouvertes-tmdb.cjs');
const DOSSIER = path.join(
    require('./main-folder.cjs').mainFolder(path.resolve(__dirname, '../..')),
    '.aurora',
    'gestes-lecteur'
);
const FILM = path.join(DOSSIER, 'film.mp4');
const FILM_BARRES = path.join(DOSSIER, 'film-barres.mp4');
const HLS = path.join(DOSSIER, 'hls');
const SECONDES = 300;
const SECONDES_HLS = 120;
const SAISONS = 3;
const EPISODES = 300;
/** Un numéro que YouTube n'a pas : le banc répond à sa place (fiches-rouvertes-annonce.cjs). */
const ANNONCE = 'mesure-annonce';
const TYPES = {
    '.mp4': 'video/mp4',
    '.m3u8': 'application/vnd.apple.mpegurl',
    '.ts': 'video/mp2t',
};

/** Ce que répond un serveur Xtream, pour le peu que l'app demande ici. `null` : une panne (503), et la copie garde son catalogue tel quel. */
function repondre(action, id, extension, maintenant = Date.now()) {
    if (!action || action === 'get_account_info')
        return {
            user_info: {
                auth: 1,
                status: 'Active',
                message: '',
                exp_date: String(Math.floor(maintenant / 1000) + 86400 * 90),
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
                timestamp_now: Math.floor(maintenant / 1000),
            },
        };
    if (action !== 'get_vod_info') return null;
    const nom =
        extension === 'm3u8'
            ? 'Film de mesure en deux qualités'
            : `Film de mesure ${id}`;
    const duree = extension === 'm3u8' ? SECONDES_HLS : SECONDES;
    return {
        info: {
            name: nom,
            o_name: nom,
            plot: 'Un film fabriqué sur ce PC pour mesurer le lecteur.',
            movie_image: '',
            genre: '',
            releasedate: '2026-12-22',
            duration_secs: duree,
            duration: `00:0${duree / 60}:00`,
            video: { codec_name: 'h264', width: 1920, height: 1080 },
            audio: { codec_name: 'aac', channels: 2 },
            bitrate: 4000,
        },
        movie_data: {
            stream_id: Number(id),
            name: nom,
            added: '1700000000',
            category_id: '1',
            container_extension: extension,
            custom_sid: '',
            direct_source: '',
        },
    };
}

const rangs = (n) => Array.from({ length: n }, (_, i) => i + 1);

/** Une longue série, servie par ce banc seul : chaine-serveur.cjs et defile-serveur.cjs reprennent `repondre`, et n'en ont aucune. */
function serie(id) {
    const episode = (saison) => (n) => ({
        id: String(Number(id) * 10000 + saison * 1000 + n),
        episode_num: n,
        title: `Épisode ${n} de la saison ${saison}`,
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
        seasons: rangs(SAISONS).map((s) => ({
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
            // Aucune année inventée : l'app cherche le titre avec elle ; autre que celle de la base, rien n'entre dans « Reprendre ».
            releaseDate: '',
            last_modified: '1700000000',
            rating: '',
            rating_5based: 0,
            backdrop_path: [],
            youtube_trailer: '',
            episode_run_time: '5',
            category_id: '1',
        },
        episodes: Object.fromEntries(
            rangs(SAISONS).map((s) => [
                String(s),
                rangs(EPISODES).map(episode(s)),
            ])
        ),
    };
}

/** Le fichier d'une adresse de film, ou null. L'app demande <numéro>.mp4 ou <numéro>.m3u8 ; hls.js, les listes et les morceaux à côté. */
function fichierDe(chemin, barres = false) {
    const nom = path.posix.basename(chemin);
    if (!/^\/(movie|series)\//.test(chemin)) return null;
    if (/^\d+\.mp4$/.test(nom)) return barres ? FILM_BARRES : FILM;
    if (/^\d+\.m3u8$/.test(nom)) return path.join(HLS, 'master.m3u8');
    return /^v[01](_\d{3}\.ts|\.m3u8)$/.test(nom) ? path.join(HLS, nom) : null;
}

/** La plage demandée (« bytes=a-b », « bytes=a- », « bytes=-n »), bornée ; null : tout ; false : hors du fichier. */
function plageDe(entete, taille) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(entete ?? '');
    if (!m || (!m[1] && !m[2])) return null;
    const debut = m[1] ? Number(m[1]) : Math.max(0, taille - Number(m[2]));
    const fin = m[1] && m[2] ? Math.min(Number(m[2]), taille - 1) : taille - 1;
    return debut > fin || debut >= taille ? false : [debut, fin];
}

function servir(port) {
    const etat = {
        extension: 'mp4',
        fiches: 0,
        films: 0,
        pannes: 0,
        inconnus: 0,
        muet: 0,
        tues: 0,
        lent: 0,
        annonce: false,
        numero: false,
        serie: null,
        barres: false,
    };
    const demandees = new Set();
    const serveur = http.createServer((q, r) => {
        const u = new URL(q.url, 'http://127.0.0.1');
        const tete = {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': '*',
            'Access-Control-Expose-Headers': '*',
            'Cache-Control': 'no-store',
        };
        const json = (code, o) =>
            r
                .writeHead(code, {
                    ...tete,
                    'Content-Type': 'application/json',
                })
                .end(JSON.stringify(o));
        if (q.method === 'OPTIONS') return r.writeHead(204, tete).end();
        if (u.pathname === '/mesure') {
            if (['mp4', 'm3u8'].includes(u.searchParams.get('extension')))
                etat.extension = u.searchParams.get('extension');
            if (u.searchParams.has('muet')) {
                etat.muet = Number(u.searchParams.get('muet'));
                demandees.clear();
            }
            if (u.searchParams.has('lent'))
                etat.lent = Number(u.searchParams.get('lent'));
            if (u.searchParams.has('annonce'))
                etat.annonce = u.searchParams.get('annonce') === '1';
            if (u.searchParams.has('numero'))
                etat.numero = u.searchParams.get('numero') === '1';
            if (u.searchParams.has('barres'))
                etat.barres = u.searchParams.get('barres') === '1';
            return json(200, etat);
        }
        if (u.pathname === '/player_api.php') {
            const action = u.searchParams.get('action');
            const o =
                action === 'get_series_info'
                    ? serie(u.searchParams.get('series_id'))
                    : repondre(
                          action,
                          u.searchParams.get('vod_id'),
                          etat.extension
                      );
            if (etat.annonce && action === 'get_vod_info')
                o.info.youtube_trailer = ANNONCE;
            if (action === 'get_series_info') {
                etat.serie = u.searchParams.get('series_id');
                // L'année avec lui : sans elle, l'app ne croit pas la page de ce numéro (isShowAsked, tmdb-matcher.ts).
                if (etat.numero) {
                    o.info.tmdb = numeroDuFournisseur(etat.serie);
                    o.info.releaseDate = '2026-01-01';
                }
            }
            if (/^get_(vod|series)_info$/.test(action ?? '')) {
                etat.fiches++;
                let attente = etat.lent;
                if (etat.muet && !demandees.has(u.search)) {
                    demandees.add(u.search);
                    etat.tues++;
                    attente = etat.muet;
                }
                if (attente) {
                    const reponse = setTimeout(() => json(200, o), attente);
                    return r.on('close', () => clearTimeout(reponse));
                }
            }
            if (!o) etat.pannes++;
            return o ? json(200, o) : json(503, {});
        }
        const fichier = fichierDe(u.pathname, etat.barres);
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
            'Content-Type': TYPES[path.extname(fichier)],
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
                etat,
                fermer: () => (serveur.closeAllConnections(), serveur.close()),
            })
        );
    });
}

const X264 =
    '-c:v libx264 -preset ultrafast -pix_fmt yuv420p -g 50 -sc_threshold 0'.split(
        ' '
    );
/** Dix secondes du film à barres : 804 lignes d'image, 138 noires au-dessus, 138 dessous. */
const DIX_SECONDES = [
    ...'-f lavfi -i testsrc2=size=1920x804:rate=25:duration=10 -vf pad=1920:1080:0:138:black'.split(
        ' '
    ),
    ...X264,
    ...'-b:v 4M -maxrate 4M -bufsize 8M -an'.split(' '),
];

function lancer(dossier, args) {
    const r = require('node:child_process').spawnSync(
        require('ffmpeg-static'),
        ['-hide_banner', '-nostdin', '-y', ...args],
        {
            cwd: dossier,
            encoding: 'utf8',
            windowsHide: true,
            timeout: 600e3,
        }
    );
    if (r.status !== 0)
        throw new Error(`ffmpeg ${r.status} : ${String(r.stderr).slice(-600)}`);
}

/** Après l'autre film, dont il prend les deux sons : dix secondes encodées, puis répétées sans réencoder (quelques secondes en tout). */
function fabriquerBarres() {
    if (fs.existsSync(FILM_BARRES)) return;
    const morceau = `${FILM_BARRES}.dix.mp4`;
    const provisoire = `${FILM_BARRES}.en-cours`;
    lancer(DOSSIER, [...DIX_SECONDES, morceau]);
    lancer(DOSSIER, [
        ...['-stream_loop', String(SECONDES / 10 - 1), '-i', morceau],
        ...['-i', FILM, '-map', '0:v', '-map', '1:a', '-c', 'copy'],
        ...['-t', String(SECONDES), '-movflags', '+faststart'],
        ...['-f', 'mp4', provisoire],
    ]);
    fs.rmSync(morceau);
    fs.renameSync(provisoire, FILM_BARRES);
    console.log(
        `film à barres fabriqué : ${(fs.statSync(FILM_BARRES).size / 1e6).toFixed(1)} Mo`
    );
}

function fabriquer() {
    if (fs.existsSync(FILM) && fs.existsSync(path.join(HLS, 'master.m3u8')))
        return console.log(`les films sont déjà là : ${DOSSIER}`);
    const neuf = `${HLS}.en-cours`;
    fs.rmSync(neuf, { recursive: true, force: true });
    fs.mkdirSync(neuf, { recursive: true });
    const provisoire = `${FILM}.en-cours`;
    lancer(DOSSIER, [
        '-f',
        'lavfi',
        '-i',
        `testsrc2=size=1920x1080:rate=25:duration=${SECONDES}`,
        '-f',
        'lavfi',
        '-i',
        `sine=frequency=440:sample_rate=48000:duration=${SECONDES}`,
        '-f',
        'lavfi',
        '-i',
        `sine=frequency=880:sample_rate=48000:duration=${SECONDES}`,
        '-map',
        '0:v',
        '-map',
        '1:a',
        '-map',
        '2:a',
        ...X264,
        '-b:v',
        '4M',
        '-maxrate',
        '4M',
        '-bufsize',
        '8M',
        '-c:a',
        'aac',
        '-ac',
        '2',
        '-b:a',
        '128k',
        '-metadata:s:a:0',
        'language=fra',
        '-metadata:s:a:1',
        'language=eng',
        '-movflags',
        '+faststart',
        '-f',
        'mp4',
        provisoire,
    ]);
    lancer(neuf, [
        '-i',
        provisoire,
        '-t',
        String(SECONDES_HLS),
        '-filter_complex',
        '[0:v]split=2[grand][g2];[g2]scale=854:480[petit]',
        '-map',
        '[grand]',
        '-map',
        '0:a:0',
        '-map',
        '[petit]',
        '-map',
        '0:a:0',
        ...X264,
        '-b:v:0',
        '4M',
        '-maxrate:v:0',
        '4M',
        '-bufsize:v:0',
        '8M',
        '-b:v:1',
        '1M',
        '-maxrate:v:1',
        '1M',
        '-bufsize:v:1',
        '2M',
        '-c:a',
        'aac',
        '-ac',
        '2',
        '-b:a',
        '128k',
        '-f',
        'hls',
        '-hls_time',
        '4',
        '-hls_playlist_type',
        'vod',
        '-hls_flags',
        'independent_segments',
        '-hls_segment_filename',
        'v%v_%03d.ts',
        '-var_stream_map',
        'v:0,a:0 v:1,a:1',
        '-master_pl_name',
        'master.m3u8',
        'v%v.m3u8',
    ]);
    fs.rmSync(HLS, { recursive: true, force: true });
    fs.renameSync(neuf, HLS);
    fs.renameSync(provisoire, FILM);
    console.log(
        `films fabriqués : ${(fs.statSync(FILM).size / 1e6).toFixed(1)} Mo, et ${fs.readdirSync(HLS).length} fichiers HLS`
    );
}

module.exports = {
    DIX_SECONDES,
    DOSSIER,
    FILM,
    FILM_BARRES,
    HLS,
    lancer,
    repondre,
    fichierDe,
    plageDe,
    servir,
};

if (require.main === module) {
    const [quoi] = process.argv.slice(2);
    if (quoi === '--films') {
        fabriquer();
        fabriquerBarres();
    } else if (!/^\d+$/.test(quoi ?? '')) {
        console.error('usage : node lecteur-serveur.cjs --films | <port>');
        process.exit(2);
    } else
        servir(Number(quoi)).then(
            () => console.log('prêt'),
            (e) => {
                console.error(`le port ${quoi} ne s'ouvre pas : ${e.code}`);
                process.exit(1);
            }
        );
}
