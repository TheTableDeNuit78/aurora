// L'APP DU TÉLÉPHONE, DÉPOSÉE EN VERSION (la 1, 29 déc. 2026 ; C672 A : « chaque lot de l'app du téléphone, déposé en version ») : c'est là que
// l'app déjà posée cherche une version plus neuve (mobile-shell/android/app/build.gradle, releaseAddress), à la SEULE version « latest » du dépôt.
//
// Les trois fichiers viennent du PC (mobile-shell/tools/PackUpdate.java), signés là-bas : la vraie clé ne vient jamais ici. Ce script les relit
// comme un téléphone le ferait, puis les dépose. Il n'exécute rien d'eux.
//
//   là-bas  node .github/scripts/aurora-mobile-depot.mjs deposer     MESSAGE : celui du commit public ; « Releve depot-mobile essai » : une version
//                                                                    d'essai, jamais « latest », relue puis retirée
//   au PC   node aurora-mobile-depot.mjs relire <dossier> <étiquette>     les mêmes contrôles, avant l'envoi
//
// Codes : 0 fait, 1 refusé (la version, s'il y en a eu une, est retirée), 2 mal appelé.
import { spawnSync } from 'node:child_process';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const DEPOT = 'TheTableDeNuit78/aurora';
const DOSSIER = '.github/aurora-depot';
const FICHE = 'aurora.json';
// l'empreinte du certificat de la vraie clé : publique, chaque app la porte. Une app d'une autre clé (celle d'essai) ne se met jamais à jour
const NOTRE_CERTIFICAT = 'cff08cdfd5148cb909c4f6873f31dc3fda0cb737a9f238dd516e06c8bc637978';
// SignedUpdate.PAGE_LIMIT : au-dessus, le téléphone refuse la page
const PAGE_LIMITE = 60 * 1024 * 1024;
// le numéro d'une app : les minutes depuis 1970 ; cinq minutes pour deux horloges
const AVANCE_PERMISE = 5;
const RELECTURES = 12;
const ENTRE_DEUX = 5000;

const propre = (t) => t.replace(/%/g, '%25').replace(/\r/g, '').replace(/\n/g, '%0A');
export const annotation = (genre, titre, texte) => `::${genre} title=${propre(titre).replace(/:/g, '%3A').replace(/,/g, '%2C')}::${propre(texte)}`;

const sha256 = (octets) => createHash('sha256').update(octets).digest('hex');
/** L'empreinte de ce que porte un PEM : pour un certificat, celle qu'apksigner écrit. */
export const empreinteDe = (pem) => sha256(Buffer.from(pem.replace(/-----[^-]+-----/g, '').replace(/\s/g, ''), 'base64'));

export const etiquetteDe = (numero, essai) => `${essai ? 'essai-' : ''}app-${numero}`;
const adresseDe = (depot, etiquette) => `https://github.com/${depot}/releases/download/${etiquette}/`;

/**
 * Les trois fichiers, relus comme le téléphone les lira (SignedUpdate.java), et un peu plus : leurs noms, leurs adresses, notre clé.
 * `certificat(app)` rend le PEM de qui a signé l'app, ou lance une erreur si sa signature ne tient pas.
 */
export function lirePaquet({ dossier, depot = DEPOT, essai, certificat, notre = NOTRE_CERTIFICAT, maintenant = Date.now() }) {
    const noms = readdirSync(dossier).sort();
    const numero = Number(/^Aurora-(\d+)\.apk$/.exec(noms.find((n) => n.endsWith('.apk')) ?? '')?.[1]);
    if (!Number.isSafeInteger(numero)) throw new Error(`pas d'app « Aurora-<numéro>.apk » dans ${dossier}`);
    const app = `Aurora-${numero}.apk`;
    const page = `page-${numero}.zip`;
    const attendus = [app, FICHE, page].sort();
    if (noms.join() !== attendus.join()) throw new Error(`attendu ${attendus.join(', ')}, vu ${noms.join(', ')}`);
    if (numero > maintenant / 60000 + AVANCE_PERMISE) throw new Error(`le numéro ${numero} est dans le futur : plus aucune app après elle ne se proposerait`);

    const fiche = JSON.parse(readFileSync(path.join(dossier, FICHE), 'utf8'));
    const pem = certificat(path.join(dossier, app));
    if (empreinteDe(pem) !== notre) throw new Error(`l'app est signée par une autre clé que la nôtre (${empreinteDe(pem)})`);
    if (!verify('RSA-SHA256', Buffer.from(fiche.signed, 'utf8'), createPublicKey(pem), Buffer.from(fiche.signature, 'base64'))) {
        throw new Error(`${FICHE} n'est pas signé par la clé de l'app`);
    }
    const dit = JSON.parse(fiche.signed);
    const octets = readFileSync(path.join(dossier, page));
    const adresse = adresseDe(depot, etiquetteDe(numero, essai));
    const voulu = { version: numero, app: adresse + app, page: adresse + page, size: octets.length, sha256: sha256(octets) };
    for (const [nom, valeur] of Object.entries(voulu)) {
        if (dit[nom] !== valeur) throw new Error(`${FICHE} dit « ${nom} » : ${dit[nom]}, attendu ${valeur}`);
    }
    if (!Number.isSafeInteger(dit.needs) || dit.needs <= 0 || dit.needs > numero) throw new Error(`${FICHE} dit « needs » : ${dit.needs}, pour l'app ${numero}`);
    if (octets.length > PAGE_LIMITE) throw new Error(`la page pèse ${octets.length} octets, le téléphone en prend ${PAGE_LIMITE}`);
    return { numero, besoin: dit.needs, app, page };
}

/**
 * Dépose le paquet ; `gh(args)` rend { status, stdout, stderr }, `lire(adresse)` les octets qu'un téléphone recevrait, sans compte. Tout est relu
 * une fois en ligne : au premier écart la version est retirée, et GitHub remet « latest » à celle d'avant.
 */
export async function deposerApp({ dossier, depot = DEPOT, cible, essai, gh, lire, certificat, notre, maintenant, attendre = (ms) => new Promise((ok) => setTimeout(ok, ms)) }) {
    const paquet = lirePaquet({ dossier, depot, essai, certificat, notre, maintenant });
    const etiquette = etiquetteDe(paquet.numero, essai);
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
    const avant = derniere();
    const numeroAvant = Number(/^app-(\d+)$/.exec(avant ?? '')?.[1] ?? 0);
    if (numeroAvant >= paquet.numero) throw new Error(`la version « latest » est déjà ${avant} : ${paquet.numero} n'est pas plus neuve`);

    const fichiers = [paquet.app, paquet.page, FICHE];
    // gh dépose les fichiers dans un brouillon, puis le publie : « latest » ne montre jamais une version à moitié là
    demander('release', 'create', etiquette, ...fichiers.map((f) => path.join(dossier, f)), '--repo', depot, '--target', cible, ...(essai ? ['--prerelease', '--latest=false'] : ['--latest']), '--title', essai ? `Aurora, essai du dépôt ${paquet.numero}` : `Aurora ${paquet.numero} pour Android`, '--notes', '');
    try {
        // là où l'app regarde ; un essai n'y est pas, il se relit à sa propre adresse
        const ou = essai ? adresseDe(depot, etiquette) : `https://github.com/${depot}/releases/latest/download/`;
        const pareil = async (adresse, nom) => (await lire(adresse)).equals(readFileSync(path.join(dossier, nom)));
        let vue = false;
        for (let i = 0; i < RELECTURES && !vue; i++) {
            if (i) await attendre(ENTRE_DEUX);
            vue = await pareil(ou + FICHE, FICHE).catch(() => false);
        }
        if (!vue) throw new Error(`${ou}${FICHE} ne rend pas le nôtre`);
        for (const nom of [paquet.app, paquet.page]) {
            if (!(await pareil(adresseDe(depot, etiquette) + nom, nom))) throw new Error(`${nom}, repris en ligne, n'est pas celui déposé`);
        }
        const apres = derniere();
        if (apres !== (essai ? avant : etiquette)) throw new Error(`« latest » est ${apres ?? 'aucune'}, attendu ${(essai ? avant : etiquette) ?? 'aucune'}`);
    } catch (e) {
        demander('release', 'delete', etiquette, '--repo', depot, '--cleanup-tag', '--yes');
        throw new Error(`${e.message} : ${etiquette} est retirée`);
    }
    if (essai) demander('release', 'delete', etiquette, '--repo', depot, '--cleanup-tag', '--yes');
    return { etiquette, avant, ...paquet };
}

/** Le PEM de qui a signé cette app, lu par l'outil de Google, qui refuse une signature qui ne tient pas. */
export function certificatDe(app) {
    const outils = path.join(process.env.ANDROID_HOME ?? '', 'build-tools');
    const jar = readdirSync(outils)
        .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
        .map((v) => path.join(outils, v, 'lib', 'apksigner.jar'))
        .findLast((f) => existsSync(f));
    if (!jar) throw new Error(`pas d'apksigner dans ${outils}`);
    const java = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'java') : 'java';
    const r = spawnSync(java, ['-jar', jar, 'verify', '--print-certs-pem', app], { encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) throw new Error(`apksigner refuse l'app : ${r.error?.message ?? (r.stderr || r.stdout)}`);
    const pems = [...new Set(r.stdout.match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/g) ?? [])];
    if (pems.length !== 1) throw new Error(`${pems.length} certificats dans l'app, attendu un seul`);
    return pems[0];
}

async function deposer() {
    const essai = /^Releve depot-mobile essai\b/.test(process.env.MESSAGE ?? '');
    const r = await deposerApp({
        dossier: DOSSIER,
        depot: process.env.GITHUB_REPOSITORY,
        cible: process.env.GITHUB_SHA,
        essai,
        gh: (args) => spawnSync('gh', args, { encoding: 'utf8' }),
        lire: async (adresse) => {
            const reponse = await fetch(adresse, { cache: 'no-store' });
            if (!reponse.ok) throw new Error(`${adresse} : HTTP ${reponse.status}`);
            return Buffer.from(await reponse.arrayBuffer());
        },
        certificat: certificatDe,
    });
    const suite = essai ? 'relue, puis retirée ; « latest » pas touchée' : `« latest », après ${r.avant ?? 'aucune'}`;
    console.log(annotation('notice', "App mobile déposée", `${r.etiquette}, pour les apps à partir du numéro ${r.besoin} ; ${suite}`));
}

function relire(dossier, etiquette) {
    const essai = etiquette.startsWith('essai-');
    const r = lirePaquet({ dossier, essai, certificat: certificatDe });
    if (etiquetteDe(r.numero, essai) !== etiquette) throw new Error(`ce paquet est ${etiquetteDe(r.numero, essai)}, pas ${etiquette}`);
    console.log(`JUSTE : ${etiquette}, pour les apps à partir du numéro ${r.besoin}`);
}

const ORDRES = { deposer: [0, deposer], relire: [2, relire] };
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    const [ordre, ...args] = process.argv.slice(2);
    const [combien, faire] = ORDRES[ordre] ?? [];
    if (!faire || args.length !== combien) {
        console.error('usage : node aurora-mobile-depot.mjs deposer | relire <dossier> <étiquette>');
        process.exitCode = 2;
    } else {
        try {
            await faire(...args);
        } catch (e) {
            console.log(annotation('error', `App mobile REFUSÉE (${ordre})`, e.message));
            process.exitCode = 1;
        }
    }
}
