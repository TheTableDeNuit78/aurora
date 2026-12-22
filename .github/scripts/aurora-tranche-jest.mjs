// Partage les projets d'essais rapides entre n machines de GitHub (3O-GITHUB-JEST-EN-TRANCHES-F2, 22 déc. 2026).
//
//   node .github/scripts/aurora-tranche-jest.mjs <k>/<n> <projets.json>
//
// <projets.json> : la sortie de « nx show projects --with-target test --json » (la liste vient de nx, jamais d'ici : un projet
// neuf entre tout seul). Écrit sur la sortie la liste de la tranche k, séparée par des virgules, pour « nx run-many --projects= ».
//
// Par projet et non par « jest --shard » : tv, tv-tests, eslint-tools, packaging, performance-tools et repository-skills tournent
// en « node --test », qui ne connaît pas --shard, et une coupe dans chaque projet paierait 4 fois le démarrage de chacun.
// Le partage : du plus long au plus court, chacun à la machine la moins chargée. Les secondes ci-dessous sont celles du PC
// (jest entier du 21 déc. 2026) ; seuls leurs rapports comptent. Un projet sans temps connu compte pour la moyenne.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const SECONDES = {
    'electron-backend': 141,
    'portal-xtream-feature': 82,
    web: 79,
    'portal-catalog-feature': 76,
    'portal-shared-ui': 75,
    'eslint-tools': 74,
    'portal-stalker-feature': 70,
    'workspace-dashboard-feature': 64,
    'portal-downloads-feature': 64,
    'workspace-shell-feature': 63,
    'portal-xtream-data-access': 58,
    'playlist-import-feature': 55,
    'playlist-shared-ui': 52,
    'shared-portals': 45,
    components: 45,
    database: 42,
    'ui-playback': 41,
    'playback-util': 40,
    'ui-epg': 34,
    'playlist-m3u-feature-player': 32,
    'portal-shared-data-access': 32,
    'portal-stalker-data-access': 30,
    services: 26,
    'workspace-shell-util': 21,
    'repository-skills': 20,
    tv: 20,
    'xtream-mock-server': 18,
    'm3u-state': 18,
    'epg-data-access': 18,
    'workspace-dashboard-data-access': 17,
    'playlist-shared-util': 16,
    'tv-tests': 15,
    'web-backend': 15,
    'playback-data-access': 15,
    'portal-shared-util': 13,
    '@iptvnator/pipes': 13,
    'performance-tools': 10,
    'shared-tmdb': 9,
    'm3u-utils': 6,
    packaging: 5,
    'shared-interfaces': 5,
    'shared-host-health': 4,
    'ui-icons': 4,
    'shared-epg': 4,
    'shared-logging': 4,
    'stalker-mock-server': 3,
    'shared-marketing-fixtures': 2,
};

/** Les n tranches, chacune { projets, secondes } ; le même partage à chaque appel pour les mêmes projets. */
export function partager(projets, n, secondes = SECONDES) {
    const connus = Object.values(secondes);
    const moyenne = connus.reduce((a, b) => a + b, 0) / (connus.length || 1);
    const tranches = Array.from({ length: n }, () => ({ projets: [], secondes: 0 }));
    const poids = [...new Set(projets)]
        .map((nom) => ({ nom, s: Object.hasOwn(secondes, nom) ? secondes[nom] : moyenne }))
        .sort((a, b) => b.s - a.s || (a.nom < b.nom ? -1 : 1));
    for (const { nom, s } of poids) {
        const t = tranches.reduce((a, b) => (b.secondes < a.secondes ? b : a));
        t.projets.push(nom);
        t.secondes += s;
    }
    return tranches;
}

export function choisir(argument, projets) {
    const m = /^([1-9]\d*)\/([1-9]\d*)$/.exec(argument || '');
    if (!m || +m[1] > +m[2]) throw new Error(`tranche « ${argument} » : attendu k/n, avec k de 1 à n`);
    if (!Array.isArray(projets) || !projets.length || projets.some((p) => typeof p !== 'string' || !p || /[\s,]/.test(p)))
        throw new Error('la liste des projets est vide ou illisible : rien ne serait essayé');
    const t = partager(projets, +m[2])[+m[1] - 1];
    // une machine sans projet : « nx run-many --projects= » vide essaierait tout, ou rien, sans le dire
    if (!t.projets.length) throw new Error(`la tranche ${argument} est vide : trop de tranches pour ${projets.length} projets`);
    return t;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        const t = choisir(process.argv[2], JSON.parse(readFileSync(process.argv[3], 'utf8').replace(/^\uFEFF/, '')));
        console.error(`tranche ${process.argv[2]} : ${t.projets.length} projets, ~${Math.round(t.secondes)} s du PC`);
        console.log(t.projets.join(','));
    } catch (e) {
        console.error(`aurora-tranche-jest : ${e.message}`);
        process.exit(2);
    }
}
