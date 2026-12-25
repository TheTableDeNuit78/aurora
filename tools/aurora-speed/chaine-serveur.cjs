// La 5, 23 déc. 2026 — le faux fournisseur des gestes du Direct et du Guide où une chaîne JOUE (measure-chaine.cjs), dans l'exe, sur ce PC. Il reprend celui des
// gestes du lecteur (./lecteur-serveur.cjs : le compte, les films fabriqués) et y ajoute :
//   /live/<compte>/<n>.ts     un flux vivant : 2 Mo au rythme du vrai, puis une fois et demie le débit du film (le même MPEG-TS pour chaque chaîne) ;
//   /live/<compte>/<n>.m3u8   le même en HLS, une fenêtre de 6 morceaux de 4 s qui avance avec l'horloge ;
//   /timeshift/…, /streaming/timeshift.php   une émission passée : le même flux ;
//   get_short_epg, get_simple_data_table     un programme d'une heure par émission, de 3 jours en arrière à 2 jours en avant ; le second au
//                             temps du vrai ;
//   /mesure?muet=1            les chaînes ne répondent plus (404), jusqu'à muet=0 : l'app propose alors ses autres versions.
//   node chaine-serveur.cjs --flux   fabrique direct.ts une fois (sans réencoder, quelques secondes), après « --films » du lecteur
//   node chaine-serveur.cjs <port>   sert ; « prêt » quand il écoute
// Jamais une adresse écrite dans la sortie : celles de l'app portent le nom et le mot de passe du compte.
'use strict';
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { DOSSIER, FILM, HLS, repondre } = require('./lecteur-serveur.cjs');
const FLUX = path.join(DOSSIER, 'direct.ts');
const HEURE = 3600;
const MORCEAU = 4;
const MORCEAUX = 30;
const FENETRE = 6;
const ELAN = 2e6;
/** 1,5 fois le débit du film (~4,3 Mb/s), en octets par seconde. */
const DEBIT = 8e5;
/** Les chaînes se partagent autant de guides (un nombre premier : deux voisines n’ont jamais le même), ceux du fournisseur et ceux de ce PC. */
const GUIDES = 97;
/** Le programme entier d’une chaîne chez le vrai, en ms : le milieu de dix chaînes, le 23 déc. 2026 à 15:32. */
const PROGRAMME_ENTIER = 104;
/**
 * La liste d'une chaîne chez le vrai, en ms : le milieu de quatre chaînes déjà ouvertes chez lui (141 à 166), le 23 déc. 2026 à 15:10 ; deux autres,
 * qu'il ouvrait à peine, ont pris 1,6 et 7,7 s. Celle d'une émission passée n'a pas été mesurée : la même.
 */
const LISTE = 150;

/** Le programme d'une chaîne : [de, a[ en heures autour de maintenant. L'heure ronde d'avant est à l'antenne. */
function programme(chaine, de, a, maintenant = Date.now()) {
    const heure = Math.floor(maintenant / 1000 / HEURE);
    const b64 = (t) => Buffer.from(t, 'utf8').toString('base64');
    const dire = (s) =>
        new Date(s * 1000).toISOString().slice(0, 19).replace('T', ' ');
    return Array.from({ length: a - de }, (_, i) => {
        const debut = (heure + de + i) * HEURE;
        const nom = `Émission ${(heure + de + i) % 1000} de la chaîne ${Number(chaine) % GUIDES}`;
        return {
            id: `${chaine}${heure + de + i}`,
            epg_id: '1',
            title: b64(nom),
            description: b64(`${nom}, fabriquée sur ce PC.`),
            lang: 'fr',
            start: dire(debut),
            end: dire(debut + HEURE),
            channel_id: `mesure.${chaine}`,
            start_timestamp: String(debut),
            stop_timestamp: String(debut + HEURE),
            now_playing: i === -de ? 1 : 0,
            has_archive: i < -de ? 1 : 0,
        };
    });
}

/** La liste HLS vivante : 6 morceaux qui avancent ; au retour au premier, une coupure annoncée (les heures du flux repartent de zéro). */
function listeVivante(maintenant = Date.now()) {
    const dernier = Math.floor(maintenant / 1000 / MORCEAU);
    const premier = dernier - FENETRE + 1;
    const lignes = [
        '#EXTM3U',
        '#EXT-X-VERSION:3',
        `#EXT-X-TARGETDURATION:${MORCEAU}`,
        `#EXT-X-MEDIA-SEQUENCE:${premier}`,
        `#EXT-X-DISCONTINUITY-SEQUENCE:${Math.ceil(premier / MORCEAUX)}`,
    ];
    for (let n = premier; n <= dernier; n++) {
        if (n % MORCEAUX === 0 && n !== premier)
            lignes.push('#EXT-X-DISCONTINUITY');
        lignes.push(`#EXTINF:${MORCEAU}.000,`, `direct-${n}.ts`);
    }
    return `${lignes.join('\n')}\n`;
}

/** Ce que demande une adresse de chaîne : 'liste', 'flux', un morceau (son fichier), ou null. */
function demande(chemin) {
    if (
        /^\/timeshift\/.+\.ts$/.test(chemin) ||
        chemin === '/streaming/timeshift.php'
    )
        return 'flux';
    if (/^\/timeshift\/.+\.m3u8$/.test(chemin)) return 'liste';
    const m = /^\/(?:live|timeshift)\/.*\/direct-(\d+)\.ts$/.exec(chemin);
    if (m)
        return path.join(
            HLS,
            `v0_${String(Number(m[1]) % MORCEAUX).padStart(3, '0')}.ts`
        );
    if (/^\/live\/.+\/\d+\.m3u8$/.test(chemin)) return 'liste';
    return /^\/live\/.+\/\d+(\.ts)?$/.test(chemin) ? 'flux' : null;
}

/**
 * Le flux vivant : un élan au rythme d'un morceau du vrai (PALIERS), puis au débit ; la page partie, le fichier se ferme. Ce rythme est celui d'un
 * morceau de chaîne : celui d'une émission passée n'a pas été mesuré chez lui (la demander prendrait la place du compte).
 */
function verser(r, film = FLUX) {
    const fd = fs.openSync(film, 'r');
    const taille = fs.fstatSync(fd).size;
    const debut = Date.now();
    let place = 0;
    let horloge = null;
    const finir = () => {
        clearInterval(horloge);
        if (horloge !== false) fs.closeSync(fd);
        horloge = false;
    };
    const donner = () => {
        if (horloge === false) return;
        const ms = Date.now() - debut;
        const permis = Math.min(
            taille,
            octetsVenus(ms),
            Math.floor(ELAN + (ms / 1000) * DEBIT)
        );
        while (place < permis && !r.writableNeedDrain) {
            const bout = Buffer.alloc(Math.min(188 * 512, permis - place));
            place += fs.readSync(fd, bout, 0, bout.length, place);
            r.write(bout);
        }
        if (place >= taille) r.end();
    };
    horloge = setInterval(donner, 10);
    r.on('close', finir);
    donner();
}

/** Où en est un morceau chez le vrai fournisseur, en ms et en octets (six chaînes, le 23 déc. 2026 à 15:10, la valeur du milieu) ; RESEAU ensuite. */
const PALIERS = [
    [55, 0],
    [115, 128 * 1024],
    [162, 512 * 1024],
];
const RESEAU = 17e6;
/**
 * Un morceau au rythme du vrai fournisseur : ses premiers octets lents, puis tout son débit. Donné d'un coup, comme un fichier de ce PC, il
 * cacherait tout ce qu'une chaîne attend de son premier morceau (5-DIRECT-IMAGE-AVANT-LE-MORCEAU-ENTIER-F5).
 */
function octetsVenus(ms) {
    const suivant = PALIERS.findIndex(([t]) => ms < t);
    if (suivant === 0) return 0;
    const [t0, o0] = PALIERS.at(suivant < 0 ? -1 : suivant - 1);
    if (suivant < 0) return Math.floor(o0 + ((ms - t0) / 1000) * RESEAU);
    const [t1, o1] = PALIERS[suivant];
    return Math.floor(o0 + ((o1 - o0) * (ms - t0)) / (t1 - t0));
}

function verserMorceau(fichier, r) {
    const octets = fs.readFileSync(fichier);
    const debut = Date.now();
    let place = 0;
    const horloge = setInterval(() => {
        const permis = Math.min(octets.length, octetsVenus(Date.now() - debut));
        if (permis > place) r.write(octets.subarray(place, permis));
        place = Math.max(place, permis);
        if (place < octets.length) return;
        clearInterval(horloge);
        r.end();
    }, 10);
    r.on('close', () => clearInterval(horloge));
}

function servir(port) {
    const etat = {
        chaines: 0,
        archives: 0,
        programmes: 0,
        fiches: 0,
        pannes: 0,
        inconnus: 0,
        muets: 0,
        muet: false,
    };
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
            if (u.searchParams.has('muet'))
                etat.muet = u.searchParams.get('muet') === '1';
            return json(200, etat);
        }
        if (u.pathname === '/player_api.php') {
            const action = u.searchParams.get('action');
            const chaine = u.searchParams.get('stream_id');
            if (
                action === 'get_short_epg' ||
                action === 'get_simple_data_table'
            ) {
                etat.programmes++;
                if (action === 'get_short_epg')
                    return json(200, {
                        epg_listings: programme(
                            chaine,
                            0,
                            Number(u.searchParams.get('limit')) || 4
                        ),
                    });
                return setTimeout(
                    () =>
                        json(200, { epg_listings: programme(chaine, -72, 48) }),
                    PROGRAMME_ENTIER
                );
            }
            const o = repondre(action, u.searchParams.get('vod_id'), 'mp4');
            if (!o) etat.pannes++;
            return o ? json(200, o) : json(503, {});
        }
        const quoi = demande(u.pathname);
        if (!quoi) {
            etat.inconnus++;
            return r.writeHead(404, tete).end();
        }
        if (etat.muet) {
            etat.muets++;
            return r.writeHead(404, tete).end();
        }
        if (!/direct-\d+\.ts$/.test(u.pathname))
            etat[/^\/live\//.test(u.pathname) ? 'chaines' : 'archives']++;
        if (quoi === 'liste')
            return setTimeout(
                () =>
                    r
                        .writeHead(200, {
                            ...tete,
                            'Content-Type': 'application/vnd.apple.mpegurl',
                        })
                        .end(listeVivante()),
                LISTE
            );
        if (quoi === 'flux') {
            r.writeHead(200, { ...tete, 'Content-Type': 'video/mp2t' });
            return q.method === 'HEAD' ? r.end() : verser(r);
        }
        r.writeHead(200, {
            ...tete,
            'Content-Type': 'video/mp2t',
            'Content-Length': fs.statSync(quoi).size,
        });
        if (q.method === 'HEAD') return r.end();
        verserMorceau(quoi, r);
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

function fabriquer() {
    if (fs.existsSync(FLUX))
        return console.log(`le flux est déjà là : ${FLUX}`);
    if (!fs.existsSync(FILM))
        throw new Error(
            'les films du lecteur d’abord : node ./lecteur-serveur.cjs --films'
        );
    const ffmpeg = require('ffmpeg-static');
    const args = [
        '-hide_banner',
        '-nostdin',
        '-y',
        '-i',
        FILM,
        '-map',
        '0:v',
        '-map',
        '0:a:0',
        '-c',
        'copy',
        '-f',
        'mpegts',
        `${FLUX}.en-cours`,
    ];
    const r = require('node:child_process').spawnSync(ffmpeg, args, {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 120e3,
    });
    if (r.status !== 0)
        throw new Error(`ffmpeg ${r.status} : ${String(r.stderr).slice(-600)}`);
    fs.renameSync(`${FLUX}.en-cours`, FLUX);
    console.log(
        `flux fabriqué : ${(fs.statSync(FLUX).size / 1e6).toFixed(1)} Mo`
    );
}

module.exports = {
    FLUX,
    MORCEAUX,
    GUIDES,
    programme,
    listeVivante,
    demande,
    servir,
    verser,
    verserMorceau,
};

if (require.main === module) {
    const [quoi] = process.argv.slice(2);
    if (quoi === '--flux') fabriquer();
    else if (!/^\d+$/.test(quoi ?? '')) {
        console.error('usage : node chaine-serveur.cjs --flux | <port>');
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
