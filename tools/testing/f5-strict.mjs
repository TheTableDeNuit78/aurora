// JETABLE, jamais sur master (la 5, 26 déc. 2026, Hugo #538) : le serveur de l'app (apps/electron-backend) est le seul morceau de l'app dont les types
// sont contrôlés sans « strict » (son tsconfig n'en dit rien, tsconfig.base.json dit false). Ce que « strict » y verrait, avec le tsc du dépôt.
//   node f5-strict.mjs   écrit <temporaire>/f5-strict/vu.json
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const DOSSIER = path.join(
    process.env.RUNNER_TEMP || tmpdir(),
    'f5-strict'
);
export const FAUSSE = 'apps/electron-backend/src/f5-strict-fausse.ts';
const PROJET = 'apps/electron-backend/tsconfig.app.json';
const OPTIONS = [
    '--strict',
    '--noImplicitReturns',
    '--noFallthroughCasesInSwitch',
    '--noImplicitOverride',
];

/** Les lignes d'erreur de tsc : « fichier(ligne,colonne): error TS123: message ». Ce qui n'a pas de fichier est rendu à part. */
export function lire(texte) {
    const vus = [];
    const ailleurs = [];
    for (const ligne of texte.split(/\r?\n/)) {
        const m = /^(\S.*?)\((\d+),\d+\): error TS(\d+): (.*)$/.exec(ligne);
        if (m) vus.push({ f: m[1].replaceAll('\\', '/'), l: Number(m[2]), code: Number(m[3]), dit: m[4] });
        else if (/error TS\d+/.test(ligne)) ailleurs.push(ligne.slice(0, 200));
    }
    return { vus, ailleurs };
}

/** Une valeur qui peut manquer d'abord, puis une fonction qui ne rend rien, puis le reste ; les types jamais écrits (7xxx) en dernier. */
export function rang(code) {
    if ([2531, 2532, 2533, 2721, 2722, 2723, 18047, 18048, 18049].includes(code)) return 0;
    if ([7029, 7030].includes(code)) return 1;
    if ([2322, 2345, 2769, 2488, 2538, 2454].includes(code)) return 2;
    if (code === 18046 || code === 2571) return 4;
    return code >= 7000 && code < 8000 ? 5 : 3;
}

export function morceaux({ normal, strict, s }) {
    const reste = strict.vus.filter((v) => v.f !== FAUSSE);
    const par = new Map();
    for (const v of reste) par.set(v.code, (par.get(v.code) ?? 0) + 1);
    const comptes = [...par].sort((a, b) => rang(a[0]) - rang(b[0]) || b[1] - a[1]).map(([c, n]) => `${c} x${n}`);
    const libs = reste.filter((v) => !v.f.startsWith('apps/electron-backend/')).length;
    const l = [
        `NORMAL ${normal.vus.length} erreurs, STRICT ${reste.length} dont ${libs} hors du serveur, en ${s.join(' et ')} s, fichiers ${new Set(reste.map((v) => v.f)).size}, sans fichier ${strict.ailleurs.length}`,
        `CODES ${comptes.join(' ')}`,
        ...strict.ailleurs.slice(0, 3).map((x) => `SANS FICHIER ${x}`),
    ];
    const groupes = new Map();
    for (const v of reste) {
        const cle = `${v.code} ${v.dit.replace(/\s+/g, ' ').slice(0, 90)}`;
        groupes.set(cle, [...(groupes.get(cle) ?? []), v]);
    }
    const ordre = [...groupes].sort(
        (a, b) => rang(a[1][0].code) - rang(b[1][0].code) || a[1][0].code - b[1][0].code || a[0].localeCompare(b[0])
    );
    for (const [cle, vus] of ordre) {
        const parFichier = new Map();
        for (const v of vus) {
            const f = `${v.f.startsWith('apps/electron-backend/') ? '' : 'LIB '}${path.posix.basename(v.f, '.ts')}`;
            parFichier.set(f, [...(parFichier.get(f) ?? []), v.l]);
        }
        l.push(`${cle} @ ${[...parFichier].map(([f, ls]) => `${f}:${ls.join(',')}`).join(' ')}`);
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

function jouer() {
    const s = [];
    const tsc = (options) => {
        const t0 = Date.now();
        const r = spawnSync(
            process.execPath,
            ['--max-old-space-size=6144', 'node_modules/typescript/bin/tsc', '-p', PROJET, '--noEmit', '--pretty', 'false', ...options],
            { encoding: 'utf8', maxBuffer: 1 << 28 }
        );
        s.push(Math.round((Date.now() - t0) / 1000));
        if (r.error || r.status === null) throw r.error ?? new Error(`tsc arrêté : ${r.signal} ${r.stderr.slice(0, 500)}`);
        return lire(`${r.stdout}\n${r.stderr}`);
    };
    const vu = { normal: tsc([]), strict: tsc(OPTIONS), s };
    mkdirSync(DOSSIER, { recursive: true });
    writeFileSync(path.join(DOSSIER, 'vu.json'), JSON.stringify(vu));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) jouer();
