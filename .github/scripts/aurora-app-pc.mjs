// L'APP DU PC, CONSTRUITE LÀ-BAS (la 4, 28 déc. 2026 ; C731 C, Hugo #3098, 18:57 : « si on peut emttre plus de truc la bas go le faire
// pour liberer ici ») : la même app que make-app.sh (la même cible, les mêmes réglages), son inventaire dit en annotations, lisibles sans
// compte. « Releve app-pc » ne dépose rien ; « Releve app-pc depot » la dépose en version publique, pc-<commit> (C732 A, Hugo #3107, 28 déc.
// 2026, 19:26 : « oui pour ca »), JAMAIS « latest » : l'app du téléphone y lit sa mise à jour (mobile-shell/android/app/build.gradle).
//
//   là-bas  node .github/scripts/aurora-app-pc.mjs batir             construit dist/executables/win-unpacked ; MESSAGE : celui du commit public
//           node .github/scripts/aurora-app-pc.mjs dire              l'inventaire de cette app, en annotations
//           node .github/scripts/aurora-app-pc.mjs peser             ce que prendrait son paquet (temps, taille), selon la façon
//           node .github/scripts/aurora-app-pc.mjs paquet            l'app en 7z, son inventaire et sa fiche, dans depot/
//           node .github/scripts/aurora-app-pc.mjs deposer           depot/ en version pc-<commit> ; les plus vieilles effacées (dans un job
//                                                                    à part, seul à pouvoir écrire dans le dépôt)
//   au PC   node aurora-app-pc.mjs prendre <commit> <dossier neuf>            l'app déposée : téléchargée, vérifiée, dépliée ; chaque temps dit
//           node aurora-app-pc.mjs inventaire <dossier> <sortie.txt>          celui d'une app d'ici
//           node aurora-app-pc.mjs coller <verdicts/x-page.json> <sortie.txt> celui de là-bas, relu dans la page du run
//           node aurora-app-pc.mjs comparer <ici.txt> <labas.txt>             chaque fichier qui diffère ; code 1 s'il y en a
//
// Un inventaire : une ligne par fichier, « chemin<tab>octets<tab>empreinte » (sha256, 12 signes), l'intérieur d'app.asar compris (son en-tête
// porte déjà la taille et l'empreinte de chacun), et Aurora.exe une 2e fois, sans l'empreinte de l'archive qu'il porte. Codes : 0 fait ou pareil, 1 des écarts, 2 une panne.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib';

const APP = 'dist/executables/win-unpacked';
// le même chemin et les mêmes quatre clés que le fichier de make-app.sh, qui est hors de git
const REGLAGES = 'notes/mesures-hooks/maker-sans-installeur.json';
const FFMPEG = 'node_modules/ffmpeg-static/ffmpeg.exe';
const ASAR = 'resources/app.asar';
const EXE = 'Aurora.exe';
const EMPREINTE = 12;
// ce que l'app doit porter pour être déposée en public : la licence d'IPTVnator (MIT), celle de ffmpeg (GPL 3) et où est son code source
const NOTICES = ['LICENSE.md', 'THIRD-PARTY-NOTICES.txt', 'resources/app.asar.unpacked/node_modules/ffmpeg-static/ffmpeg.exe.LICENSE'];
const DEPOT = 'depot';
const FICHE = 'aurora-pc.json';
const INVENTAIRE = 'inventaire.txt';
const TEXTE = 'version.md';
// la neuve et celle d'avant : un PC qui prend encore l'ancienne n'est pas coupé
const GARDEES = 2;
const VERSIONS = 'https://github.com/TheTableDeNuit78/aurora/releases/download';
// GitHub coupe une annotation à 4 096 octets et en garde 10 par étape et par genre
const OCTETS = 3800;
const PAR_GENRE = 10;

const propre = (t) => t.replace(/%/g, '%25').replace(/\r/g, '').replace(/\n/g, '%0A');
export const annotation = (genre, titre, texte) => `::${genre} title=${propre(titre).replace(/:/g, '%3A').replace(/,/g, '%2C')}::${propre(texte)}`;
const tenir = (t) => {
    let court = t;
    while (Buffer.byteLength(court) > OCTETS) court = court.slice(-Math.floor(court.length * 0.95));
    return court;
};

/** Le commit SOURCE (celui de master), que l'instantané met au bout de son message ; jamais le commit public : exe-a-jour.cjs le cherche ici. */
export function commitSource(message) {
    return /\(([0-9a-f]{10})\)$/.exec(String(message ?? '').split('\n')[0].trim())?.[1].slice(0, 9) ?? null;
}

/** L'en-tête d'une archive asar, en octets : la liste de ses fichiers, en JSON. */
function enTete(fichier) {
    const fd = openSync(fichier, 'r');
    try {
        const tete = Buffer.alloc(16);
        readSync(fd, tete, 0, 16, 0);
        const texte = Buffer.alloc(tete.readUInt32LE(12));
        readSync(fd, texte, 0, texte.length, 16);
        return texte;
    } finally {
        closeSync(fd);
    }
}

/** Chaque fichier rangé dans une archive asar : { chemin, taille, empreinte } ; ceux qu'elle laisse à côté (unpacked) se lisent sur le disque. */
export function lireAsar(fichier) {
    const tous = [];
    const voir = (noeud, dans) => {
        for (const [nom, n] of Object.entries(noeud.files)) {
            const chemin = dans ? `${dans}/${nom}` : nom;
            if (n.files) voir(n, chemin);
            else if (!n.unpacked) tous.push({ chemin, taille: n.size ?? 0, empreinte: n.integrity?.hash?.slice(0, EMPREINTE) ?? (n.link ? `lien ${n.link}` : 'aucune') });
        }
    };
    voir(JSON.parse(enTete(fichier).toString('utf8')), '');
    return tous;
}

/**
 * Le programme, l'empreinte de son archive mise à zéro : electron-builder y écrit celle de l'en-tête d'app.asar, en 64 signes
 * (app-builder-lib, electronWin.js, addWinAsarIntegrity). Deux programmes qui ne diffèrent que par elle deviennent pareils. Absente, ou vue
 * plusieurs fois : une panne, jamais un « pareil » qui n'a rien ôté.
 */
export function sansEmpreinteArchive(exe, asar) {
    const empreinte = createHash('sha256').update(enTete(asar)).digest('hex');
    const ou = exe.indexOf(empreinte, 0, 'latin1');
    if (ou < 0 || exe.indexOf(empreinte, ou + 1, 'latin1') >= 0) throw new Error(`l'empreinte de l'archive est ${ou < 0 ? 'absente' : 'plusieurs fois'} dans ${EXE}`);
    return Buffer.from(exe).fill('0', ou, ou + empreinte.length, 'latin1');
}

/** L'inventaire d'une app : le texte entier, une ligne par fichier, dans l'ordre des chemins. */
export function inventaire(dossier) {
    const fichiers = readdirSync(dossier, { recursive: true, withFileTypes: true })
        .filter((d) => d.isFile())
        .map((d) => path.relative(dossier, path.join(d.parentPath, d.name)).split(path.sep).join('/'));
    if (!fichiers.length) throw new Error(`aucun fichier dans ${dossier}`);
    const lignes = fichiers.map((chemin) => {
        const octets = readFileSync(path.join(dossier, chemin));
        return [chemin, octets.length, createHash('sha256').update(octets).digest('hex').slice(0, EMPREINTE)];
    });
    if (fichiers.includes(ASAR)) for (const f of lireAsar(path.join(dossier, ASAR))) lignes.push([`${ASAR}/${f.chemin}`, f.taille, f.empreinte]);
    if (fichiers.includes(ASAR) && fichiers.includes(EXE)) {
        const octets = sansEmpreinteArchive(readFileSync(path.join(dossier, EXE)), path.join(dossier, ASAR));
        lignes.push([`${EXE} (sans l'empreinte de l'archive)`, octets.length, createHash('sha256').update(octets).digest('hex').slice(0, EMPREINTE)]);
    }
    return lignes
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map((l) => l.join('\t'))
        .join('\n');
}

/**
 * L'inventaire en morceaux d'annotation ; trop grand pour une étape : une panne, jamais une fin perdue sans le dire.
 * brotli : 14 morceaux pour les 3 063 fichiers de l'app du 28 déc. 2026, contre 19 pour gzip, sur 20.
 */
export function emballer(texte) {
    const serre = brotliCompressSync(texte, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24 } });
    const morceaux = serre.toString('base64').match(new RegExp(`.{1,${OCTETS}}`, 'g'));
    if (morceaux.length > 2 * PAR_GENRE) throw new Error(`l'inventaire fait ${morceaux.length} morceaux, une étape en garde ${2 * PAR_GENRE}`);
    return morceaux.map((texte, i) => ({ genre: i < PAR_GENRE ? 'notice' : 'warning', titre: `App PC inventaire ${i + 1}/${morceaux.length}`, texte }));
}
export function deballer(annotations) {
    const morceaux = [];
    let total = 0;
    for (const a of annotations) {
        const m = /^App PC inventaire (\d+)\/(\d+)$/.exec(a.title);
        if (!m) continue;
        total = Number(m[2]);
        morceaux[Number(m[1]) - 1] = a.message.replace(/\s/g, '');
    }
    const manquent = Array.from({ length: total }, (_, i) => i + 1).filter((n) => !morceaux[n - 1]);
    if (!total || manquent.length) throw new Error(total ? `il manque le(s) morceau(x) ${manquent.join(', ')} sur ${total}` : "aucun morceau d'inventaire dans cette page");
    return brotliDecompressSync(Buffer.from(morceaux.join(''), 'base64')).toString('utf8');
}

/** Ce qui sépare deux inventaires. */
export function comparer(ici, labas) {
    const lire = (t) => new Map(t.split(/\r?\n/).filter(Boolean).map((l) => l.split('\t')).map(([chemin, taille, empreinte]) => [chemin, { taille: Number(taille), empreinte }]));
    const [a, b] = [lire(ici), lire(labas)];
    const pareils = [...a].filter(([c, f]) => b.get(c)?.empreinte === f.empreinte && b.get(c).taille === f.taille).length;
    return {
        ici: a.size,
        labas: b.size,
        pareils,
        changes: [...a].filter(([c, f]) => b.has(c) && (b.get(c).empreinte !== f.empreinte || b.get(c).taille !== f.taille)).map(([c, f]) => `${c} : ${f.taille} ici, ${b.get(c).taille} là-bas`),
        iciSeul: [...a.keys()].filter((c) => !b.has(c)),
        labasSeul: [...b.keys()].filter((c) => !a.has(c)),
    };
}

/** L'heure où nx a rendu chaque tâche : « > nx run <tâche> », en secondes depuis le début. */
export function tachesDe(lignes) {
    return lignes.flatMap(({ s, texte }) => {
        const t = /^> nx run (\S+)(.*)$/.exec(texte.trim());
        return t ? [`${t[1]}${/cache/.test(t[2]) ? ' (du cache)' : ''} : rendue à ${s} s`] : [];
    });
}

async function batir() {
    const commit = commitSource(process.env.MESSAGE);
    if (!commit) throw new Error(`le message du commit ne finit pas par le commit source : « ${process.env.MESSAGE} »`);
    // sans lui, electron-after-pack.cjs refuse l'app à la fin : posé avant, une minute n'est pas perdue
    if (!existsSync(FFMPEG)) spawnSync(process.execPath, ['node_modules/ffmpeg-static/install.js'], { stdio: 'inherit' });
    if (!existsSync(FFMPEG)) throw new Error(`${FFMPEG} manque, même après son installation`);
    // les restes de node-gyp (postinstall : electron-builder install-app-deps), que nos copies du PC n'ont pas (--ignore-scripts) : l'app charge
    // prebuilds/, jamais build/ (better-sqlite3, lib/binding.js)
    rmSync('node_modules/better-sqlite3/build', { recursive: true, force: true });
    mkdirSync(path.dirname(REGLAGES), { recursive: true });
    writeFileSync(
        REGLAGES,
        `${JSON.stringify({ $schema: '../../node_modules/nx-electron/src/validation/maker.schema.json', extends: 'apps/electron-backend/src/app/options/electron-builder.metadata.generated.json', npmRebuild: false, win: { target: 'dir' } }, null, 2)}\n`,
    );
    const depart = Date.now();
    const lignes = [];
    const code = await new Promise((ok, ko) => {
        const p = spawn(`pnpm exec nx run electron-backend:make --makerOptionsPath=${REGLAGES} --output-style=static`, { shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
        for (const flux of [p.stdout, p.stderr]) {
            let reste = '';
            flux.setEncoding('utf8').on('data', (d) => {
                process.stdout.write(d);
                const morceaux = (reste + d).split('\n');
                reste = morceaux.pop();
                for (const l of morceaux) lignes.push({ s: Math.round((Date.now() - depart) / 1000), texte: l.replace(/\x1b\[[0-9;]*m/g, '').trimEnd() });
            });
        }
        p.on('error', ko).on('close', ok);
    });
    const duree = Math.round((Date.now() - depart) / 1000);
    if (code !== 0 || !existsSync(`${APP}/${EXE}`)) {
        console.log(annotation('error', `App PC PANNE (code ${code}, ${duree} s)`, tenir(lignes.map((l) => l.texte).filter(Boolean).slice(-60).join('\n')) || 'aucune ligne'));
        return 2;
    }
    writeFileSync(`${APP}/resources/aurora-commit.txt`, `${commit}\n`);
    const debut = Number(process.env.APP_PC_DEBUT);
    const tout = debut ? ` ; ${Math.round(Date.now() / 1000) - debut} s depuis le début de la machine` : '';
    console.log(annotation('notice', 'App PC construite', tenir([`commit ${commit} ; construite en ${duree} s${tout}`, ...tachesDe(lignes)].join('\n'))));
    return 0;
}

function dire() {
    const texte = inventaire(APP);
    for (const m of emballer(texte)) console.log(annotation(m.genre, m.titre, m.texte));
    const octets = readdirSync(APP, { recursive: true, withFileTypes: true }).filter((d) => d.isFile()).reduce((n, d) => n + statSync(path.join(d.parentPath, d.name)).size, 0);
    console.log(`${texte.split('\n').length} fichiers, ${Math.round(octets / 1048576)} Mo`);
    return 0;
}

/** Ce que coûterait le paquet à déposer : le 7-Zip de la machine, trois façons ; chaque paquet s'efface, rien ne part. */
function peser() {
    const dits = [];
    for (const [nom, options] of [['zip, le plus vite', ['-tzip', '-mx=1']], ['zip, normal', ['-tzip', '-mx=5']], ['7z, le plus vite', ['-t7z', '-mx=1']]]) {
        const vers = path.resolve(`dist/pesee.${options[0].slice(2)}`);
        rmSync(vers, { force: true });
        const t0 = Date.now();
        const r = spawnSync('7z', ['a', ...options, vers, `./${APP}/*`], { encoding: 'utf8' });
        if (r.status !== 0) throw new Error(`7z (${nom}) : code ${r.status} ${r.error?.message ?? r.stderr}`);
        dits.push(`${nom} : ${Math.round((Date.now() - t0) / 100) / 10} s, ${Math.round(statSync(vers).size / 1048576)} Mo`);
        rmSync(vers, { force: true });
    }
    console.log(annotation('notice', 'App PC pesée', dits.join('\n')));
    return 0;
}

const sha256 = (octets) => createHash('sha256').update(octets).digest('hex');

/** Ce que la version dit à côté du téléchargement : d'où elle vient, et les notices entières (le code source de ffmpeg, GPL 3 § 6 d). */
export function texteVersion(commit, notices) {
    return `Aurora pour Windows, construite par GitHub depuis le code de ce dépôt (commit d'origine ${commit}).\n\n\`\`\`\n${notices.replace(/\r\n/g, '\n').trim()}\n\`\`\`\n`;
}

/** L'app prête à déposer, dans `vers` : le paquet, l'inventaire de ce qu'il contient, le texte de la version et la fiche, que le PC lit d'abord. */
export function preparerPaquet(app, vers, serrer) {
    const manque = NOTICES.filter((f) => !existsSync(path.join(app, f)));
    if (manque.length) throw new Error(`l'app ne porte pas ${manque.join(', ')} : elle ne se dépose pas en public`);
    const commit = readFileSync(path.join(app, 'resources/aurora-commit.txt'), 'utf8').trim();
    if (!/^[0-9a-f]{9}$/.test(commit)) throw new Error(`« ${commit} » n'est pas un commit`);
    rmSync(vers, { recursive: true, force: true });
    mkdirSync(vers, { recursive: true });
    const paquet = `Aurora-PC-${commit}.7z`;
    serrer(app, path.resolve(vers, paquet));
    const texte = `${inventaire(app)}\n`;
    writeFileSync(path.join(vers, INVENTAIRE), texte);
    writeFileSync(path.join(vers, TEXTE), texteVersion(commit, readFileSync(path.join(app, NOTICES[1]), 'utf8')));
    const octets = readFileSync(path.join(vers, paquet));
    const fiche = { commit, paquet, octets: octets.length, sha256: sha256(octets), inventaire: sha256(texte) };
    writeFileSync(path.join(vers, FICHE), `${JSON.stringify(fiche, null, 2)}\n`);
    return fiche;
}

function paquet() {
    const t0 = Date.now();
    const f = preparerPaquet(APP, DEPOT, (app, vers) => {
        const r = spawnSync('7z', ['a', '-t7z', '-mx=1', vers, `./${app}/*`], { encoding: 'utf8' });
        if (r.status !== 0) throw new Error(`7z : code ${r.status} ${r.error?.message ?? r.stderr}`);
    });
    console.log(annotation('notice', 'App PC paquet', `${f.paquet} : ${Math.round(f.octets / 1048576)} Mo, ${Math.round((Date.now() - t0) / 100) / 10} s`));
    return 0;
}

/** Dépose `dossier` en version pc-<commit> ; `gh(args)` rend { status, stdout, stderr }. « latest » relue avant et après : changée, la version est retirée. */
export function deposerVersion({ dossier, depot, cible, gh }) {
    const fiche = JSON.parse(readFileSync(path.join(dossier, FICHE), 'utf8'));
    const octets = readFileSync(path.join(dossier, fiche.paquet));
    if (octets.length !== fiche.octets || sha256(octets) !== fiche.sha256) throw new Error(`${fiche.paquet} n'est pas celui de sa fiche`);
    const etiquette = `pc-${fiche.commit}`;
    const demander = (...args) => {
        const r = gh(args);
        if (r.status !== 0) throw new Error(`gh ${args.slice(0, 3).join(' ')} : ${r.stderr}`);
        return r.stdout;
    };
    const derniere = () => {
        const r = gh(['api', `repos/${depot}/releases/latest`, '--jq', '.tag_name']);
        if (r.status === 0) return r.stdout.trim();
        if (/HTTP 404/.test(r.stderr)) return null;
        throw new Error(`« latest » illisible : ${r.stderr}`);
    };
    // seulement les nôtres : celles du téléphone s'appellent app-<numéro>
    const nosVersions = () =>
        JSON.parse(demander('release', 'list', '--repo', depot, '--limit', '100', '--json', 'tagName,publishedAt'))
            .filter((v) => /^pc-[0-9a-f]{9}$/.test(v.tagName))
            .sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : -1))
            .map((v) => v.tagName);
    const retirer = (nom) => demander('release', 'delete', nom, '--repo', depot, '--cleanup-tag', '--yes');
    const avant = derniere();
    if (nosVersions().includes(etiquette)) retirer(etiquette);
    demander('release', 'create', etiquette, ...[fiche.paquet, INVENTAIRE, FICHE].map((f) => path.join(dossier, f)), '--repo', depot, '--target', cible, '--prerelease', '--latest=false', '--title', `Aurora pour Windows (${fiche.commit})`, '--notes-file', path.join(dossier, TEXTE));
    const apres = derniere();
    if (apres !== avant) {
        retirer(etiquette);
        throw new Error(`« latest » est passée de ${avant ?? 'aucune'} à ${apres ?? 'aucune'} : ${etiquette} est retirée`);
    }
    const vieilles = nosVersions().filter((v) => v !== etiquette).slice(GARDEES - 1);
    for (const v of vieilles) retirer(v);
    return { etiquette, latest: avant, vieilles };
}

function deposer() {
    const t0 = Date.now();
    const r = deposerVersion({ dossier: DEPOT, depot: process.env.GITHUB_REPOSITORY, cible: process.env.GITHUB_SHA, gh: (args) => spawnSync('gh', args, { encoding: 'utf8' }) });
    console.log(annotation('notice', 'App PC déposée', `${r.etiquette}, ${Math.round((Date.now() - t0) / 100) / 10} s ; « latest » : ${r.latest ?? 'aucune'}, pas touchée ; retirées : ${r.vieilles.join(', ') || 'aucune'}`));
    return 0;
}

/** L'app déposée, dans un dossier neuf : le paquet vérifié avant d'être déplié, chaque fichier après. Rien n'y reste au premier écart. */
export async function prendreApp({ commit, vers, adresse = VERSIONS, dire = console.log, deplier }) {
    if (existsSync(vers)) throw new Error(`${vers} existe déjà`);
    const cote = `${vers}.pris-${process.pid}`;
    let t0 = Date.now();
    const temps = (quoi) => {
        dire(`${quoi} : ${Math.round((Date.now() - t0) / 100) / 10} s`);
        t0 = Date.now();
    };
    const lire = async (nom) => {
        const r = await fetch(`${adresse}/pc-${commit}/${nom}`);
        if (!r.ok) throw new Error(`${nom} de pc-${commit} : HTTP ${r.status}`);
        return Buffer.from(await r.arrayBuffer());
    };
    mkdirSync(cote, { recursive: true });
    try {
        const fiche = JSON.parse((await lire(FICHE)).toString('utf8'));
        if (fiche.commit !== commit) throw new Error(`la fiche est celle de ${fiche.commit}`);
        const attendu = (await lire(INVENTAIRE)).toString('utf8');
        if (sha256(attendu) !== fiche.inventaire) throw new Error("l'inventaire n'est pas celui de la fiche");
        const octets = await lire(fiche.paquet);
        temps(`téléchargée (${Math.round(octets.length / 1048576)} Mo)`);
        if (octets.length !== fiche.octets || sha256(octets) !== fiche.sha256) throw new Error("le paquet n'est pas celui de la fiche");
        const paquet = path.join(cote, 'paquet.7z');
        writeFileSync(paquet, octets);
        const app = path.join(cote, 'app');
        mkdirSync(app);
        deplier(paquet, app);
        temps('dépliée');
        const r = comparer(attendu, inventaire(app));
        const ecarts = [...r.changes, ...r.iciSeul.map((f) => `${f} manque`), ...r.labasSeul.map((f) => `${f} en trop`)];
        if (ecarts.length) throw new Error(`${ecarts.length} fichier(s) pas pareils : ${ecarts.slice(0, 5).join(' ; ')}`);
        temps(`vérifiée (${r.pareils} fichiers pareils)`);
        renameSync(app, vers);
        return fiche;
    } finally {
        rmSync(cote, { recursive: true, force: true });
    }
}

async function prendre(commit, vers) {
    const t0 = Date.now();
    await prendreApp({
        commit,
        vers: path.resolve(vers),
        deplier: (paquet, app) => {
            // celui de Windows, qui lit le 7z ; jamais le tar de Git, plus haut dans le PATH
            const r = spawnSync(path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'tar.exe'), ['-xf', paquet, '-C', app], { encoding: 'utf8', windowsHide: true });
            if (r.status !== 0) throw new Error(`tar : code ${r.status} ${r.error?.message ?? r.stderr}`);
        },
    });
    console.log(`pc-${commit} prise en ${Math.round((Date.now() - t0) / 100) / 10} s : ${vers}`);
    return 0;
}

function direComparaison(ici, labas) {
    const r = comparer(readFileSync(ici, 'utf8'), readFileSync(labas, 'utf8'));
    console.log(`${r.ici} fichiers ici, ${r.labas} là-bas, ${r.pareils} pareils à l'octet`);
    for (const [quoi, l] of [['changés', r.changes], ['ici seulement', r.iciSeul], ['là-bas seulement', r.labasSeul]]) {
        console.log(`\n=== ${quoi} : ${l.length}`);
        for (const x of l) console.log(`  ${x}`);
    }
    return r.changes.length + r.iciSeul.length + r.labasSeul.length ? 1 : 0;
}

const ORDRES = {
    batir: [0, batir],
    dire: [0, dire],
    peser: [0, peser],
    paquet: [0, paquet],
    deposer: [0, deposer],
    prendre: [2, prendre],
    inventaire: [2, (dossier, sortie) => (writeFileSync(sortie, `${inventaire(dossier)}\n`), 0)],
    coller: [2, (page, sortie) => (writeFileSync(sortie, `${deballer(JSON.parse(readFileSync(page, 'utf8')))}\n`), 0)],
    comparer: [2, direComparaison],
};
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    const [ordre, ...args] = process.argv.slice(2);
    const [combien, faire] = ORDRES[ordre] ?? [];
    if (!faire || args.length !== combien) {
        console.error('usage : node aurora-app-pc.mjs batir | dire | peser | paquet | deposer | prendre <commit> <dossier> | inventaire <dossier> <sortie> | coller <page.json> <sortie> | comparer <ici> <là-bas>');
        process.exitCode = 2;
    } else {
        try {
            process.exitCode = await faire(...args);
        } catch (e) {
            console.log(annotation('error', `App PC PANNE (${ordre})`, tenir(e.message)));
            process.exitCode = 2;
        }
    }
}
