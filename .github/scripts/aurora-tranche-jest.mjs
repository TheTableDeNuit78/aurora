// Partage les projets d'essais rapides entre n machines de GitHub (3O-GITHUB-JEST-EN-TRANCHES-F2, 22 déc. 2026).
//
//   node .github/scripts/aurora-tranche-jest.mjs <k>/<n> <projets.json>
//
// <projets.json> : la sortie de « nx show projects --with-target test --json » (la liste vient de nx, jamais d'ici : un projet
// neuf entre tout seul). Écrit sur la sortie la liste de la tranche k, séparée par des virgules, pour « nx run-many --projects= ».
//
// Par projet et non par « jest --shard » : tv, tv-tests, eslint-tools, packaging, performance-tools et repository-skills tournent
// en « node --test », qui ne connaît pas --shard, et une coupe dans chaque projet paierait 4 fois le démarrage de chacun.
// Le partage : du plus long au plus court, chacun à la machine la moins chargée. Les secondes ci-dessous sont celles des
// machines de GitHub (run 51688448431, 25 déc. 2026, leur cache de traduction rendu) : celles du PC, avant, laissaient une machine finir 5 min après les autres. Seuls
// leurs rapports comptent, et les trois premiers pèsent plus que leur durée : ils tiennent leurs trois ouvriers du début à la fin (run 51690768472).
// Un projet sans temps connu compte pour la moyenne. À refaire des annotations « Jest, les durées » d'un run.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const SECONDES = {
    'electron-backend': 335,
    'portal-xtream-feature': 263,
    'ui-playback': 200,
    components: 154,
    'portal-shared-ui': 147,
    'portal-xtream-data-access': 144,
    web: 138,
    'eslint-tools': 126,
    database: 108,
    'portal-stalker-feature': 97,
    'workspace-dashboard-feature': 79,
    'portal-catalog-feature': 73,
    'portal-downloads-feature': 73,
    services: 70,
    'ui-epg': 66,
    'playlist-m3u-feature-player': 63,
    'playlist-shared-ui': 54,
    'workspace-shell-feature': 52,
    tv: 46,
    'xtream-mock-server': 46,
    'playlist-import-feature': 41,
    'portal-stalker-data-access': 31,
    'playback-util': 28,
    'tv-tests': 27,
    'web-backend': 26,
    'portal-shared-data-access': 24,
    'portal-shared-util': 20,
    'workspace-dashboard-data-access': 19,
    packaging: 18,
    'repository-skills': 17,
    '@iptvnator/pipes': 15,
    'shared-portals': 14,
    'ui-icons': 14,
    'workspace-shell-util': 13,
    'shared-interfaces': 12,
    'm3u-state': 11,
    'shared-epg': 11,
    'performance-tools': 8,
    'playback-data-access': 8,
    'stalker-mock-server': 8,
    'epg-data-access': 7,
    'playlist-shared-util': 7,
    'web-e2e': 7,
    'm3u-utils': 5,
    'shared-logging': 5,
    'shared-marketing-fixtures': 5,
    'shared-tmdb': 5,
    'shared-host-health': 4,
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
