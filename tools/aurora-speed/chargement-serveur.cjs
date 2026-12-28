// La 1, 24 déc. 2026 (5-PREMIER-CHARGEMENT-LISTES-A-LA-SUITE-F6) — le faux fournisseur du premier chargement d'un compte (measure-chargement.cjs), sur ce PC.
//   le compte de la copie : son abonnement répond, ses listes sont une panne (503) — la copie garde son catalogue tel quel ;
//   un compte « mesure-<n> » : un catalogue entier, de la taille de celui de Hugo (compté dans la copie du profil le 24 déc. 2026).
// LE RYTHME EST UN CHOIX, pas une mesure (aucune durée du vrai fournisseur dans nos notes) : 300 ms avant le premier octet, puis 10 Mo/s. Les trous
// entre deux listes n'en dépendent pas : ils se comptent du dernier octet de l'une à la demande de la suivante.
//   node chargement-serveur.cjs <port>     sert, jusqu'à ce qu'on l'arrête ; « prêt » quand il écoute
//   /mesure     ce que chaque compte « mesure-<n> » a demandé : quoi, quand, son dernier octet, ou quand l'app l'a abandonné
// Jamais une adresse ni un nom écrits dans la sortie : celles de l'app portent le nom et le mot de passe du compte.
'use strict';
const http = require('node:http');
const { repondre } = require('./lecteur-serveur.cjs');

const NEUF = /^mesure-\d+$/;
const RYTHME = { attente: 300, debit: 10e6 };
const TAILLES = {
    live: { titres: 21735, categories: 365 },
    vod: { titres: 106174, categories: 142 },
    series: { titres: 25435, categories: 97 },
};
/** La longueur moyenne d'une adresse d'affiche dans la copie. */
const ADRESSE = 80;
/** Le résumé d'une série : la base ne le garde pas, sa longueur est supposée. */
const RESUME = 'Une série fabriquée sur ce PC pour mesurer un chargement. '
    .repeat(5)
    .trim();

const six = (n) => String(n).padStart(6, '0');

/** Une ligne de chaque liste, avec les champs d'un serveur Xtream. */
function lignes(base) {
    const affiche = (sorte, n) => {
        const debut = `${base}/${sorte}/`;
        return `${debut}${String(n).padStart(ADRESSE - debut.length - 4, '0')}.jpg`;
    };
    const ajout = (n) => String(1700000000 + n);
    return {
        live: (n, categorie) => ({
            num: n,
            name: `Chaîne de mesure numéro ${six(n)}`,
            stream_type: 'live',
            stream_id: n,
            stream_icon: affiche('logos', n),
            epg_channel_id: null,
            added: ajout(n),
            category_id: categorie,
            custom_sid: '',
            tv_archive: 0,
            direct_source: '',
            tv_archive_duration: 0,
        }),
        vod: (n, categorie) => ({
            num: n,
            name: `Film de mesure ${six(n)} (2021)`,
            title: `Film de mesure ${six(n)}`,
            year: '2021',
            stream_type: 'movie',
            stream_id: n,
            stream_icon: affiche('affiches', n),
            rating: '6.5',
            rating_5based: 3.3,
            added: ajout(n),
            category_id: categorie,
            category_ids: [Number(categorie)],
            container_extension: 'mp4',
            custom_sid: '',
            direct_source: '',
        }),
        series: (n, categorie) => ({
            num: n,
            name: `Série de mesure ${six(n)}`,
            series_id: n,
            cover: affiche('series', n),
            plot: RESUME,
            cast: '',
            director: '',
            genre: 'Drame',
            releaseDate: '2021-01-01',
            last_modified: ajout(n),
            rating: '7',
            rating_5based: 3.5,
            backdrop_path: [],
            youtube_trailer: '',
            episode_run_time: '45',
            category_id: categorie,
        }),
    };
}

/** Les six corps d'un compte neuf, préparés une fois : rien à fabriquer pendant une mesure. */
function preparer(base, tailles = TAILLES) {
    const ligne = lignes(base);
    const rang = (n, faire) =>
        Buffer.from(
            JSON.stringify(Array.from({ length: n }, (_, i) => faire(i + 1)))
        );
    const titres = (sorte) =>
        rang(tailles[sorte].titres, (n) =>
            ligne[sorte](n, String(1 + (n % tailles[sorte].categories)))
        );
    const categories = (sorte, nom) =>
        rang(tailles[sorte].categories, (n) => ({
            category_id: String(n),
            category_name: `${nom} ${n}`,
            parent_id: 0,
        }));
    return {
        get_live_categories: categories('live', 'Chaînes de mesure'),
        get_vod_categories: categories('vod', 'Films de mesure'),
        get_series_categories: categories('series', 'Séries de mesure'),
        get_live_streams: titres('live'),
        get_vod_streams: titres('vod'),
        get_series: titres('series'),
    };
}

/** Un corps au rythme choisi ; `fini` : son dernier octet est parti. La demande coupée, plus rien ne part. */
function verser(r, corps, { attente, debit }, fini) {
    const debut = Date.now() + attente;
    let place = 0;
    const horloge = setInterval(() => {
        const permis = Math.min(
            corps.length,
            Math.floor(((Date.now() - debut) / 1000) * debit)
        );
        if (permis > place) {
            r.write(corps.subarray(place, permis));
            place = permis;
        }
        if (place < corps.length) return;
        clearInterval(horloge);
        r.end(fini);
    }, 10);
    r.on('close', () => clearInterval(horloge));
}

function servir(port, { tailles = TAILLES, rythme = RYTHME } = {}) {
    const catalogue = preparer(`http://127.0.0.1:${port}`, tailles);
    const etat = { pannes: 0, inconnus: 0, comptes: {} };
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
        if (u.pathname !== '/player_api.php') {
            etat.inconnus++;
            return r.writeHead(404, tete).end();
        }
        const action = u.searchParams.get('action');
        const compte = u.searchParams.get('username') ?? '';
        const abonnement =
            !action || action === 'get_account_info' ? repondre(action) : null;
        const neuf = NEUF.test(compte);
        const corps = abonnement
            ? Buffer.from(JSON.stringify(abonnement))
            : neuf && Object.hasOwn(catalogue, action)
              ? catalogue[action]
              : null;
        if (!corps) {
            etat.pannes++;
            return json(503, {});
        }
        const demande = {
            quoi: abonnement ? 'compte' : action,
            demande: Date.now(),
            fini: null,
            octets: corps.length,
        };
        if (neuf) (etat.comptes[compte] ??= []).push(demande);
        r.writeHead(200, {
            ...tete,
            'Content-Type': 'application/json',
            'Content-Length': corps.length,
        });
        verser(r, corps, rythme, () => (demande.fini = Date.now()));
        r.on('close', () => {
            if (!demande.fini) demande.coupee = Date.now();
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

module.exports = { TAILLES, RYTHME, preparer, servir };

if (require.main === module) {
    const [port] = process.argv.slice(2);
    if (!/^\d+$/.test(port ?? '')) {
        console.error('usage : node chargement-serveur.cjs <port>');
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
