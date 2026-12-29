// La 3, 29 déc. 2026 (5-CHAINES-TS-DEPART-PLAFOND-F3) — le faux fournisseur des chaînes `.ts` (measure-ts.cjs), sur ce PC : son compte n'a que le `.ts`, et
// chaque chaîne est UN flux continu, comme chez un vrai fournisseur. Il reprend le compte du lecteur (./lecteur-serveur.cjs), le programme des chaînes
// (./chaine-serveur.cjs) et les morceaux de 6 s à 8 Mb/s de ./defile-serveur.cjs (`--flux` les fabrique une fois).
//   node ts-serveur.cjs <port>     sert, jusqu'à ce qu'on l'arrête ; « prêt » quand il écoute
// /mesure?rafale=<1 à 20> : les morceaux envoyés d'un coup à l'ouverture (3 : une chaîne ; 20 : comme une émission revue, qui arrive plus vite qu'elle ne
// joue) ; les suivants, au rythme vrai. Au bout du 20e il se tait sans fermer : une chaîne se regarde 100 s au plus.
// Jamais une adresse écrite dans la sortie : celles de l'app portent le nom et le mot de passe du compte.
'use strict';
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { repondre } = require('./lecteur-serveur.cjs');
const { programme } = require('./chaine-serveur.cjs');
const { FLUX, MORCEAUX, SECONDES } = require('./defile-serveur.cjs');
const PAS_MS = 100;
/** La chaîne quittée rend sa place ce temps après la suivante, au plus : le compte n'en a qu'une. */
const RENDUE_MS = 300;

/** Le compte, qui ne sert que le `.ts`. */
function compte(action, id) {
    const o = repondre(action, id, 'mp4');
    return o?.user_info
        ? {
              ...o,
              user_info: { ...o.user_info, allowed_output_formats: ['ts'] },
          }
        : o;
}

const attendre = (ms) => new Promise((ok) => setTimeout(ok, ms));
const place = (r) =>
    new Promise((ok) => {
        r.once('drain', ok);
        r.once('close', ok);
    });

/** Un flux : la rafale, puis chaque morceau en parts égales, à l'heure où il jouerait. */
async function envoyer(r, rafale, dossier) {
    const parts = (SECONDES * 1000) / PAS_MS;
    let depart = 0;
    for (let n = 0; n < MORCEAUX && !r.destroyed; n++) {
        const nom = `s${String(n).padStart(3, '0')}.ts`;
        const octets = await fs.promises.readFile(path.join(dossier, nom));
        if (n < rafale) {
            if (!r.write(octets) && !r.destroyed) await place(r);
            continue;
        }
        depart ||= Date.now();
        const taille = Math.ceil(octets.length / parts);
        for (let i = 0; i < parts && !r.destroyed; i++) {
            const heure = depart + (n - rafale) * SECONDES * 1000 + i * PAS_MS;
            await attendre(Math.max(0, heure - Date.now()));
            if (!r.destroyed)
                r.write(octets.subarray(i * taille, (i + 1) * taille));
        }
    }
}

/** `dossier` : les morceaux envoyés ; ceux de 6 Mo, sauf dans l'essai. */
function servir(port, dossier = FLUX) {
    // `listes` : un m3u8 demandé, donc refusé, qui retarderait le départ ; `ensemble` : deux chaînes ouvertes à la fois plus longtemps que RENDUE_MS.
    const etat = {
        rafale: 3,
        flux: 0,
        listes: 0,
        ensemble: 0,
        pannes: 0,
        inconnus: 0,
    };
    const ouverts = new Set();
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
            const rafale = Number(u.searchParams.get('rafale'));
            if (rafale >= 1 && rafale <= MORCEAUX) etat.rafale = rafale;
            return json(200, etat);
        }
        if (u.pathname === '/player_api.php') {
            const action = u.searchParams.get('action');
            const chaine = u.searchParams.get('stream_id');
            if (action === 'get_short_epg')
                return json(200, {
                    epg_listings: programme(
                        chaine,
                        0,
                        Number(u.searchParams.get('limit')) || 4
                    ),
                });
            if (action === 'get_simple_data_table')
                return json(200, { epg_listings: programme(chaine, -72, 48) });
            const o = compte(action, u.searchParams.get('vod_id'));
            if (!o) etat.pannes++;
            return o ? json(200, o) : json(503, {});
        }
        if (/^\/live\/[^/]+\/[^/]+\/\d+\.ts$/.test(u.pathname)) {
            etat.flux++;
            const avant = [...ouverts];
            setTimeout(() => {
                if (avant.some((x) => ouverts.has(x))) etat.ensemble++;
            }, RENDUE_MS);
            ouverts.add(r);
            r.on('close', () => ouverts.delete(r));
            r.writeHead(200, { ...tete, 'Content-Type': 'video/mp2t' });
            envoyer(r, etat.rafale, dossier).catch(() => r.destroy());
            return;
        }
        if (/^\/live\/.*\.m3u8$/.test(u.pathname)) etat.listes++;
        else etat.inconnus++;
        r.writeHead(404, tete).end();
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

module.exports = { compte, servir };

if (require.main === module) {
    const [port] = process.argv.slice(2);
    if (!/^\d+$/.test(port ?? '')) {
        console.error('usage : node ts-serveur.cjs <port>');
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
