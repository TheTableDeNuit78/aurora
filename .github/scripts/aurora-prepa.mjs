// LA MACHINE TOUTE PRÊTE (la 8, 25 déc. 2026 ; Hugo #2877) — node, pnpm, node_modules, Electron et Chromium dans UN disque virtuel gardé
// par le cache de GitHub : une machine le télécharge et le monte, au lieu de tout reposer (node 29 s, pnpm 19 s, installer 37 s, Chromium
// 18 s, mesuré sur 12 runs du 24 déc. 2026).
//
//   node .github/scripts/aurora-prepa.mjs creer      un disque neuf, vide, monté sur node_modules
//   node .github/scripts/aurora-prepa.mjs monter     le disque rendu par le cache, monté sur node_modules
//   node .github/scripts/aurora-prepa.mjs ranger     node et pnpm copiés dedans (après l'installation)
//   node .github/scripts/aurora-prepa.mjs prendre    node et pnpm du disque mis devant le PATH des étapes suivantes
//   node .github/scripts/aurora-prepa.mjs detacher   le disque fermé, avant de le garder
//
// Un disque et non une archive : 2 000 paquets font plus de cent mille petits fichiers et autant de liens, que Windows met plus longtemps à
// écrire qu'à réinstaller ; un disque est UN fichier. Monté dans un dossier (pas sur une lettre) : les liens de pnpm sont des chemins entiers,
// et le code est au même endroit sur chaque machine.
// Codes : 0 fait ; 2 une panne (le job retombe alors sur l'installation ordinaire).
import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const RACINE = process.cwd();
const MODULES = path.join(RACINE, 'node_modules');
export const DISQUE = path.join(process.env.RUNNER_TEMP ?? tmpdir(), 'aurora-disque', 'modules.vhdx');
const OUTILS = path.join(MODULES, '.aurora-outils');

function diskpart(lignes) {
    const f = path.join(process.env.RUNNER_TEMP ?? tmpdir(), 'diskpart.txt');
    writeFileSync(f, `${lignes.join('\r\n')}\r\n`);
    const r = spawnSync('diskpart', ['/s', f], { encoding: 'utf8' });
    console.log(r.stdout ?? '');
    if (r.status !== 0) throw new Error(`diskpart : code ${r.status} ${r.error?.message ?? ''} ${String(r.stdout).split('\n').slice(-6).join(' ')}`);
}

const GESTES = {
    creer() {
        if (existsSync(DISQUE)) throw new Error(`${DISQUE} existe déjà`);
        mkdirSync(path.dirname(DISQUE), { recursive: true });
        mkdirSync(MODULES, { recursive: true });
        diskpart([
            `create vdisk file="${DISQUE}" maximum=16384 type=expandable`,
            `select vdisk file="${DISQUE}"`,
            'attach vdisk',
            'create partition primary',
            'format fs=ntfs label=modules quick',
            `assign mount="${MODULES}"`,
        ]);
    },
    monter() {
        if (!existsSync(DISQUE)) throw new Error(`${DISQUE} : pas rendu par le cache`);
        mkdirSync(MODULES, { recursive: true });
        diskpart([`select vdisk file="${DISQUE}"`, 'attach vdisk', 'select partition 1', `assign mount="${MODULES}"`]);
        if (!existsSync(path.join(MODULES, '.modules.yaml'))) throw new Error('le disque est monté, mais node_modules/.modules.yaml manque');
    },
    ranger() {
        mkdirSync(OUTILS, { recursive: true });
        cpSync(path.dirname(process.execPath), path.join(OUTILS, 'node'), { recursive: true });
        console.log(`node ${process.version} rangé`);
    },
    prendre() {
        const node = path.join(OUTILS, 'node');
        if (!existsSync(path.join(node, 'node.exe'))) throw new Error('node manque sur le disque');
        appendFileSync(process.env.GITHUB_PATH, `${node}\n`);
        appendFileSync(process.env.GITHUB_ENV, `COREPACK_HOME=${path.join(OUTILS, 'corepack')}\nCOREPACK_ENABLE_DOWNLOAD_PROMPT=0\n`);
    },
    detacher() {
        diskpart([`select vdisk file="${DISQUE}"`, 'detach vdisk']);
        console.log(`::notice title=Le disque tout prêt::${(statSync(DISQUE).size / 1048576).toFixed(0)} Mo`);
    },
};

const geste = process.argv[2];
try {
    if (!Object.hasOwn(GESTES, geste)) throw new Error(`usage : aurora-prepa.mjs ${Object.keys(GESTES).join(' | ')}`);
    GESTES[geste]();
} catch (e) {
    console.log(`::warning title=La machine toute prête::${geste} : ${String(e.message).replace(/[\r\n]+/g, ' ').slice(0, 900)}`);
    process.exitCode = 2;
}
