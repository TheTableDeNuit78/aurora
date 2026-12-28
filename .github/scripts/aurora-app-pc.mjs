// L'APP DU PC, CONSTRUITE LÀ-BAS (la 4, 28 déc. 2026 ; C731 C, Hugo #3098, 18:57 : « si on peut emttre plus de truc la bas go le faire
// pour liberer ici ») : la même app que make-app.sh (la même cible, les mêmes réglages), son inventaire dit en annotations, lisibles sans
// compte. RIEN N'EST DÉPOSÉ : ni version, ni artefact.
//
//   là-bas  node .github/scripts/aurora-app-pc.mjs batir             construit dist/executables/win-unpacked ; MESSAGE : celui du commit public
//           node .github/scripts/aurora-app-pc.mjs dire              l'inventaire de cette app, en annotations
//           node .github/scripts/aurora-app-pc.mjs peser             ce que prendrait son paquet (temps, taille), selon la façon
//   au PC   node aurora-app-pc.mjs inventaire <dossier> <sortie.txt>          celui d'une app d'ici
//           node aurora-app-pc.mjs coller <verdicts/x-page.json> <sortie.txt> celui de là-bas, relu dans la page du run
//           node aurora-app-pc.mjs comparer <ici.txt> <labas.txt>             chaque fichier qui diffère ; code 1 s'il y en a
//
// Un inventaire : une ligne par fichier, « chemin<tab>octets<tab>empreinte » (sha256, 12 signes), l'intérieur d'app.asar compris (son en-tête
// porte déjà la taille et l'empreinte de chacun), et Aurora.exe une 2e fois, sans l'empreinte de l'archive qu'il porte. Codes : 0 fait ou pareil, 1 des écarts, 2 une panne.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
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
    inventaire: [2, (dossier, sortie) => (writeFileSync(sortie, `${inventaire(dossier)}\n`), 0)],
    coller: [2, (page, sortie) => (writeFileSync(sortie, `${deballer(JSON.parse(readFileSync(page, 'utf8')))}\n`), 0)],
    comparer: [2, direComparaison],
};
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    const [ordre, ...args] = process.argv.slice(2);
    const [combien, faire] = ORDRES[ordre] ?? [];
    if (!faire || args.length !== combien) {
        console.error('usage : node aurora-app-pc.mjs batir | dire | peser | inventaire <dossier> <sortie> | coller <page.json> <sortie> | comparer <ici> <là-bas>');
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
