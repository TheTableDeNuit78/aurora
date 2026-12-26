// JETABLE, jamais sur master (la 5, 26 déc. 2026, Hugo #538) : nos outils et l'app tournent sous node 24, et nos types décrivent node 20
// (@types/node 20.19.9). Combien d'erreurs avec ceux de node 24, qu'Electron pose déjà (24.19.2) ? Rien ne s'installe : sur la machine
// jetable, le dossier du 20 devient un lien vers celui du 24, tsc rejoue, et tout est remis.
//   node f5-noeud.mjs   écrit <temporaire>/f5-noeud/vu.json
import { spawn } from 'node:child_process';
import { mkdirSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const DOSSIER = path.join(process.env.RUNNER_TEMP || tmpdir(), 'f5-noeud');
export const FAUSSE = 'apps/electron-backend/src/f5-noeud-fausse.ts';
const APPS = [
    'apps/electron-backend/tsconfig.app.json',
    'apps/web/tsconfig.app.json',
    'apps/xtream-mock-server/tsconfig.json',
    'apps/stalker-mock-server/tsconfig.json',
];
const types = (version) => path.resolve(`node_modules/.pnpm/@types+node@${version}/node_modules/@types/node`);
const VIEUX = types('20.19.9');
const NEUF = types('24.19.2');

/** Les lignes d'erreur de tsc, et, avec --listFiles, combien de fichiers viennent de chaque description de node. */
export function lire(texte) {
    const vus = [];
    const ailleurs = [];
    const de = {};
    for (const ligne of texte.split(/\r?\n/)) {
        const m = /^(\S.*?)\((\d+),\d+\): error TS(\d+): (.*)$/.exec(ligne);
        const v = /@types\+node@(\d+)\.[^/\\]*[/\\].*\.d\.[cm]?ts$/.exec(ligne);
        if (m) vus.push({ f: m[1].replaceAll('\\', '/'), l: Number(m[2]), code: Number(m[3]), dit: m[4] });
        else if (/error TS\d+/.test(ligne)) ailleurs.push(ligne.slice(0, 200));
        else if (v) de[v[1]] = (de[v[1]] ?? 0) + 1;
    }
    return { vus, ailleurs, de };
}

const cle = (v) => `${v.f}:${v.l}:${v.code}`;

/** Ce que node 24 dit et que node 20 ne disait pas, projet par projet, la fausse erreur à part. */
export function neuves({ avant, apres }) {
    const vues = new Map();
    for (const [projet, r] of Object.entries(apres)) {
        const deja = new Set((avant[projet]?.vus ?? []).map(cle));
        for (const v of r.vus) {
            if (v.f === FAUSSE || deja.has(cle(v))) continue;
            const x = vues.get(cle(v)) ?? { ...v, projets: [] };
            x.projets.push(projet);
            vues.set(cle(v), x);
        }
    }
    return [...vues.values()];
}

const court = (projet) => projet.replace(/\/tsconfig\.(app|spec)\.json$|\/tsconfig\.json$/, (_, x) => (x === 'spec' ? ' (essais)' : ''));

export function morceaux(vu) {
    const reste = neuves(vu);
    const essais = Object.keys(vu.apres).filter((p) => p.endsWith('tsconfig.spec.json'));
    const l = [
        `NEUVES ${reste.length} dans ${new Set(reste.map((v) => v.f)).size} fichiers ; ${Object.keys(vu.apres).length} programmes joués en 24, dont ${essais.length} d'essais, ${Object.keys(vu.avant).length} en 20 ; en ${vu.s} s`,
        ...Object.keys(vu.apres)
            .filter((p) => !p.endsWith('tsconfig.spec.json'))
            .map((p) => {
                const [a, b] = [vu.avant[p], vu.apres[p]];
                const dit = (r) => `${r.vus.length} erreurs, fichiers de node ${JSON.stringify(r.de)}, ${r.s} s`;
                return `${court(p)} : avant ${dit(a)} ; après ${dit(b)}`;
            }),
        ...Object.entries(vu.apres).flatMap(([p, r]) => r.ailleurs.slice(0, 2).map((x) => `SANS FICHIER ${court(p)} ${x}`)),
    ];
    const groupes = new Map();
    for (const v of reste) {
        const nom = `${v.code} ${v.dit.replace(/\s+/g, ' ').slice(0, 170)}`;
        groupes.set(nom, [...(groupes.get(nom) ?? []), v]);
    }
    for (const [nom, vus] of [...groupes].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))) {
        const parFichier = new Map();
        for (const v of vus) parFichier.set(v.f, [...(parFichier.get(v.f) ?? []), v.l]);
        l.push(`${nom} @ ${[...parFichier].map(([f, ls]) => `${f}:${ls.join(',')}`).join(' ')}`);
    }
    return l;
}

/** Les morceaux rangés dans des pages d'au plus <max> octets. */
export function pages(l, max = 3400) {
    const r = [''];
    for (const x of l) {
        const m = Buffer.byteLength(x) > max ? `${x.slice(0, max / 2)} […]` : x;
        if (Buffer.byteLength(r.at(-1)) + Buffer.byteLength(m) + 4 > max) r.push('');
        r[r.length - 1] += `${r.at(-1) ? ' ¦ ' : ''}${m}`;
    }
    return r;
}

function tsc(projet, options = []) {
    return new Promise((bon, mauvais) => {
        const t0 = Date.now();
        const p = spawn(process.execPath, ['--max-old-space-size=4096', 'node_modules/typescript/bin/tsc', '-p', projet, '--noEmit', '--pretty', 'false', ...options], { stdio: ['ignore', 'pipe', 'pipe'] });
        let texte = '';
        for (const flux of [p.stdout, p.stderr]) flux.setEncoding('utf8').on('data', (x) => (texte += x));
        p.once('error', mauvais);
        p.once('close', (code, signal) => {
            const r = { ...lire(texte), s: Math.round((Date.now() - t0) / 1000) };
            if (signal || (code !== 0 && !r.vus.length && !r.ailleurs.length)) mauvais(new Error(`${projet} : code ${code} ${signal ?? ''} ${texte.slice(-400)}`));
            else bon(r);
        });
    });
}

async function jouer() {
    const { discoverSpecTsconfigs } = await import('../typecheck/spec-typecheck.mjs');
    const t0 = Date.now();
    const vu = { avant: {}, apres: {}, s: 0 };
    const tous = async (projets, ou, options) => {
        const file = [...projets];
        await Promise.all(
            [1, 2, 3].map(async () => {
                for (let p = file.shift(); p; p = file.shift()) ou[p] = await tsc(p, options);
            })
        );
    };
    await tous(APPS, vu.avant, ['--listFiles']);
    const essais = discoverSpecTsconfigs(process.cwd());
    renameSync(VIEUX, `${VIEUX}.f5`);
    try {
        symlinkSync(NEUF, VIEUX, 'junction');
        await tous(APPS, vu.apres, ['--listFiles']);
        await tous(essais, vu.apres);
    } finally {
        unlinkSync(VIEUX);
        renameSync(`${VIEUX}.f5`, VIEUX);
    }
    // un programme d'essais qui se plaint en 24 rejoue en 20 : seul ce qui est neuf compte
    await tous(essais.filter((p) => vu.apres[p].vus.length || vu.apres[p].ailleurs.length), vu.avant);
    vu.s = Math.round((Date.now() - t0) / 1000);
    mkdirSync(DOSSIER, { recursive: true });
    writeFileSync(path.join(DOSSIER, 'vu.json'), JSON.stringify(vu));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await jouer();
