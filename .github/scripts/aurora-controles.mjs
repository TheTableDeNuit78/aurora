// Les contrôles des styles, de l'accessibilité, des champs, des traductions et des paquets, et deux suites que « nx test » ne lance pas,
// avant un envoi (3O-GITHUB-PASSAGE-AVANT-ENVOI-F2, 22 déc. 2026).
//
//   node .github/scripts/aurora-controles.mjs            tous, l'un après l'autre
//
// Sur le PC, seuls ceux dont les entrées ont bougé se lancent ; ici, tous, sauf une suite longue qui ne lit qu'un dossier (« siBouge ») :
// elle se saute quand ce dossier est comme sur le master public. Un contrôle que package.json n'a plus se saute et se dit ; aucun trouvé : rouge (une liste vide ne prouve rien).
// Chaque rouge publie la fin de sa sortie en une annotation, lisible sans connexion.
import { spawnSync } from 'node:child_process';
import {
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    renameSync,
    rmdirSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// « x » : le script « x:validate » ; un tableau : ces scripts-là, tels quels
export const CONTROLES = [
    'styles:inputs',
    'styles:material-tokens',
    'styles:font-weights',
    'styles:focus-visible',
    'styles:icon-ligatures',
    'styles:theme-references',
    'styles:material-theme-scope',
    'styles:dead',
    'styles:weight',
    'a11y:icon-buttons',
    'a11y:menu-tooltips',
    'ui:form-field-defaults',
    ['i18n:validate', 'i18n:duplicates'],
    ['e2e:task-graphs:validate'],
    ['deps:nx:validate'],
    ['deps:vite:test'],
    ['deps:mpegts:test'],
    ['removed:test'],
];

const E2E = 'apps/electron-backend-e2e';
// Deux suites node:test sans cible « test » : jest en tranches ne les voit pas.
export const SUITES = [
    {
        nom: 'le banc des performances',
        dossier: E2E,
        commande:
            'node ../../node_modules/tsx/dist/cli.mjs --test --test-reporter=tap "src/performance/*.spec.ts"',
        // Rouges sous Windows depuis toujours (droits POSIX, lettre du disque dans path.resolve) ; ceux des liens symboliques, tolérés
        // sur le PC, ne le sont pas ici : la machine a les droits de les créer.
        connus: [
            'the cache root defaults under node_modules and follows the override',
            'creates renderer raw profiles exclusively with owner-only permissions',
            'creates output only after preflight and uses exclusive child mkdir calls',
            'Xtream benchmark mode configuration',
        ],
    },
    {
        nom: 'les essais node:test du dossier des e2e',
        dossier: E2E,
        commande: 'node --test --test-reporter=tap "src/*.test.cjs"',
        connus: [],
    },
    {
        // Personne ne les jouait : l'un d'eux est resté rouge du 26 au 28 déc. 2026 (5-ESSAIS-DES-SONDES-JAMAIS-JOUES-F2). D'abord à blanc ;
        // un vrai contrôle depuis que les 309 y sont verts, sans notes/ ni .aurora (run 52228502255, 28 déc.).
        nom: 'les essais des sondes de vitesse',
        dossier: '.',
        commande:
            'node --test --test-concurrency=2 --test-reporter=tap "tools/aurora-speed/*.test.cjs" "tools/aurora-speed/*.test.mjs"',
        connus: [],
        // Plusieurs minutes, et rien d'autre à lire que ce dossier : tout envoi qui n'y touche pas les attendait pour rien
        siBouge: 'tools/aurora-speed',
    },
    {
        // Seule la photo de l'app du téléphone les jouait : un rouge du 30 déc. 2026 est arrivé sur master avec un avant-envoi vert.
        // 91 essais en 6 s au PC. À BLANC tant qu'ils n'ont pas été verts ici ; ensuite, ôter « aBlanc ».
        nom: "les essais Node de l'app du téléphone",
        dossier: '.',
        commande:
            'node --test --test-concurrency=2 --test-reporter=tap "mobile-shell/tests/*.test.mjs" "mobile-shell/tools/*.test.mjs"',
        connus: [],
        aBlanc: true,
    },
];

// Ce que l'instantané ajoute au commit (instantane.sh). Le reste de .github viendrait du commit lui-même.
const LES_NOTRES =
    /^(?:workflows\/aurora-essais\.yml|scripts\/aurora-[\w-]+\.mjs|aurora-fichiers\.txt|aurora-demande\/.+)$/;

/**
 * Joue <faire> sans le .github que l'instantané ajoute : « removed:test » veut qu'il n'y en ait aucun (C571), et GitHub ne tourne pas
 * sans lui. Un seul fichier d'ailleurs dans .github : rien n'est mis à part, et le contrôle tombe, comme sur le PC.
 */
export function sansNotreGithub(faire, racine = '.') {
    const ici = path.join(racine, '.github');
    const apart = path.join(racine, 'node_modules', '.github-a-part');
    const fichiers = existsSync(ici)
        ? readdirSync(ici, { recursive: true, withFileTypes: true })
              .filter((d) => d.isFile())
              .map((d) =>
                  path
                      .relative(ici, path.join(d.parentPath, d.name))
                      .split(path.sep)
                      .join('/')
              )
        : [];
    if (!fichiers.length || !fichiers.every((x) => LES_NOTRES.test(x)))
        return faire();
    renameSync(ici, apart);
    try {
        return faire();
    } finally {
        renameSync(apart, ici);
    }
}

// Les pages que l'instantané enlève et que la documentation lie. instantane.sh --avant-envoi refuse de partir si l'une d'elles n'est
// plus dans le commit : un lien vers une page vraiment disparue ne se cache pas ici.
export const PAGES_OTEES = ['tv-shell/README.md', 'tv-shell/AGENTS.md'];

/**
 * Joue <faire> avec des pages vides à la place de celles que l'instantané enlève : « removed:test » veut que chaque lien de la
 * documentation mène quelque part (run n° 66). Celles-là seules : tout autre lien cassé tombe, comme sur le PC.
 */
export function avecLesPagesOtees(faire, racine = '.') {
    const pages = [];
    const dossiers = [];
    try {
        for (const p of PAGES_OTEES) {
            const page = path.join(racine, p);
            if (existsSync(page)) continue;
            const dossier = path.dirname(page);
            if (!existsSync(dossier)) {
                mkdirSync(dossier);
                dossiers.push(dossier);
            }
            writeFileSync(page, '');
            pages.push(page);
        }
        return faire();
    } finally {
        for (const page of pages) rmSync(page);
        for (const dossier of dossiers) rmdirSync(dossier);
    }
}

/** Les scripts à lancer et ceux que package.json n'a pas. */
export function partager(scripts, controles = CONTROLES) {
    const voulus = controles.flatMap((c) =>
        Array.isArray(c) ? c : [`${c}:validate`]
    );
    return {
        lances: voulus.filter((s) => scripts[s]),
        absents: voulus.filter((s) => !scripts[s]),
    };
}

/** Une annotation de GitHub tient sur une ligne : ses retours et ses « % » sont codés. */
export const annotation = (sorte, titre, texte) =>
    `::${sorte} title=${titre}::${texte
        .replace(/%/g, '%25')
        .replace(/\r/g, '')
        .replace(/\n/g, '%0A')}`;

/** Les essais tombés d'une sortie TAP (sous-essais compris) qui ne sont pas connus. */
export const neufs = (sortie, connus) => [
    ...new Set(
        [...sortie.matchAll(/^ *not ok \d+ - (.*?)\r?$/gm)].map((m) => m[1])
    ),
].filter((n) => !connus.includes(n));

/**
 * Le code d'une suite : 0 si elle est verte, ou si seuls des connus tombent ; sinon le sien. Un code d'échec sans aucun « not ok »
 * (la commande n'est pas partie) reste rouge ; un code 0 sans un seul essai joué aussi (un motif qui ne trouve plus rien).
 */
export function juger({ code, sortie }, connus) {
    const joues = Number(/^# tests (\d+)/m.exec(sortie)?.[1] ?? 0);
    if (code === 0) return joues ? { code: 0, dit: `${joues} essai(s)` } : { code: 1, dit: 'aucun essai joué' };
    const n = neufs(sortie, connus);
    if (!n.length && /^ *not ok \d+ - /m.test(sortie)) return { code: 0, dit: `${joues} essai(s), seuls des rouges connus` };
    return { code, dit: n.length ? `tombé(s) : ${n.join(' ; ')}` : 'la commande a échoué' };
}

function lancer(commande, dossier = '.') {
    // pnpm est un .cmd sous Windows : sans shell, Node refuse de le lancer. La commande vient des listes d'ici, jamais d'ailleurs.
    const r = spawnSync(commande, {
        shell: true,
        cwd: dossier,
        encoding: 'utf8',
        maxBuffer: 256e6,
    });
    const sortie = `${r.stdout ?? ''}${r.stderr ?? ''}`;
    return {
        code: r.status ?? 1,
        sortie: r.error ? `${sortie}\n${r.error.message}` : sortie,
    };
}

/** Ce dossier est-il le même que sur le master du dépôt public ? Impossible à lire : non, et sa suite se joue. */
export function commeSurMaster(
    dossier,
    git = (...a) => spawnSync('git', a, { encoding: 'utf8' })
) {
    const lu = git('fetch', '--quiet', '--depth=1', 'origin', 'master');
    if (lu.status !== 0) return false;
    const arbre = (ou) => {
        const r = git('rev-parse', '--verify', '--quiet', `${ou}:${dossier}`);
        return r.status === 0 ? r.stdout.trim() : '';
    };
    const ici = arbre('HEAD');
    return ici !== '' && ici === arbre('FETCH_HEAD');
}

export function jouer(scripts, faire = lancer, dire = console.log, suites = SUITES, pareil = commeSurMaster) {
    const { lances, absents } = partager(scripts);
    for (const s of absents) dire(`sauté, package.json ne l'a pas : ${s}`);
    if (!lances.length) {
        dire(annotation('error', 'Contrôles', 'aucun contrôle trouvé dans package.json'));
        return 1;
    }
    const sautees = suites.filter((s) => s.siBouge && pareil(s.siBouge));
    for (const s of sautees) dire(`sautée, ${s.siBouge} est comme sur master : ${s.nom}`);
    const travaux = [
        ...lances.map((s) => ({
            nom: s,
            faire: () => {
                const lui = () => faire(`pnpm run --silent ${s}`);
                const r =
                    s === 'removed:test'
                        ? sansNotreGithub(() => avecLesPagesOtees(lui))
                        : lui();
                return { ...r, dit: '' };
            },
        })),
        ...suites.filter((s) => !sautees.includes(s)).map((s) => ({
            nom: s.nom,
            aBlanc: s.aBlanc === true,
            faire: () => {
                const r = faire(s.commande, s.dossier);
                return { sortie: r.sortie, ...juger(r, s.connus) };
            },
        })),
    ];
    const rouges = [];
    const aBlanc = [];
    for (const t of travaux) {
        const debut = Date.now();
        const { code, sortie, dit } = t.faire();
        const temps = `${Date.now() - debut} ms`;
        dire(`${code === 0 ? 'vert ' : t.aBlanc ? 'À BLANC, tombe' : 'ROUGE'} ${t.nom} (${temps})${dit ? ` — ${dit}` : ''}`);
        if (code === 0 && !t.aBlanc) continue;
        const fin = sortie.trim().split('\n').slice(-25).join('\n') || `code ${code}, aucune sortie`;
        if (t.aBlanc) {
            // Vert ou non, il se dit : c'est ce verdict-là qu'on attend pour en faire un vrai contrôle
            aBlanc.push(t.nom);
            if (code !== 0) dire(sortie);
            dire(annotation('notice', `À blanc ${t.nom}`, `${code === 0 ? 'vert' : 'tombe'} en ${temps}, ${dit}${code === 0 ? '' : `\n${fin}`}`.slice(0, 3500)));
            continue;
        }
        rouges.push(t.nom);
        dire(sortie);
        dire(annotation('error', `Contrôle ${t.nom}`, `${dit ? `${dit}\n` : ''}${fin}`.slice(0, 3500)));
    }
    const juges = travaux.length - aBlanc.length;
    dire(
        annotation(
            'notice',
            'Contrôles',
            `${juges - rouges.length} vert(s) sur ${juges}${aBlanc.length ? ` ; à blanc : ${aBlanc.join(', ')}` : ''}${sautees.length ? ` ; sautée(s), rien n'y bouge : ${sautees.map((s) => s.nom).join(', ')}` : ''}${absents.length ? ` ; absents : ${absents.join(', ')}` : ''}`
        )
    );
    return rouges.length ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    process.exitCode = jouer(
        JSON.parse(readFileSync('package.json', 'utf8')).scripts ?? {}
    );
}
