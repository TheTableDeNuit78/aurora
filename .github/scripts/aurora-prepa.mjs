// LA MACHINE TOUTE PRÊTE (la 8, 25 déc. 2026 ; Hugo #2877) — node, pnpm, node_modules, Electron et Chromium dans UN disque virtuel gardé
// par le cache de GitHub : une machine le télécharge et le monte, au lieu de tout reposer (node 29 s, pnpm 19 s, installer 37 s, Chromium
// 18 s, mesuré sur 12 runs du 24 déc. 2026).
//
//   node .github/scripts/aurora-prepa.mjs faire      le fait en entier et le ferme, prêt à garder (le job « Le disque tout prêt »)
//   node .github/scripts/aurora-prepa.mjs monter     monte celui que le cache a rendu ; node et pnpm passent devant le PATH
//   node .github/scripts/aurora-prepa.mjs installer  rien si le disque est monté ; sinon « pnpm install », comme avant
//
// Un disque et non une archive : 2 000 paquets font plus de cent mille petits fichiers et autant de liens, que Windows met plus longtemps à
// écrire qu'à réinstaller ; un disque est UN fichier.
// Codes : 0 fait ; 2 une panne (la machine s'installe alors comme avant).
import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import path from 'node:path';

const RACINE = process.cwd();
const TEMP = process.env.RUNNER_TEMP ?? tmpdir();
const MODULES = path.join(RACINE, 'node_modules');
const DISQUE = path.join(TEMP, 'aurora-disque', 'modules.vhdx');
const OUTILS = path.join(MODULES, '.aurora-outils');
const PRET = path.join(OUTILS, 'pret');
// « dossier » : le disque est node_modules lui-même ; « lien » : il est monté à côté, et node_modules y mène
const FACON = process.env.AURORA_DISQUE_FACON ?? 'dossier';
const MONTAGE = FACON === 'lien' ? path.join(path.dirname(RACINE), 'aurora-modules') : MODULES;

const net = (t) => String(t ?? '').replace(/\x1b\[[0-9;]*m/g, '');

/** Lance une commande et rend sa sortie ; tombée, l'erreur porte ses dernières lignes : le journal d'un job ne se lit pas sans connexion. */
function lancer(commande, env = {}) {
    const debut = Date.now();
    const r = spawnSync(commande, { shell: true, encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, ...env } });
    const sortie = net(`${r.stdout ?? ''}${r.stderr ?? ''}`);
    console.log(`$ ${commande} (${((Date.now() - debut) / 1000).toFixed(1)} s, code ${r.status})\n${sortie.slice(-6000)}`);
    if (r.status !== 0) throw new Error(`« ${commande} » : code ${r.status} — ${sortie.trim().split(/\r?\n/).slice(-14).join(' | ')}`);
    return sortie;
}

function diskpart(lignes) {
    const f = path.join(TEMP, 'diskpart.txt');
    writeFileSync(f, `${lignes.join('\r\n')}\r\n`);
    lancer(`diskpart /s "${f}"`);
}

/** Windows pose « System Volume Information » à la racine d'un disque, fermé à tous : un outil qui liste node_modules y tomberait. */
function sansDossierDeWindows() {
    const d = path.join(MONTAGE, 'System Volume Information');
    if (!existsSync(d)) return;
    spawnSync(`takeown /f "${d}" /r /d Y & icacls "${d}" /grant *S-1-5-32-544:F /t & rd /s /q "${d}"`, { shell: true, encoding: 'utf8' });
    console.log(`System Volume Information : ${existsSync(d) ? 'encore là' : 'ôté'}`);
}

function relier() {
    if (FACON !== 'lien') return;
    mkdirSync(path.join(MONTAGE, 'node_modules'), { recursive: true });
    symlinkSync(path.join(MONTAGE, 'node_modules'), MODULES, 'junction');
}

/** node et pnpm du disque, devant le PATH des étapes suivantes. */
function prendre() {
    appendFileSync(process.env.GITHUB_PATH, `${path.join(OUTILS, 'node')}\n`);
    appendFileSync(process.env.GITHUB_ENV, `COREPACK_HOME=${path.join(OUTILS, 'corepack')}\n`);
}

const GESTES = {
    faire() {
        mkdirSync(path.dirname(DISQUE), { recursive: true });
        mkdirSync(MONTAGE, { recursive: true });
        diskpart([
            `create vdisk file="${DISQUE}" maximum=16384 type=expandable`,
            `select vdisk file="${DISQUE}"`,
            'attach vdisk',
            'create partition primary',
            'format fs=ntfs label=modules quick',
            `assign mount="${MONTAGE}"`,
        ]);
        sansDossierDeWindows();
        relier();
        lancer('pnpm install --frozen-lockfile');
        // le téléchargement d'Electron rate parfois (run n° 47) : retenté
        for (const attente of [0, 5, 15, 30, 60]) {
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, attente * 1000);
            try {
                lancer('pnpm exec install-electron');
                break;
            } catch (e) {
                if (attente === 60) throw e;
            }
        }
        lancer('pnpm exec playwright install chromium');
        cpSync(path.dirname(process.execPath), path.join(OUTILS, 'node'), { recursive: true });
        const corepack = `"${path.join(OUTILS, 'node', 'corepack.cmd')}"`;
        lancer(`${corepack} install`, { COREPACK_HOME: path.join(OUTILS, 'corepack') });
        lancer(`${corepack} enable --install-directory "${path.join(OUTILS, 'node')}"`, { COREPACK_HOME: path.join(OUTILS, 'corepack') });
        writeFileSync(PRET, `node ${process.version}, ${JSON.parse(readFileSync('package.json', 'utf8')).packageManager.split('+')[0]}`);
        sansDossierDeWindows();
        diskpart([`select vdisk file="${DISQUE}"`, 'detach vdisk']);
        console.log(`::notice title=Le disque tout prêt::fait (${FACON}), ${(statSync(DISQUE).size / 1048576).toFixed(0)} Mo`);
    },
    monter() {
        if (!existsSync(DISQUE)) throw new Error(`${DISQUE} : pas rendu par le cache`);
        mkdirSync(MONTAGE, { recursive: true });
        diskpart([`select vdisk file="${DISQUE}"`, 'attach vdisk', 'select partition 1', `assign mount="${MONTAGE}"`]);
        sansDossierDeWindows();
        relier();
        if (!existsSync(PRET)) throw new Error('le disque est monté, mais il n’est pas entier');
        prendre();
        console.log(`::notice title=La machine toute prête::${readFileSync(PRET, 'utf8')} ; ${cpus()[0].model.trim()}`);
    },
    installer() {
        if (existsSync(PRET)) console.log('tout est déjà sur le disque');
        else lancer('pnpm install --frozen-lockfile');
    },
    dire() {
        console.log(readdirSync(MODULES).filter((x) => !/^[@a-z]/.test(x)).join(', '));
    },
};

const geste = process.argv[2];
try {
    if (!Object.hasOwn(GESTES, geste)) throw new Error(`usage : aurora-prepa.mjs ${Object.keys(GESTES).join(' | ')}`);
    GESTES[geste]();
} catch (e) {
    const niveau = geste === 'installer' ? 'error' : 'warning';
    console.log(`::${niveau} title=La machine toute prête::${geste} : ${String(e.message).replaceAll('%', '%25').replace(/[\r\n]+/g, ' ').slice(0, 3000)}`);
    process.exitCode = 2;
}
