// La 4, 22 déc. 2026 — le faux fournisseur des places de la première image : ../gestes-lecture/serveur.cjs, plus le guide de chaque chaîne.
//   node serveur.cjs <port>           sert, jusqu'à ce qu'on l'arrête ; « prêt » quand il écoute
// Le guide : vingt émissions depuis minuit, puis celle en cours, puis une par heure jusqu'à demain soir ; hier aussi. L'émission en cours est donc
// toujours loin du haut de la journée : la liste et le ruban ont un vrai chemin à faire, à toute heure (sauf de 0 h à 0 h 25 : depart.sh attend).
// Une chaîne est muette : demandée, elle ne répond rien. Le guide et la colonne n'attendent pas l'image, et rien ne part chez le vrai fournisseur.
// Jamais une adresse écrite dans la sortie : celles de l'app portent le nom et le mot de passe du compte.
'use strict';
const http = require('node:http');
const { repondre } = require('../gestes-lecture/serveur.cjs');
const AVANT = 20;
const HEURE = 3600;
const DIX_MINUTES = 600;

const minuitDe = (s, jours = 0) => {
    const d = new Date(s * 1000);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + jours);
    return d.getTime() / 1000;
};
const deux = (n) => String(n).padStart(2, '0');
const enTexte = (s) => {
    const d = new Date(s * 1000);
    return `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())} ${deux(d.getHours())}:${deux(d.getMinutes())}:${deux(d.getSeconds())}`;
};

/** Les débuts, dans l'ordre. L'heure est arrondie à dix minutes : deux réponses de la même chaîne disent le même guide. */
function debuts(s) {
    const minuit = minuitDe(s);
    const enCours = Math.floor(s / DIX_MINUTES) * DIX_MINUTES - DIX_MINUTES;
    const tous = [];
    for (let t = minuitDe(s, -1); t < minuit; t += HEURE) tous.push(t);
    for (let i = 0; i < AVANT; i++)
        tous.push(Math.floor(minuit + ((enCours - minuit) * i) / AVANT));
    for (let t = enCours; t < minuitDe(s, 2); t += HEURE) tous.push(t);
    return { tous, enCours };
}

function guide(id, maintenant, combien) {
    const { tous, enCours } = debuts(Math.floor(maintenant / 1000));
    const en64 = (t) => Buffer.from(t).toString('base64');
    const toutes = tous.map((debut, i) => {
        const fin = tous[i + 1] ?? debut + HEURE;
        return {
            id: `${id}${deux(i)}`,
            epg_id: String(id),
            title: en64(`Émission ${i + 1} de la chaîne ${id}`),
            lang: 'fr',
            start: enTexte(debut),
            end: enTexte(fin),
            description: en64('Une émission fabriquée sur ce PC.'),
            channel_id: `mesure.${id}`,
            start_timestamp: String(debut),
            stop_timestamp: String(fin),
            now_playing: debut === enCours ? 1 : 0,
            has_archive: 0,
        };
    });
    return {
        epg_listings: combien
            ? toutes.slice(
                  tous.indexOf(enCours),
                  tous.indexOf(enCours) + combien
              )
            : toutes,
    };
}

/** `null` : une panne (503) ; la copie garde son catalogue tel quel. */
function repondreIci(action, q, maintenant = Date.now()) {
    const id = Number(q.get('stream_id'));
    if (action === 'get_simple_data_table') return guide(id, maintenant);
    if (action === 'get_short_epg')
        return guide(id, maintenant, Number(q.get('limit')) || 4);
    return repondre(action, q, maintenant);
}

const estUneChaine = (chemin) =>
    /^\/live\/[^/]+\/[^/]+\/\d+(\.(ts|m3u8))?$/.test(chemin);

function servir(port) {
    const etat = { guides: 0, chaines: 0, pannes: 0, inconnus: 0 };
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
        if (u.pathname === '/mesure') return json(200, etat);
        if (u.pathname === '/player_api.php') {
            const action = u.searchParams.get('action');
            const o = repondreIci(action, u.searchParams);
            if (action === 'get_simple_data_table') etat.guides++;
            if (!o) etat.pannes++;
            return o ? json(200, o) : json(503, {});
        }
        if (estUneChaine(u.pathname)) return void etat.chaines++;
        etat.inconnus++;
        r.writeHead(404, tete).end();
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

module.exports = { AVANT, guide, repondreIci, estUneChaine, minuitDe, servir };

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
