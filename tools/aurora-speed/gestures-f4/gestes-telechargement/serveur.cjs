// La 4, 22 déc. 2026 — le faux fournisseur de « Reprendre » un téléchargement (ligne 57) : les fiches du banc de lecture (../gestes-lecture/serveur.cjs),
// et le même film de ce PC, envoyé LENTEMENT : au débit d'un disque, il finirait avant qu'on ait pu le mettre en pause.
//   node serveur.cjs <port>           sert, jusqu'à ce qu'on l'arrête ; « prêt » quand il écoute
// Jamais une adresse écrite dans la sortie : celles de l'app portent le nom et le mot de passe du compte.
'use strict';
const fs = require('node:fs');
const http = require('node:http');
const { plageDe } = require('../../lecteur-serveur.cjs');
const { FILM, repondre, fichierDe } = require('../gestes-lecture/serveur.cjs');
/** 1 Mo par seconde : le film du banc en a plus de cent, un essai le tient moins de 10 s. */
const MORCEAU = 64 * 1024;
const CHAQUE_MS = 64;

/** `film` : un autre fichier que celui du banc, pour l’essai. */
function servir(port, film) {
    const etat = { fiches: 0, films: 0, reprises: 0, pannes: 0, inconnus: 0 };
    const serveur = http.createServer((q, r) => {
        const u = new URL(q.url, 'http://127.0.0.1');
        const tete = {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': '*',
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
            const o = repondre(action, u.searchParams);
            if (/_info$/.test(action ?? '') && action !== 'get_account_info')
                etat.fiches++;
            if (!o) etat.pannes++;
            return o ? json(200, o) : json(503, {});
        }
        const fichier = fichierDe(u.pathname) && (film ?? FILM);
        if (!fichier) {
            etat.inconnus++;
            return r.writeHead(404, tete).end();
        }
        const taille = fs.statSync(fichier).size;
        const marque = `"mesure-${taille}"`;
        // Une reprise n'est crue que pour le même fichier, comme chez un vrai serveur.
        const plage =
            q.headers['if-range'] && q.headers['if-range'] !== marque
                ? null
                : plageDe(q.headers.range, taille);
        if (plage === false)
            return r
                .writeHead(416, {
                    ...tete,
                    'Content-Range': `bytes */${taille}`,
                })
                .end();
        const [debut, fin] = plage ?? [0, taille - 1];
        etat.films++;
        if (debut) etat.reprises++;
        r.writeHead(plage ? 206 : 200, {
            ...tete,
            ETag: marque,
            'Content-Type': 'video/mp4',
            'Accept-Ranges': 'bytes',
            'Content-Length': fin - debut + 1,
            ...(plage
                ? { 'Content-Range': `bytes ${debut}-${fin}/${taille}` }
                : {}),
        });
        if (q.method === 'HEAD') return r.end();
        const flux = fs.createReadStream(fichier, {
            start: debut,
            end: fin,
            highWaterMark: MORCEAU,
        });
        let attente = null;
        flux.on('data', (morceau) => {
            flux.pause();
            r.write(morceau);
            attente = setTimeout(() => flux.resume(), CHAQUE_MS);
        });
        flux.on('end', () => r.end());
        flux.on('error', () => r.destroy());
        // La pause de l'app coupe la réponse : le fichier se ferme avec elle.
        r.on('close', () => {
            clearTimeout(attente);
            flux.destroy();
        });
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

module.exports = { servir };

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
