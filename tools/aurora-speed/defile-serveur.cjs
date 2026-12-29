// La 3, 23 déc. 2026 (5-PLAFOND-DIRECT-DECOUPE-F3) — le faux fournisseur d'une chaîne qui joue en petit pendant que Films défile (measure-defile.cjs), sur ce PC.
// Il reprend le compte du lecteur (./lecteur-serveur.cjs) et le programme des chaînes (./chaine-serveur.cjs), et sert chaque chaîne en HLS, une liste qui
// glisse comme chez un vrai fournisseur. Ses morceaux sont ceux d'une chaîne en 1080p : 6 s à 8 Mb/s, 6 Mo. Ceux de chaine-serveur.cjs, trois fois plus
// légers, se découpent trop vite pour que la lenteur se voie revenir.
//   node defile-serveur.cjs --flux   fabrique les morceaux une fois (environ 125 Mo, dans .aurora/gestes-lecteur/defile)
//   node defile-serveur.cjs <port>   sert ; « prêt » quand il écoute
//   … <port> --sans-programme        aucune chaîne n'a de programme, et il compte ce qu'on lui en demande (measure-programmes.cjs, la 2)
// Jamais une adresse écrite dans la sortie : celles de l'app portent le nom et le mot de passe du compte.
'use strict';
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { DOSSIER, repondre } = require('./lecteur-serveur.cjs');
const { programme } = require('./chaine-serveur.cjs');
const FLUX = path.join(DOSSIER, 'defile');
const MORCEAUX = 20;
const SECONDES = 6;
/** Les morceaux déjà là quand une chaîne s'ouvre, et ceux qu'une liste garde. */
const LA = 3;
const FENETRE = 5;
/** Une chaîne que personne ne demande depuis ce temps est fermée : rouverte, elle repart du début. */
const FERMEE_MS = 10000;

const nomDe = (n) => `s${String(n % MORCEAUX).padStart(3, '0')}.ts`;

/** La liste d'une chaîne ouverte depuis `age` secondes ; là où le film reprend au début, une coupure annoncée. */
function listeDe(age, chaine) {
    const dernier = LA - 1 + Math.floor(age / SECONDES);
    const premier = Math.max(0, dernier - FENETRE + 1);
    const lignes = [
        '#EXTM3U',
        '#EXT-X-VERSION:3',
        `#EXT-X-TARGETDURATION:${SECONDES}`,
        `#EXT-X-MEDIA-SEQUENCE:${premier}`,
        `#EXT-X-DISCONTINUITY-SEQUENCE:${Math.max(0, Math.ceil(premier / MORCEAUX) - 1)}`,
    ];
    for (let n = premier; n <= dernier; n++) {
        if (n > 0 && n % MORCEAUX === 0) lignes.push('#EXT-X-DISCONTINUITY');
        lignes.push(`#EXTINF:${SECONDES}.000,`, `m-${chaine}-${n}-${nomDe(n)}`);
    }
    return `${lignes.join('\n')}\n`;
}

/** Ce que demande une adresse de chaîne : { liste: <chaîne> }, { morceau: <fichier> }, ou null. */
function demande(chemin) {
    const m =
        /^\/live\/[^/]+\/[^/]+\/(?:(\d+)\.m3u8|m-\d+-\d+-(s\d{3}\.ts))$/.exec(
            chemin
        );
    if (!m) return null;
    return m[1] ? { liste: m[1] } : { morceau: path.join(FLUX, m[2]) };
}

function servir(port, sansProgramme = false) {
    const etat = { listes: 0, morceaux: 0, pannes: 0, inconnus: 0 };
    if (sansProgramme) etat.programmes = 0;
    const emissions = (...quoi) => {
        if (!sansProgramme) return programme(...quoi);
        etat.programmes++;
        return [];
    };
    const chaines = new Map();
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
        if (u.pathname === '/mesure') return json(200, etat);
        if (u.pathname === '/player_api.php') {
            const action = u.searchParams.get('action');
            const chaine = u.searchParams.get('stream_id');
            if (action === 'get_short_epg')
                return json(200, {
                    epg_listings: emissions(
                        chaine,
                        0,
                        Number(u.searchParams.get('limit')) || 4
                    ),
                });
            if (action === 'get_simple_data_table')
                return json(200, { epg_listings: emissions(chaine, -72, 48) });
            const o = repondre(action, u.searchParams.get('vod_id'), 'mp4');
            if (!o) etat.pannes++;
            return o ? json(200, o) : json(503, {});
        }
        const quoi = demande(u.pathname);
        if (!quoi) {
            etat.inconnus++;
            return r.writeHead(404, tete).end();
        }
        if (quoi.liste) {
            etat.listes++;
            const maintenant = Date.now();
            const avant = chaines.get(quoi.liste);
            const ouverte =
                avant && maintenant - avant.vue < FERMEE_MS
                    ? avant
                    : { debut: maintenant };
            ouverte.vue = maintenant;
            chaines.set(quoi.liste, ouverte);
            return r
                .writeHead(200, {
                    ...tete,
                    'Content-Type': 'application/vnd.apple.mpegurl',
                })
                .end(listeDe((maintenant - ouverte.debut) / 1000, quoi.liste));
        }
        etat.morceaux++;
        r.writeHead(200, {
            ...tete,
            'Content-Type': 'video/mp2t',
            'Content-Length': fs.statSync(quoi.morceau).size,
        });
        if (q.method === 'HEAD') return r.end();
        const flux = fs.createReadStream(quoi.morceau);
        r.on('close', () => flux.destroy());
        flux.on('error', () => r.destroy()).pipe(r);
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
        return console.log(`les morceaux sont déjà là : ${FLUX}`);
    const neuf = `${FLUX}.en-cours`;
    fs.rmSync(neuf, { recursive: true, force: true });
    fs.mkdirSync(neuf, { recursive: true });
    const duree = MORCEAUX * SECONDES;
    const entree = (source) => ['-f', 'lavfi', '-i', source];
    const args = [
        '-hide_banner',
        '-nostdin',
        '-y',
        ...entree(`testsrc2=size=1920x1080:rate=25:duration=${duree}`),
        ...entree(`sine=frequency=440:sample_rate=48000:duration=${duree}`),
        // Du grain : sans lui, l'image d'essai se serre bien au-dessous des 8 Mb/s demandés.
        ...['-vf', 'noise=alls=20:allf=t', '-c:v', 'libx264'],
        ...['-preset', 'ultrafast', '-threads', '2', '-pix_fmt', 'yuv420p'],
        ...['-g', '50', '-sc_threshold', '0', '-b:v', '8M', '-minrate', '8M'],
        ...['-maxrate', '8M', '-bufsize', '8M', '-c:a', 'aac', '-b:a', '128k'],
        ...['-f', 'hls', '-hls_time', String(SECONDES)],
        ...['-hls_playlist_type', 'vod', '-hls_segment_filename', 's%03d.ts'],
        'liste.m3u8',
    ];
    const r = require('node:child_process').spawnSync(
        require('ffmpeg-static'),
        args,
        { cwd: neuf, encoding: 'utf8', windowsHide: true, timeout: 600e3 }
    );
    if (r.status !== 0)
        throw new Error(`ffmpeg ${r.status} : ${String(r.stderr).slice(-600)}`);
    const faits = fs
        .readdirSync(neuf)
        .filter((f) => /^s\d{3}\.ts$/.test(f)).length;
    if (faits !== MORCEAUX)
        throw new Error(`${faits} morceaux au lieu de ${MORCEAUX}`);
    fs.renameSync(neuf, FLUX);
    console.log(`${faits} morceaux fabriqués`);
}

module.exports = { FLUX, MORCEAUX, SECONDES, listeDe, demande, servir };

if (require.main === module) {
    const [quoi, option] = process.argv.slice(2);
    if (quoi === '--flux') fabriquer();
    else if (!/^\d+$/.test(quoi ?? '')) {
        console.error(
            'usage : node defile-serveur.cjs --flux | <port> [--sans-programme]'
        );
        process.exit(2);
    } else
        servir(Number(quoi), option === '--sans-programme').then(
            () => console.log('prêt'),
            (e) => {
                console.error(`le port ${quoi} ne s'ouvre pas : ${e.code}`);
                process.exit(1);
            }
        );
}
