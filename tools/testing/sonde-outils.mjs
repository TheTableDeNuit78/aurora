// UNE SONDE, jamais commitée (la 4, 26 déc. 2026, #538) : deux réglages de jest comparés sur la même machine de GitHub.
// Posée par un patch dans tools/testing/ ; faire-patch.cjs, à côté, l'écrit.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const RACINE = fileURLToPath(new URL('../../', import.meta.url));
export const TMP = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'outils-'));
const WEB_ESM = 'jest.web-esm.workspace.ts';
const lire = (f) => fs.readFileSync(path.join(RACINE, f), 'utf8');

// les mêmes mots que compter-specs.sh : ni Angular, ni page, ni rien que seul un navigateur donne
const ECRAN = /TestBed|@angular\/|ng-mocks|\bdocument\b|\bwindow\b|localStorage|sessionStorage|indexedDB|HTMLElement|\bElement\b|navigator|DOMParser|matchMedia|MutationObserver|ResizeObserver|IntersectionObserver|requestAnimationFrame|\bEvent\(|CustomEvent|KeyboardEvent|MouseEvent|PointerEvent|\bImage\b|\bBlob\b|\bFile\b|FileReader|XMLHttpRequest|\blocation\b|\bhistory\b|customElements|getComputedStyle/;

function proche(f, noms) {
    for (let d = path.posix.dirname(f); d !== '.' && d !== '/'; d = path.posix.dirname(d))
        for (const n of noms) if (fs.existsSync(path.join(RACINE, d, n))) return `${d}/${n}`;
    return null;
}
/** La config de jest d'un fichier d'essais, comme aurora-petits.mjs la choisit. */
function configDe(spec) {
    const projet = proche(spec, ['project.json']);
    if (projet && lire(projet).includes('run-web-esm-lib-tests')) return WEB_ESM;
    return proche(spec, ['jest.config.ts', 'jest.config.cts']) ?? WEB_ESM;
}

/** Les essais qui passent par jsdom, avec ou sans écran, par config, la plus grosse d'abord : [[config, fichiers]]. */
export function groupes(ecran) {
    const l = spawnSync('git', ['ls-files', 'apps/web/*.spec.ts', 'libs/*.spec.ts'], { cwd: RACINE, encoding: 'utf8', maxBuffer: 1 << 26 });
    const parConf = new Map();
    for (const f of l.stdout.split('\n').map((x) => x.trim()).filter(Boolean)) {
        const texte = lire(f);
        // deux vraies pages Chromium : hors du sujet
        if (/chromium|@jest-environment/i.test(texte) || ECRAN.test(texte) !== ecran) continue;
        const conf = configDe(f);
        if (/testEnvironment: 'node'/.test(lire(conf))) continue;
        parConf.set(conf, [...(parConf.get(conf) ?? []), f]);
    }
    return [...parConf].sort((a, b) => b[1].length - a[1].length);
}
/** n fichiers au plus, pris régulièrement dans la liste. */
export const pris = (l, n) => (l.length <= n ? l : Array.from({ length: n }, (_, i) => l[Math.floor((i * l.length) / n)]));

let rang = 0;
/** Un jest entier, du lancement à la sortie : ses secondes, ses verts, ses rouges par fichier. */
export function jest(conf, fichiers, options = [], envPlus = {}) {
    const json = path.join(TMP, `r-${++rang}.json`);
    const env = { ...process.env, TEMP: TMP, TMP, JEST_CACHE_DIRECTORY: path.join(TMP, 'jest'), ...envPlus };
    delete env.NODE_TEST_CONTEXT;
    delete env.NODE_OPTIONS;
    if (conf === WEB_ESM || conf === 'apps/web/jest.config.ts') env.NODE_OPTIONS = '--experimental-vm-modules';
    const t0 = performance.now();
    const p = spawnSync(
        process.execPath,
        ['node_modules/jest/bin/jest.js', '-c', conf, '--ci', '--silent', '--forceExit', '--maxWorkers=3', '--json', `--outputFile=${json}`, ...options, '--runTestsByPath', ...fichiers],
        { cwd: RACINE, env, encoding: 'utf8', maxBuffer: 1 << 28, timeout: 5 * 60_000 }
    );
    const s = (performance.now() - t0) / 1000;
    if (!fs.existsSync(json)) throw new Error(`jest sans résultat, code ${p.status} : ${`${p.stderr}${p.stdout}`.replace(/\s+/g, ' ').slice(-300)}`);
    const r = JSON.parse(fs.readFileSync(json, 'utf8'));
    const rouges = r.testResults
        .filter((x) => x.status === 'failed')
        .map((x) => ({ f: path.basename(x.name), n: x.assertionResults.filter((a) => a.status === 'failed').length, m: (x.assertionResults.find((a) => a.status === 'failed')?.failureMessages?.[0] ?? x.message ?? '').replace(/\u001b\[[0-9;]*m/g, '').replace(/\s+/g, ' ').slice(0, 90) }));
    console.log(`${conf} ${options.join(' ')} : ${s.toFixed(1)} s, ${r.numPassedTests} verts, ${r.numFailedTests} rouges, ${JSON.stringify(rouges)}`);
    return { s, verts: r.numPassedTests, tombes: r.numFailedTests, rouges };
}
export const mediane = (l) => [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)];
export const sec = (l) => l.map((x) => x.s.toFixed(1)).join(' ');
export const court = (conf) => conf.replace('/jest.config.ts', '').replace('jest.web-esm.workspace.ts', 'web-esm');
/** Une ligne, 390 lettres : ce que le verdict de GitHub garde d'un essai tombé. */
export const dire = (t) => { throw new Error(t.replace(/\s+/g, ' ').slice(0, 390)); };
