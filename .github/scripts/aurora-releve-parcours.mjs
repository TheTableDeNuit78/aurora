// LE RELEVÉ DES PARCOURS (la 2, 22 déc. 2026, pour la 3 : fenetre-3.md, « POUR LA 2, SUR GITHUB ») : « pnpm run perf:journeys » joué
// là-bas, ses compteurs dits en annotations, lisibles sans connexion (lire-run-page.cjs).
//
//   node .github/scripts/aurora-releve-parcours.mjs                     joue les parcours, puis lit leur résumé
//   node .github/scripts/aurora-releve-parcours.mjs lire <summary.json> lit seulement un résumé déjà fait
//
// Ce qui se juge ici : les COMPTEURS (appels, changements de page, requêtes), chacun contre sa référence de
// tools/performance/journey-baselines.json. Les millisecondes sont écrites pour l'œil, jamais jugées : la machine est partagée.
// « launch/renderer.initialBytes » se mesure ailleurs (perf:initial-bytes, dans l'avant-envoi) : il n'est pas dans ce résumé.
// GitHub coupe une annotation à 4 096 octets et en garde 10 par étape et par genre : une par parcours, une pour le cliquet.
// Codes : 0 tout tient ; 1 un compteur dépasse sa référence, ou n'a pas été mesuré ; 2 une panne (pas bâti, un parcours tombé).
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const REFERENCES = 'tools/performance/journey-baselines.json';
const DOSSIER = 'dist/performance/journeys';
const AILLEURS = new Set(['launch/renderer.initialBytes']);
const PLACE = 3800;

/** Le texte coupé à la place d'une annotation, sans casser une lettre ; la coupe se dit. */
export function tenir(texte, place = PLACE) {
    if (Buffer.byteLength(texte) <= place) return texte;
    let court = texte;
    while (Buffer.byteLength(court) > place - 20) court = court.slice(0, -50);
    return `${court}\n… (coupé)`;
}
export function annotation(genre, titre, texte) {
    const net = (t) => t.replace(/%/g, '%25').replace(/\r/g, '').replace(/\n/g, '%0A');
    return `::${genre} title=${net(titre).replace(/:/g, '%3A').replace(/,/g, '%2C')}::${net(tenir(texte))}`;
}

/** Les compteurs d'un parcours, chacun avec ses passages et sa référence. */
export function direParcours(id, parcours, references) {
    const lignes = [];
    for (const [nom, valeur] of Object.entries(parcours.counters)) {
        const ref = references.journeys[id]?.[nom];
        const s = parcours.counterStability[nom];
        const passages = s.stable ? `${s.values.length} passages pareils` : `passages ${s.values.join(', ')}`;
        const dit = !ref ? 'sans référence' : `référence ${ref.value}${ref.slack ? ` + ${ref.slack}` : ''}${valeur > ref.value + (ref.slack ?? 0) ? ' : DÉPASSÉE' : ''}`;
        lignes.push(`${nom} = ${valeur} (${passages} ; ${dit})`);
    }
    for (const [nom, pourquoi] of Object.entries(parcours.unavailable ?? {})) lignes.push(`${nom} : pas mesuré, ${pourquoi}`);
    lignes.push(`pour l'œil, en ms : ${Object.entries(parcours.wallClock).map(([n, v]) => `${n} ${v}`).join(' ; ')}`);
    return lignes.join('\n');
}

/** Le détail d'un passage : chaque appel par son nom, et ce qui a bougé à chaque saut (la 2, 22 déc. 2026, 15:09, pour 5-LANCEMENT-COMPTEURS-REMONTES-F2). */
export function direDetail(parcours) {
    const lignes = [];
    // Les appels se redisent dès qu'ils ne sont plus ceux du passage d'avant (la 4, 23 déc. 2026, 5-PARCOURS-COMPTEURS-PILE-F2 : 17, 12, 12, 17, 17).
    let dits = '';
    let elements = false;
    for (const p of parcours.iterations.filter((i) => !i.warmup)) {
        const e = p.evidence ?? {};
        const noms = Object.entries(e.ipcCallsByMethod ?? {}).map(([n, v]) => (v > 1 ? `${n} x${v}` : n));
        const cle = [...noms].sort().join(', ');
        if (cle && cle !== dits) lignes.push(`${dits ? `passage ${p.index}, appels` : 'appels'} : ${noms.join(', ')}`);
        if (cle) dits = cle;
        if (!elements && e.domMutationSlices) {
            elements = true;
            const par = {};
            for (const t of Object.values(e.domMutationSlices)) for (const [n, v] of Object.entries(t)) par[n] = (par[n] ?? 0) + v;
            lignes.push(`changements, par élément : ${Object.entries(par).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([n, v]) => `${n} ${v}`).join(' | ')}`);
        }
        const sauts = [...(e.layoutShift?.shifts ?? []), ...(e.settle?.lateShifts ?? [])];
        for (const s of sauts) {
            const quoi = (s.sources ?? []).map((q) => `${q.node} (x ${q.deltaX}, y ${q.deltaY}, l ${q.deltaWidth}, h ${q.deltaHeight})`).join(' ; ');
            lignes.push(`passage ${p.index}, saut ${s.value} à ${s.sinceStartMs ?? `+${s.afterFirstCardMs}`} ms : ${quoi || 'aucun élément dit'}`);
        }
        // 3O-PARCOURS-LECTURE-DEMANDE-AVANT-CLIC-F2 : l'écart des deux horloges, retiré avant de juger « avant ou après le clic ».
        if (e.rendererClock) {
            const h = e.rendererClock;
            lignes.push(`passage ${p.index}, horloge de la page en avance de ${h.aheadMs.toFixed(2)} ms (lue en ${h.roundTripMs.toFixed(2)} ms) ; la demande la plus proche du clic à ${e.httpBoundaryMarginsMs?.click} ms`);
        }
    }
    return lignes.join('\n');
}

/** Le repos : chaque rafraîchissement par passage, son heure et ce qu'il a changé (la 2, 23 déc. 2026, 06:58 ; a05f82c165 de la 4 : le 6e, 1 passage sur 5). */
export function direRepos(parcours) {
    const lignes = [];
    for (const p of parcours.iterations.filter((i) => !i.warmup)) {
        const repos = p.evidence?.idle;
        if (!repos?.ticks) continue;
        const dits = repos.ticks.map((t) => `${t.sinceIdleStartMs} (${t.hosts.slice(0, 3).join(' + ') || 'rien'}${t.hostsAfterMs === null ? '' : `, +${t.hostsAfterMs}`})`);
        lignes.push(`passage ${p.index}, ${repos.ticks.length} en ${repos.durationMs} ms, repos ouvert à ${repos.ticks[0] ? Math.round(repos.ticks[0].sinceStartMs - repos.ticks[0].sinceIdleStartMs) : '?'} ms : ${dits.join(' | ')}`);
    }
    return lignes.join('\n');
}

/** Les références que ce résumé doit porter : toutes, sauf celle qui se mesure ailleurs. */
export function aJuger(references) {
    return Object.entries(references.journeys)
        .flatMap(([id, l]) => Object.keys(l).map((nom) => `${id}/${nom}`))
        .filter((nom) => !AILLEURS.has(nom));
}

/** Le résumé écrit par CE passage : le plus récent, jamais un plus vieux que son départ. */
export function resumeDe(racine, depuis) {
    const dossier = path.join(racine, DOSSIER);
    if (!existsSync(dossier)) return null;
    const tous = readdirSync(dossier)
        .map((d) => path.join(dossier, d, 'summary.json'))
        .filter((f) => existsSync(f) && statSync(f).mtimeMs >= depuis)
        .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
    return tous[0] ?? null;
}

function lire(fichier) {
    const references = JSON.parse(readFileSync(REFERENCES, 'utf8'));
    const resume = JSON.parse(readFileSync(fichier, 'utf8'));
    for (const [id, parcours] of Object.entries(resume.journeys)) {
        console.log(annotation('notice', `Parcours ${id} (${resume.harness.platform})`, direParcours(id, parcours, references)));
    }
    for (const [id, nom] of [['launch', 'Lancement'], ['playback', 'Lecture'], ['open-source', "Ouverture d'une source"]]) {
        if (resume.journeys[id]) console.log(annotation('notice', `${nom}, le détail`, direDetail(resume.journeys[id]) || 'aucun détail'));
    }
    const repos = resume.journeys.launch && direRepos(resume.journeys.launch);
    if (repos) console.log(annotation('notice', 'Lancement, le repos', repos));
    const noms = aJuger(references);
    const r =spawnSync(process.execPath, ['tools/performance/check-journey-ratchet.mjs', '--summary', fichier, ...noms.flatMap((n) => ['--only', n])], { encoding: 'utf8' });
    const sortie = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
    console.log(sortie);
    // la raison écrite d'une référence peut faire 2 000 lettres : chaque ligne garde son début, la dernière est le bilan
    const court = sortie.split('\n').filter((l) => /^(FAIL|tighten|Journey ratchet|check-journey)/.test(l)).map((l) => l.slice(0, 260)).join('\n');
    console.log(annotation(r.status === 0 ? 'notice' : 'error', `Cliquet des parcours (code ${r.status})`, court || 'aucune ligne reconnue'));
    return r.status === 0 ? 0 : 1;
}

function jouer() {
    const depuis = Date.now();
    const r = spawnSync('pnpm exec nx run electron-backend-e2e:journeys --output-style=static', { shell: true, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    const sortie = `${r.stdout ?? ''}${r.stderr ?? ''}`.replace(/\x1b\[[0-9;]*m/g, '');
    console.log(sortie.split('\n').slice(-400).join('\n'));
    const fichier = resumeDe('.', depuis);
    const code = fichier ? lire(fichier) : 2;
    if (r.status === 0 && fichier) return code;
    const fin = sortie.split('\n').filter((l) => l.trim()).slice(-40).map((l) => l.slice(0, 220)).join('\n');
    console.log(annotation('error', `Parcours, la panne (code ${r.status})`, `${fichier ? 'un parcours est tombé' : 'aucun résumé écrit'}\n${fin}`));
    return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    const [ordre, fichier] = process.argv.slice(2);
    if (ordre === 'lire' && fichier) process.exitCode = lire(fichier);
    else if (!ordre) process.exitCode = jouer();
    else {
        console.error('usage : node aurora-releve-parcours.mjs [lire <summary.json>]');
        process.exitCode = 2;
    }
}
