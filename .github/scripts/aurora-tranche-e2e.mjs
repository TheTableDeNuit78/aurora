// Partage les e2e Electron et web entre les machines de GitHub selon les temps du run d'avant (3O-GITHUB-TRANCHES-PAR-TEMPS-F2,
// 22 déc. 2026). « playwright --shard » coupe au NOMBRE d'essais : au run n° 3, une machine Electron finissait en 10 min 33 et une autre
// en 15 min 59. Ici chaque fichier pèse son temps mesuré, et va, du plus long au plus court, à la machine la moins chargée.
//
//   node .github/scripts/aurora-tranche-e2e.mjs repartir <temps.json>
//       le job du partage, UNE fois par run : écrit « electron=[…] » et « web=[…] », les matrices des deux jobs. Une seule fois : si
//       chaque machine partageait de son côté avec des temps différents, un fichier pourrait n'être joué nulle part, sans rien dire.
//       <temps.json> absent ou illisible (le 1er run, le cache effacé) : chaque fichier pèse son nombre d'essais, et c'est dit.
//   node .github/scripts/aurora-tranche-e2e.mjs relever <results.json> "<fichiers de la tranche>" <releve.json>
//       sur chaque machine, après ses essais : le temps de chaque fichier. Un fichier de la tranche absent du résultat : code 1 — un
//       essai jamais joué ne passe pas pour vert. Il dit aussi, dans une annotation « Nuit e2e web 2/4 », les fichiers verts et
//       tombés de la machine : notes/a-deux-outils/noter-nuit-github.cjs les lit sur la page du run (5 nuits vertes, C620).
//   node .github/scripts/aurora-tranche-e2e.mjs dire <results.json> <nom> <n/total>
//       la même annotation, seule, pour un job sans tranche (le téléphone relié au PC, les e2e de la PWA construite).
//   node .github/scripts/aurora-tranche-e2e.mjs reunir <dossier des relevés> <temps.json>
//       le dernier job : les relevés du run par-dessus les temps d'avant (gardés pour une machine tombée), sans les fichiers partis.
//
// Codes : 0 fait ; 1 un fichier de la tranche n'a pas joué ; 2 mal appelé, ou rien à partager.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const SUITES = {
    electron: { dossier: 'apps/electron-backend-e2e/src', tranches: 10 },
    web: { dossier: 'apps/web-e2e/src', tranches: 4 },
};

// La commande passe par cmd.exe (le lanceur de pnpm), qui coupe une ligne à 8 191 caractères.
const LIGNE_MAX = 6000;

/** Les fichiers d'essais d'une suite et leur nombre d'essais écrits ; la même règle que « testMatch: **\/*.e2e.ts ». */
export function lister(racine, dossier) {
    return readdirSync(join(racine, dossier), { recursive: true })
        .map((f) => String(f).replaceAll('\\', '/'))
        .filter((f) => f.endsWith('.e2e.ts'))
        .sort()
        .map((nom) => {
            // le nom part dans une ligne de commande : rien d'autre que des lettres, des chiffres, « . », « - », « _ » et « / »
            if (!/^[\w./-]+$/.test(nom)) throw new Error(`nom de fichier refusé : « ${nom} »`);
            const texte = readFileSync(join(racine, dossier, nom), 'utf8');
            return { nom, essais: Math.max(1, (texte.match(/^\s*test\(/gm) ?? []).length) };
        });
}

/** Les temps d'une suite, en ms par fichier ; {} si le fichier manque ou ne se lit pas (dit, jamais bloquant). */
export function lireTemps(chemin, suite) {
    if (!chemin || !existsSync(chemin)) return {};
    try {
        const t = JSON.parse(readFileSync(chemin, 'utf8'))?.[suite];
        return Object.fromEntries(Object.entries(t ?? {}).filter(([, ms]) => Number.isFinite(ms) && ms >= 0));
    } catch (e) {
        console.error(`temps illisibles (${e.message}) : partage au nombre d'essais`);
        return {};
    }
}

/** Les n tranches, chacune { fichiers, ms } : le même partage à chaque appel pour les mêmes entrées. */
export function partager(fichiers, n, temps) {
    const connus = fichiers.filter((f) => Object.hasOwn(temps, f.nom));
    // un fichier neuf : son nombre d'essais, au temps moyen d'un essai des fichiers connus
    const parEssai = connus.length
        ? connus.reduce((a, f) => a + temps[f.nom], 0) / connus.reduce((a, f) => a + f.essais, 0)
        : 1;
    const tranches = Array.from({ length: n }, () => ({ fichiers: [], ms: 0 }));
    const poids = fichiers
        .map((f) => ({ nom: f.nom, ms: Object.hasOwn(temps, f.nom) ? temps[f.nom] : f.essais * parEssai }))
        .sort((a, b) => b.ms - a.ms || (a.nom < b.nom ? -1 : 1));
    for (const { nom, ms } of poids) {
        // à charge égale, la machine qui a le moins de fichiers : sans elle, tous ceux qui pèsent 0 iraient à la même
        const t = tranches.reduce((a, b) => (b.ms < a.ms || (b.ms === a.ms && b.fichiers.length < a.fichiers.length) ? b : a));
        t.fichiers.push(nom);
        t.ms += ms;
    }
    for (const t of tranches) t.fichiers.sort();
    return { tranches, connus: connus.length };
}

/** La matrice d'une suite : [{ n: 1, nom: '1/10', fichiers: 'src/a.e2e.ts src/b.e2e.ts' }, …] ; refuse un partage qui perd ou double un fichier. */
export function matrice(racine, suite, temps) {
    const { dossier, tranches: n } = SUITES[suite];
    const fichiers = lister(racine, dossier);
    if (fichiers.length < n) throw new Error(`${suite} : ${fichiers.length} fichier(s) d'essais pour ${n} machines`);
    const { tranches, connus } = partager(fichiers, n, temps);
    const places = tranches.flatMap((t) => t.fichiers).sort();
    if (places.join('\n') !== fichiers.map((f) => f.nom).join('\n')) throw new Error(`${suite} : le partage perd ou double un fichier`);
    // Playwright lit chaque nom comme un motif, cherché dans le chemin entier : un nom qui en prendrait un autre jouerait ce fichier deux fois
    for (const { nom } of fichiers) {
        const pris = fichiers.filter((f) => new RegExp(`src/${nom}`).test(`/src/${f.nom}`));
        if (pris.length !== 1) throw new Error(`${suite} : « ${nom} » prend ${pris.length} fichiers : ${pris.map((f) => f.nom).join(', ')}`);
    }
    const lignes = tranches.map((t, i) => ({ n: i + 1, nom: `${i + 1}/${n}`, fichiers: t.fichiers.map((f) => `src/${f}`).join(' ') }));
    const longue = lignes.find((l) => l.fichiers.length > LIGNE_MAX);
    if (longue) throw new Error(`${suite} ${longue.nom} : ${longue.fichiers.length} caractères de fichiers, ${LIGNE_MAX} au plus`);
    const charge = (t) => (connus ? `${Math.round(t.ms / 1000)} s` : `${t.ms} essais`);
    console.error(`${suite} : ${fichiers.length} fichiers, ${connus} au temps connu ; par machine : ${tranches.map(charge).join(', ')}`);
    return lignes;
}

/**
 * Le temps de chaque fichier d'un results.json de Playwright : le dernier passage de chaque essai (une reprise ne compte pas double).
 * Un essai sauté a un résultat (« skipped ») ; un essai jamais lancé (délai global, série coupée) n'en a aucun : son fichier n'est pas rendu.
 */
export function mesurer(resultats) {
    const ms = {};
    const coupes = new Set();
    const voir = (s) => {
        for (const spec of s.specs ?? []) {
            const f = spec.file.replaceAll('\\', '/');
            for (const t of spec.tests) {
                if (!t.results.length) coupes.add(f);
                ms[f] = (ms[f] ?? 0) + (t.results.at(-1)?.duration ?? 0);
            }
        }
        for (const enfant of s.suites ?? []) voir(enfant);
    };
    for (const s of resultats.suites ?? []) voir(s);
    for (const f of coupes) delete ms[f];
    return ms;
}

/**
 * Les fichiers joués d'un results.json, jugés comme nuits-vertes.cjs les juge : tombé dès qu'un de ses essais est rouge, ou vert seulement à
 * sa reprise ; vert si un essai au moins a joué et que tous sont verts. Tous sautés, ou un essai jamais lancé : ni l'un ni l'autre.
 */
export function etatsDe(resultats) {
    const [verts, tombes, coupes] = [new Set(), new Set(), new Set()];
    const voir = (s) => {
        for (const spec of s.specs ?? []) {
            const f = spec.file.replaceAll('\\', '/');
            for (const t of spec.tests) {
                if (!t.results.length) coupes.add(f);
                if (t.status === 'unexpected' || t.status === 'flaky') tombes.add(f);
                else if (t.status === 'expected') verts.add(f);
            }
        }
        for (const enfant of s.suites ?? []) voir(enfant);
    };
    for (const s of resultats.suites ?? []) voir(s);
    return { verts: [...verts].filter((f) => !tombes.has(f) && !coupes.has(f)).sort(), tombes: [...tombes].sort() };
}

function dire(resultats, nom, place) {
    if (!existsSync(resultats)) {
        console.log(`::error title=Des essais n'ont pas joué::${nom} ${place} : aucun résultat écrit`);
        return 1;
    }
    const r = JSON.parse(readFileSync(resultats, 'utf8'));
    const message = JSON.stringify({ debut: r.stats?.startTime ?? null, ...etatsDe(r) });
    console.log(`::notice title=Nuit e2e ${nom} ${place}::${message.replaceAll('%', '%25')}`);
    return 0;
}

function relever(resultats, fichiers, sortie) {
    const attendus = fichiers.split(/\s+/).filter(Boolean).map((f) => f.replace(/^src\//, ''));
    if (!attendus.length) throw new Error('la tranche ne nomme aucun fichier');
    const ms = existsSync(resultats) ? mesurer(JSON.parse(readFileSync(resultats, 'utf8'))) : {};
    mkdirSync(dirname(sortie), { recursive: true });
    writeFileSync(sortie, JSON.stringify(ms));
    // web-2.json : la 2e machine du web ; sans résultat, l'annotation des absents, plus bas, le dit déjà
    const [, suite, n] = /(\w+)-(\d+)\.json$/.exec(sortie) ?? [];
    if (SUITES[suite] && existsSync(resultats)) dire(resultats, suite, `${n}/${SUITES[suite].tranches}`);
    const absents = attendus.filter((f) => !Object.hasOwn(ms, f));
    console.error(`${attendus.length - absents.length} fichier(s) joué(s) en entier sur ${attendus.length}`);
    if (!absents.length) return 0;
    console.log(`::error title=Des essais n'ont pas joué::${existsSync(resultats) ? '' : 'aucun résultat écrit ; '}${absents.join(', ')}`);
    return 1;
}

function reunir(racine, dossier, chemin) {
    const neufs = existsSync(dossier) ? readdirSync(dossier, { recursive: true }).map(String).filter((f) => f.endsWith('.json')).sort() : [];
    const temps = {};
    for (const suite of Object.keys(SUITES)) {
        const tous = { ...lireTemps(chemin, suite) };
        // le nom d'un relevé commence par sa suite : electron-3.json, web-1.json
        for (const f of neufs.filter((x) => x.replaceAll('\\', '/').split('/').at(-1).startsWith(`${suite}-`)))
            try {
                Object.assign(tous, JSON.parse(readFileSync(join(dossier, f), 'utf8')));
            } catch (e) {
                console.error(`relevé illisible, laissé : ${f} (${e.message})`);
            }
        const la = new Set(lister(racine, SUITES[suite].dossier).map((f) => f.nom));
        temps[suite] = Object.fromEntries(Object.entries(tous).filter(([f]) => la.has(f)).sort(([a], [b]) => (a < b ? -1 : 1)));
        console.error(`${suite} : ${Object.keys(temps[suite]).length} fichiers au temps connu sur ${la.size}`);
    }
    writeFileSync(chemin, JSON.stringify(temps));
    return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [geste, ...a] = process.argv.slice(2);
    const racine = process.cwd();
    try {
        if (geste === 'repartir') {
            // les deux matrices d'abord, puis l'écriture : une suite impossible à partager n'en laisse pas une moitié
            const lignes = Object.keys(SUITES).map((s) => `${s}=${JSON.stringify(matrice(racine, s, lireTemps(a[0], s)))}`);
            console.log(lignes.join('\n'));
        } else if (geste === 'relever' && a.length === 3) process.exitCode = relever(...a);
        else if (geste === 'reunir' && a.length === 2) process.exitCode = reunir(racine, ...a);
        else if (geste === 'dire' && a.length === 3) process.exitCode = dire(...a);
        else throw new Error('usage : repartir <temps.json> | relever <results.json> "<fichiers>" <releve.json> | reunir <dossier> <temps.json> | dire <results.json> <nom> <n/total>');
    } catch (e) {
        console.error(`aurora-tranche-e2e : ${e.message}`);
        console.log(geste === 'repartir' ? '' : `::error title=Le partage des e2e::${e.message}`);
        process.exitCode = 2;
    }
}
