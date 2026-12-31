// L'APP MOBILE, CONSTRUITE ET ESSAYÉE SUR GITHUB (la 2, 22 déc. 2026 ; Hugo #316, 22:11 ; APK-MOBILE.md, 1.9 et 1.14).
//
//   node .github/scripts/aurora-mobile.mjs batir                 la page, les suites Java, trois versions de l'app (N, N+1, N+2) → dist/mobile/
//   node .github/scripts/aurora-mobile.mjs essayer <série>       sur le téléphone simulé déjà ouvert : l'ouverture, l'écran d'erreur, et leurs images
//   node .github/scripts/aurora-mobile.mjs essais <série> [1/2]  ensuite, les essais écrits dans mobile-shell/tests/android-*.mjs (ou leur moitié)
//   node .github/scripts/aurora-mobile.mjs mises-a-jour <série>  la mise à jour par-dessus, la marche arrière refusée, la version ratée réparée
//   node .github/scripts/aurora-mobile.mjs images <1 à 4>        la planche des écrans, en morceaux que lire-image.cjs recolle
//
// L'app essayée est l'app FINIE (assembleRelease), jamais une version de débogage : l'outil qui la rétrécit peut casser une partie. Playwright
// ne pilote sa page que si son réglage « webDebug » est mis : on l'écrit en root, ce que seules les images « google_apis » permettent.
// SA VRAIE CLÉ N'EST JAMAIS ICI : la clé d'essai publique du modèle signe, donnée par les quatre variables de la fabrication.
// Chaque résultat est une annotation (lue sans connexion, lire-run-page.cjs) : 4 096 octets, 10 PAR ÉTAPE ET PAR GENRE, 50 par job — une 11e se
// perd sans bruit : compter avant d'en ajouter une.
// Codes : 0 tout juste ; 1 un essai tombé ; 2 une panne (pas construite, pas ouverte).
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as attendre } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const APP = 'mobile-shell';
const SORTIE = 'dist/mobile';
const VUES = 'dist/vues';
const PLACE = 3800;
const PAR_ETAPE = 9;
// 50 annotations par job : les essais en prennent jusqu'à 20 ; à 36 morceaux, le dernier se perdait (run 51178966663, 22 déc.)
const MORCEAUX = 28;

export function tenir(texte, place = PLACE) {
    if (Buffer.byteLength(texte) <= place) return texte;
    // la fin dit la cause : on garde un peu du début, et la fin
    const debut = texte.slice(0, 600);
    let fin = texte.slice(600);
    while (Buffer.byteLength(debut) + Buffer.byteLength(fin) > place - 20) fin = fin.slice(50);
    return `${debut}\n… (coupé)\n${fin}`;
}
export function annotation(genre, titre, texte) {
    const net = (t) => t.replace(/%/g, '%25').replace(/\r/g, '').replace(/\n/g, '%0A');
    return `::${genre} title=${net(titre).replace(/:/g, '%3A').replace(/,/g, '%2C')}::${net(tenir(texte || '(rien)'))}`;
}
const dire = (genre, titre, texte) => console.log(annotation(genre, titre, texte));

/** Les mots d'une sortie qui disent la cause : les lignes d'erreur, sinon sa fin. */
export function cause(sortie) {
    const l = sortie
        .replace(/\x1b\[[0-9;]*m/g, '')
        .split('\n')
        .map((x) => x.trimEnd().slice(0, 400))
        .filter(Boolean);
    const dites = l.filter((x) => /error|FAIL|failed|exception|assert|what went wrong|refus|Error:|^not ok/i.test(x)).slice(0, 25);
    return [...dites, '— la fin —', ...l.slice(-25)].join('\n');
}
const lignes = (motif) => (s) => s.split('\n').filter((l) => motif.test(l)).join('\n');
const BILAN_NODE = lignes(/^(#|ℹ) (tests|pass|fail|skipped)/);

/** Gradle n'a pas pu prendre une bibliothèque : le serveur refuse, est en panne, ou ne répond pas. Une bibliothèque qui n'existe pas (404) n'en est pas une. */
export const panneDeReseau = (sortie) => /Received status code (429|5\d\d) from server|> (Read timed out|Connection reset|Connect timed out|Remote host terminated the handshake)/.test(sortie);

/** Des textes mis bout à bout, en paquets qui tiennent chacun dans une annotation ; un texte trop long se coupe seul. */
export function regrouper(textes, place = PLACE) {
    const paquets = [];
    for (const t of textes.map((x) => tenir(x, place))) {
        const dernier = paquets.at(-1);
        if (dernier !== undefined && Buffer.byteLength(`${dernier}\n\n${t}`) <= place) paquets[paquets.length - 1] = `${dernier}\n\n${t}`;
        else paquets.push(t);
    }
    return paquets;
}

let tombes = 0;
/** Une étape : la commande jouée, son temps, son annotation. Rend sa sortie ; une étape « vitale » ratée arrête tout. */
export async function etape(titre, commande, { env = {}, cwd, vitale = true, dit, muet = false, reparer } = {}) {
    const t = Date.now();
    let status, sortie, raison;
    let fois = 0;
    /** Ce qui n'est pas un essai tombé se rejoue : sa raison, sinon rien. */
    const pasLui = async () => {
        if (!panneDeReseau(sortie)) return reparer?.();
        // un serveur de bibliothèques qui refuse (429, run 51178864152 du 22 déc.) : on attend, et on rejoue
        await attendre(fois * 45e3);
        return 'le réseau';
    };
    for (;;) {
        fois++;
        const morceaux = [];
        status = await new Promise((fini) => {
            const p = spawn('bash', ['-c', `set -o pipefail; ${commande}`], { cwd, env: { ...process.env, ...env } });
            p.stdout.on('data', (d) => morceaux.push(d));
            p.stderr.on('data', (d) => morceaux.push(d));
            p.on('error', (e) => {
                morceaux.push(Buffer.from(String(e)));
                fini(-1);
            });
            p.on('close', (c) => fini(c ?? -1));
        });
        sortie = Buffer.concat(morceaux).toString('utf8');
        // le groupe s'écrit d'un bloc : deux étapes à la fois ne se mêlent pas
        console.log(`##[group]${titre} : ${commande}${fois > 1 ? ` (fois ${fois})` : ''}`);
        console.log(sortie.slice(-200000));
        console.log('##[endgroup]');
        const pourquoi = status !== 0 && fois < 3 && (await pasLui());
        if (!pourquoi) break;
        raison = pourquoi;
    }
    const s = `${((Date.now() - t) / 1000).toFixed(0)} s${fois > 1 ? `, ${fois} fois, ${raison}` : ''}`;
    if (status === 0) {
        if (!muet) dire('notice', `Mobile ${titre} : JUSTE (${s})`, dit ? dit(sortie) : commande);
        return sortie;
    }
    tombes++;
    dire('error', `Mobile ${titre} : TOMBÉ (code ${status}, ${s})`, cause(sortie));
    if (vitale) process.exit(2);
    return null;
}

/** L'identifiant de l'app, lu dans sa fabrication : jamais recopié ici. */
export function identifiant(racine = '.') {
    const g = readFileSync(path.join(racine, APP, 'android/app/build.gradle'), 'utf8');
    const id = /applicationId\s*=?\s*['"]([^'"]+)['"]/.exec(g)?.[1];
    if (!id) throw new Error('applicationId introuvable dans build.gradle : la fabrication a changé de forme');
    return id;
}

/** Les quatre variables de la signature, avec la clé d'essai publique (« android », « androiddebugkey » : dite dans le modèle). */
const cleDEssai = () => ({
    TVSHELL_KEYSTORE_PATH: path.resolve(APP, 'android/app/debug.keystore'),
    TVSHELL_KEYSTORE_PASSWORD: 'android',
    TVSHELL_KEY_ALIAS: 'androiddebugkey',
    TVSHELL_KEY_PASSWORD: 'android',
});

const mo = (f) => `${(statSync(f).size / 1048576).toFixed(2)} Mo`;
const essaisDe = (dossier) => (existsSync(dossier) ? readdirSync(dossier).filter((f) => f.endsWith('.test.mjs')).map((f) => `${dossier}/${f}`) : []);

// 9 annotations justes au plus : essais Node, essais du contrôle, la page, les suites Java, la page dans l'app, la clé, ce que l'app déclare, le contrôle
async function batir() {
    mkdirSync(SORTIE, { recursive: true });
    // quatre choses sans rien de commun : ensemble
    const essaisNode = etape('essais Node', `node --test ${essaisDe(`${APP}/tests`).join(' ')}`, { vitale: false, dit: BILAN_NODE });
    // le contrôle de l'app construite (1.10, la 8) : dont une vraie petite app qui demande le droit d'installer, à refuser
    const outils = essaisDe(`${APP}/tools`);
    const essaisOutils = outils.length ? etape('essais du contrôle', `node --test ${outils.join(' ')}`, { vitale: false, dit: BILAN_NODE }) : null;
    const page = etape('la page', 'pnpm nx build web --configuration=pwa --skip-nx-cache && test -f dist/apps/web/index.html', {
        env: { NX_TASKS_RUNNER_DYNAMIC_OUTPUT: 'false' },
        dit: lignes(/Initial total|bundle generation|Successfully ran/i),
    });
    const android = path.join(APP, 'android');
    // GitHub rend le script sans son droit de partir si le commit vient de Windows
    await etape('le droit de partir', `chmod +x ${android}/gradlew`, { muet: true });
    // une photo peut les dire déjà vertes ailleurs, avec sa raison : 5 min de moins avant les téléphones ; jamais un commit
    const dejaVertes = `${APP}/tests/android-sans-suites-java.txt`;
    if (existsSync(dejaVertes)) dire('notice', 'Mobile les suites Java : PAS JOUÉES', readFileSync(dejaVertes, 'utf8'));
    const java = existsSync(dejaVertes) ? null : etape('les suites Java', './gradlew :backend:check', {
        cwd: android,
        vitale: false,
        dit: (s) => s.split('\n').filter((l) => /PASS|passed|tests?\b.*\d|BUILD/i.test(l)).slice(-30).join('\n'),
    });
    await Promise.all([essaisNode, essaisOutils, page, java]);
    await etape('la page dans l’app', `bash ${APP}/scripts/bundle-pwa.sh dist/apps/web`, { dit: (s) => s.trim().split('\n').at(-1) });
    // la clé (1.6) : pas de clé, une variable oubliée, deux clés à la fois : refusé ; l'essai ôte lui-même les variables
    if (existsSync(path.join(APP, 'tests/release-key.mjs'))) await etape('la clé', `node ${APP}/tests/release-key.mjs`, { vitale: false, dit: lignes(/^ok/) });
    const n = Math.floor(Date.now() / 60000);
    const tailles = [];
    // 1 : la bonne ; 2 : la suivante ; 3 : l'ancien code refait sous un numéro plus haut (1.14)
    for (const [nom, code] of [['v1', n], ['v2', n + 1], ['v3', n + 2]]) {
        const t = Date.now();
        const sortie = await etape(`l’app ${nom}`, './gradlew :app:assembleRelease', {
            cwd: android,
            env: { ...cleDEssai(), TVSHELL_VERSION_CODE: String(code) },
            muet: true,
        });
        const dossier = path.join(android, 'app/build/outputs/apk/release');
        const apk = readdirSync(dossier).filter((f) => f.endsWith('.apk'));
        if (apk.length !== 1) {
            dire('error', 'Mobile l’app : PANNE', `un seul fichier attendu dans ${dossier}, lu : ${apk.join(', ') || 'aucun'}`);
            process.exit(2);
        }
        const vers = path.join(SORTIE, `${nom}.apk`);
        copyFileSync(path.join(dossier, apk[0]), vers);
        tailles.push(`${nom} : numéro ${code}, ${mo(vers)}, construite en ${((Date.now() - t) / 1000).toFixed(0)} s`);
        if (nom === 'v1') tailles.push(...sortie.split('\n').filter((l) => /warning:/i.test(l)).slice(0, 6));
    }
    writeFileSync(path.join(SORTIE, 'versions.json'), JSON.stringify({ id: identifiant(), v1: n, v2: n + 1, v3: n + 2 }));
    const google = `$(ls -d "$ANDROID_HOME"/build-tools/3[5-7].*.0 | sort -V | tail -1)`;
    await etape('ce que l’app déclare', `"${google}/aapt2" dump badging ${SORTIE}/v1.apk | grep -E "^(package|sdkVersion|targetSdkVersion|minSdkVersion|uses-permission|application-label:|application:|launchable)" ; "${google}/apksigner" verify --print-certs ${SORTIE}/v1.apk | head -4`, {
        vitale: false,
        dit: (s) => `${tailles.join('\n')}\n${s.trim()}`,
    });
    // refusée : chaque raison sur une ligne « REFUS : » ; l'app part quand même aux téléphones simulés, pour tout voir d'un coup
    if (existsSync(path.join(APP, 'tools/check-apk.mjs')))
        await etape('le contrôle de l’app', `node ${APP}/tools/check-apk.mjs ${SORTIE}/v1.apk`, { vitale: false, dit: (s) => s.trim() });
    return tombes ? 1 : 0;
}

/** En root, les cinq ports de l'app réservés : deux choses perdues quand le téléphone se rallume. */
async function enRoot(adb) {
    adb('root');
    adb('wait-for-device');
    await attendre(1500);
    // Android donne à ses connexions un port au hasard, les cinq de l'app compris : 43332 pris deux fois le 23 déc. (la sonde de la 4,
    // run 51430344561). Réservés, il ne les donne plus ; adb et l'app les prennent toujours.
    adb('shell', 'sysctl', '-w', 'net.ipv4.ip_local_reserved_ports=43330-43334');
    // Une connexion ouverte avant garde le sien (Google, 43330 puis 43332, le 28 déc. : runs 52276267970 et 52322863421) : fermée, elle se
    // rouvre ailleurs. Prouvé sur les deux téléphones (run 52341789112) : notes/fenetre-2-travail/mobile-2812/ports/sonde-ports.mjs.
    const rendus = adb('shell', "ss -K -t 'sport >= :43330 and sport <= :43334'");
    if (/:433\d\d/.test(rendus)) console.log(`les ports de l’app, rendus :\n${rendus}`);
}

/**
 * LE TÉLÉPHONE SIMULÉ S'ÉTEINT PARFOIS EN ROUTE (douze runs au 31 déc. 2026, le dernier 53046904735 ; toujours Android 16) : son programme meurt sur la
 * machine de GitHub, et l'essai en cours comme tout ce qui suit tombait, dit rouge. Ce n'est pas un essai tombé : on dit de quoi il est mort, on le
 * rallume (emulateur.sh, écrit par le workflow ; ses données et l'app y sont encore), et l'essai coupé se rejoue. Deux fois au plus par étape.
 * Rend la raison de rejouer ; rien si le téléphone va bien, ou s'il ne se rallume pas.
 */
const ALLUMER = 'emulateur.sh';
let eteint = 0;
let perdu = false;
export async function soigner(adb, pendant, { patience = 10, limite = 240 } = {}) {
    if (perdu) return undefined;
    for (const fin = Date.now() + patience * 1000; adb('get-state') !== 'device'; await attendre(1000)) {
        if (Date.now() < fin) continue;
        const sh = (c) => {
            const r = spawnSync('bash', ['-c', c], { encoding: 'utf8', timeout: 60000 });
            return `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
        };
        dire(
            'warning',
            `Mobile téléphone simulé ÉTEINT EN ROUTE (${pendant})`,
            [
                `adb : ${adb('get-state')}`,
                `— la machine —\n${sh("free -m; df -h . | tail -1; pgrep -af '[q]emu-system' | cut -c1-160")}`,
                `— son noyau —\n${sh("sudo -n dmesg | grep -iE 'oom|killed|segfault|trap|kvm|qemu' | tail -8 | cut -c1-260")}`,
                `— le journal du téléphone simulé —\n${sh('tail -n 25 "$(ls -t emulateur*.txt | head -1)" | cut -c1-260')}`,
            ].join('\n')
        );
        perdu = !existsSync(ALLUMER) || ++eteint > 2;
        if (perdu) return undefined;
        sh(`pkill -9 -f '[q]emu-system'; sleep 2; rm -rf "$ANDROID_AVD_HOME"/aurora.avd/*.lock; nohup bash ${ALLUMER} > emulateur-${Date.now()}.txt 2>&1 < /dev/null &`);
        for (const tard = Date.now() + limite * 1000; adb('shell', 'getprop', 'sys.boot_completed') !== '1'; await attendre(2000)) {
            if (Date.now() < tard) continue;
            perdu = true;
            dire('warning', 'Mobile téléphone simulé PAS RALLUMÉ', `rien en ${limite} s\n${sh('tail -n 15 "$(ls -t emulateur*.txt | head -1)" | cut -c1-260')}`);
            return undefined;
        }
        // coupé au milieu d'un essai, il garde le Wi-Fi que cet essai avait éteint
        adb('shell', 'svc power stayon true; wm dismiss-keyguard; svc wifi enable; svc data enable');
        await enRoot(adb);
        return 'le téléphone simulé éteint';
    }
    return undefined;
}

/**
 * LA PAGE DE L'APP MEURT PARFOIS EN ROUTE (1.2, 1.7 et 8.26, 31 déc. 2026, Android 16) : l'app la rouvre et dit « manquait de mémoire » dans tous les cas,
 * et l'essai tombe sans raison. Le journal d'Android la dit ; il s'écrit ici au fur et à mesure, sur la machine : le téléphone éteint, il l'a encore.
 */
const JOURNAL = 'journal-telephone.txt';
const ECOUTE = 'TvShell:W lowmemorykiller:V lmkd:V killinfo:V libc:F DEBUG:F chromium:F cr_ChildProcessConn:W cr_ChildProcessConnection:W am_kill:V am_proc_died:V am_low_memory:V am_crash:V';
function ecouter(bin, serie) {
    writeFileSync(JOURNAL, '');
    spawnSync('bash', ['-c', `nohup bash -c 'while :; do "${bin}" -s ${serie} logcat -v time -T 1 -b main,system,crash,events -s ${ECOUTE}; sleep 1; done' >> ${JOURNAL} 2>&1 < /dev/null &`]);
}
const journalDepuis = (octets) => (existsSync(JOURNAL) ? readFileSync(JOURNAL).subarray(octets).toString('utf8') : '');
/** Chaque mort de la page dans ce morceau de journal, avec ce qui l'entoure ; rien si elle a vécu. */
export function pageMorte(journal) {
    // d'un plantage, Android écrit une centaine de lignes : on garde le signal, le message et le haut de la pile
    const vues = journal.split('\n').filter((l) => l.trim() && (!/DEBUG/.test(l) || /signal \d|Abort message|Cause:|>>>|#0\d pc/.test(l)));
    const morts = vues.flatMap((l, i) => (/page process gone/.test(l) ? [i] : []));
    if (!morts.length) return undefined;
    const gardees = new Set(morts.flatMap((i) => Array.from({ length: 25 }, (_, k) => i - 16 + k)));
    return { fois: morts.length, autour: vues.filter((_, i) => gardees.has(i)).map((l) => l.trim().slice(0, 240)).join('\n').slice(0, 6000) };
}

/** Le téléphone simulé et l'app : ce dont les deux parties se servent. */
async function telephone(serie) {
    const SDK = process.env.ANDROID_HOME;
    if (!serie?.startsWith('emulator-') || !SDK) throw new Error('un téléphone simulé (emulator-…) et ANDROID_HOME');
    const { _android } = await import('@playwright/test');
    const bin = path.join(SDK, 'platform-tools/adb');
    const adb = (...a) => {
        const r = spawnSync(bin, ['-s', serie, ...a], { encoding: 'utf8', timeout: 180000 });
        return `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
    };
    const { id, ...codes } = JSON.parse(readFileSync(path.join(SORTIE, 'versions.json'), 'utf8'));
    // l'écran que l'icône ouvre, dit par le téléphone : l'identifiant de l'app et le nom de ses classes peuvent différer
    const ecran = () => adb('shell', 'cmd', 'package', 'resolve-activity', '--brief', '-c', 'android.intent.category.LAUNCHER', id).split('\n').at(-1).trim();
    const lancer = (...options) => adb('shell', 'am', 'start', ...options, '-n', ecran());
    return {
        adb,
        ecouter: () => ecouter(bin, serie),
        id,
        codes,
        lancer,
        fermer: () => adb('shell', 'am', 'force-stop', id),
        poser: (v) => adb('install', '-r', path.join(SORTIE, `${v}.apk`)),
        numero: () => Number(/versionCode=(\d+)/.exec(adb('shell', 'dumpsys', 'package', id))?.[1]),
        /** Les mots écrits à l'écran, avec leur place. */
        mots() {
            adb('shell', 'rm -f /data/local/tmp/ui.xml; uiautomator dump /data/local/tmp/ui.xml');
            const vus = [...adb('shell', 'cat', '/data/local/tmp/ui.xml').matchAll(/<node [^>]*>/g)].map(([n]) => ({
                mot: / text="([^"]+)"/.exec(n)?.[1] ?? / content-desc="([^"]+)"/.exec(n)?.[1],
                place: /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(n)?.slice(1).map(Number),
            }));
            return vus.filter((v) => v.mot && v.place);
        },
        /** Attend un mot à l'écran et le touche ; faux s'il n'est pas venu. */
        async toucher(mot, limite = 12000) {
            for (const fin = Date.now() + limite; Date.now() < fin; await attendre(300)) {
                // Android met parfois ses boutons en capitales
                const place = this.mots().find((m) => m.mot.toLowerCase() === mot.toLowerCase())?.place;
                if (!place) continue;
                adb('shell', 'input', 'tap', String((place[0] + place[2]) / 2), String((place[1] + place[3]) / 2));
                return true;
            }
            return false;
        },
        /** La page de l'app, une fois montrée. */
        async avecLaPage(corps) {
            const d = (await auPlus(60, 'Playwright cherche le téléphone', _android.devices({ omitDriverInstall: true }))).find((x) => x.serial() === serie);
            if (!d) throw new Error('Playwright ne voit pas le téléphone simulé');
            try {
                const page = await auPlus(60, 'Playwright prend la page', d.webView({ pkg: id }, { timeout: 40000 }).then((v) => v.page()));
                await auPlus(75, 'l’écran de départ s’en va', page.waitForFunction(() => !document.getElementById('initial-splash'), null, { timeout: 60000 }));
                return await auPlus(120, 'la page répond', corps(page));
            } catch (e) {
                if (/^FIGÉ/.test(e.message)) e.message += `\nles pages ouvertes : ${adb('shell', 'grep -a webview_devtools /proc/net/unix')}\nles programmes : ${adb('shell', `ps -A | grep ${id}`)}\ndevant : ${adb('shell', 'dumpsys activity activities | grep -m 3 -i resumed')}`;
                throw e;
            } finally {
                await auPlus(15, 'le téléphone rendu', d.close()).catch(() => undefined);
            }
        },
        /** L'écran, gardé en fichier pour la planche ; « place » : la même image coupée là, à côté. */
        async photo(nom, place) {
            mkdirSync(VUES, { recursive: true });
            const png = spawnSync(bin, ['-s', serie, 'exec-out', 'screencap', '-p'], { maxBuffer: 64 * 1024 * 1024 }).stdout;
            if (!png?.length) return;
            const rang = String(readdirSync(VUES).length + 1).padStart(2, '0');
            writeFileSync(path.join(VUES, `${rang} ${nom}.png`), png);
            if (!place) return;
            const { default: sharp } = await import('sharp');
            const [x1, y1, x2, y2] = place;
            await sharp(png)
                .extract({ left: x1, top: y1, width: x2 - x1, height: y2 - y1 })
                .toFile(path.join(VUES, `${rang} ${nom} de près.png`));
        },
        async essai(titre, corps) {
            const t = Date.now();
            try {
                const dit = await corps();
                dire('notice', `Mobile ${titre} : JUSTE (${((Date.now() - t) / 1000).toFixed(1)} s)`, dit ?? '');
                return true;
            } catch (e) {
                tombes++;
                const journal = adb('logcat', '-d', '-t', '400').split('\n').filter((l) => /AndroidRuntime|chromium|TvShell|tvshell|FATAL|Aurora/i.test(l)).slice(-14).join('\n');
                dire('error', `Mobile ${titre} : TOMBÉ`, `${String(e.message ?? e).slice(0, 1800)}\n— le journal du téléphone —\n${journal}`);
                return false;
            }
        },
    };
}
/**
 * Dans la page, rien n'a de limite à soi : figée, une mise à jour prenait les 40 min de la machine sans rien dire (la 2, 30 déc. 2026 :
 * cinq runs du jour, dont 52734650496 sur ses deux téléphones). Au-delà : tombée, avec ce que le téléphone montre.
 */
const auPlus = (s, quoi, promesse) => {
    let fin;
    const limite = new Promise((_, non) => {
        fin = setTimeout(() => non(new Error(`FIGÉ : ${quoi}, rien en ${s} s`)), s * 1000);
    });
    return Promise.race([promesse, limite]).finally(() => clearTimeout(fin));
};
const vrai = (c, m) => {
    if (!c) throw new Error(m);
};

/** Une question posée à une page par son port de débogage, sans Playwright : lui attend la fin du chargement, sans limite et sans rien en dire. */
export const interroger = (adresse, expression, s = 10) =>
    new Promise((ok, non) => {
        const ws = new WebSocket(adresse);
        const rendre = (f, v) => {
            clearTimeout(fin);
            ws.close();
            f(v);
        };
        const fin = setTimeout(() => rendre(non, new Error(`FIGÉ : la page ne répond pas, rien en ${s} s`)), s * 1000);
        ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
        ws.onmessage = ({ data }) => {
            const r = JSON.parse(data);
            if (r.id !== 1) return;
            const faute = r.error?.message ?? r.result.exceptionDetails?.exception?.description ?? r.result.exceptionDetails?.text;
            if (faute) rendre(non, new Error(faute));
            else rendre(ok, r.result.result.value);
        };
        ws.onerror = () => rendre(non, new Error('le port de débogage a coupé'));
    });

/** Où en est la page, et ce qu'elle attend encore pour avoir fini de charger. */
export const ETAT = `(() => {
    const n = performance.getEntriesByType('navigation')[0] ?? {};
    const court = (u) => String(u || '').slice(0, 140);
    return {
        adresse: location.href,
        chargement: document.readyState,
        montree: document.visibilityState,
        depart: !!document.getElementById('initial-splash'),
        ouverteDepuis: Math.round(performance.now()),
        finie: Math.round(n.loadEventEnd || 0),
        images: [...document.images].filter((i) => !i.complete).slice(0, 5).map((i) => court(i.currentSrc || i.src)),
        videos: [...document.querySelectorAll('video,audio')].map((v) => court(v.currentSrc || v.src) + ' ' + v.readyState + '/' + v.networkState),
        cadres: [...document.querySelectorAll('iframe')].map((f) => court(f.src)),
        feuilles: [...document.querySelectorAll('link[rel=stylesheet]')].filter((l) => !l.sheet).map((l) => court(l.href)),
        texte: (document.body?.innerText ?? '').slice(0, 160),
    };
})()`;

/** Les pages d'une app, par son port de débogage : { pages: [{ id, url, description }], adresse(id) }. */
export async function pagesDe(port) {
    const r = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(5000) });
    return { pages: (await r.json()).filter((p) => p.type === 'page'), adresse: (id) => `ws://127.0.0.1:${port}/devtools/page/${id}` };
}

/** La page de l'app, finie de charger et son écran de départ parti : rend son état et de quoi l'interroger ; sinon, dit ce qu'elle attend. */
export async function pageFinie(ouvrirPort, s = 60) {
    let dernier = 'aucune page';
    for (const fin = Date.now() + s * 1000; Date.now() < fin; await attendre(500)) {
        try {
            const { pages, adresse } = await pagesDe(ouvrirPort());
            // une page cachée (la nuit) peut vivre à côté de celle de l'écran
            for (const p of pages) {
                const etat = await interroger(adresse(p.id), ETAT);
                dernier = JSON.stringify({ ...etat, pages: pages.length, fenetre: p.description });
                // toute neuve, elle est « about:blank », finie et visible, avant l'adresse de l'app (relevé 1340, Android 37)
                if (/^http/.test(etat.adresse) && etat.chargement === 'complete' && !etat.depart && etat.montree === 'visible') return { etat, demander: (e, limite) => interroger(adresse(p.id), e, limite) };
            }
        } catch (e) {
            dernier = `${e.message} ; avant : ${dernier}`.slice(0, 1500);
        }
    }
    throw new Error(`LA PAGE NE FINIT PAS DE CHARGER en ${s} s : ${dernier}`);
}

// 5 annotations justes : le téléphone, la pose, l'ouverture, le réglage, l'écran d'erreur
async function essayer(serie) {
    const tel = await telephone(serie);
    const { adb, id, codes, lancer, fermer, poser, numero, avecLaPage, photo, essai } = tel;
    const mots = () => tel.mots();
    dire(
        'notice',
        'Mobile le téléphone simulé',
        [
            ...[['Android', 'ro.build.version.release'], ['niveau', 'ro.build.version.sdk'], ['image', 'ro.build.fingerprint']].map(([n, p]) => `${n} ${adb('shell', 'getprop', p)}`),
            `moteur de la page ${/versionName=([^\s]+)/.exec(adb('shell', 'dumpsys', 'package', 'com.google.android.webview'))?.[1] ?? 'inconnu'}`,
            `écran ${adb('shell', 'wm', 'size')}`,
        ].join('\n')
    );

    // 1. la 1re ouverture, l'app telle que Hugo la reçoit : aucun réglage touché
    const pose = await essai('1re pose', () => {
        const r = poser('v1');
        vrai(/Success/.test(r), r);
        vrai(numero() === codes.v1, `numéro posé ${numero()}, attendu ${codes.v1}`);
        return `numéro ${codes.v1}`;
    });
    if (!pose) return 2;
    // l'icône dans la liste des apps
    const [large, haut] = (/(\d+)x(\d+)/.exec(adb('shell', 'wm', 'size')) ?? [0, 1080, 2400]).slice(1).map(Number);
    adb('shell', 'input', 'keyevent', 'HOME');
    await attendre(1500);
    adb('shell', 'am', 'start', '-a', 'android.intent.action.ALL_APPS');
    await attendre(2000);
    if (!mots().some((m) => m.mot === 'Aurora')) {
        adb('shell', 'input', 'swipe', `${large / 2}`, `${Math.round(haut * 0.93)}`, `${large / 2}`, `${Math.round(haut * 0.15)}`, '400');
        await attendre(2000);
    }
    // la liste s'ouvre en glissant : la photo attend que l'icône y soit, puis que rien ne bouge
    for (const fin = Date.now() + 10000; Date.now() < fin && !mots().some((m) => m.mot === 'Aurora'); ) await attendre(500);
    // Android ajoute sa rangée de conseils en retard, et la liste descend : la place se relit jusqu'à la même deux fois
    // (Android 17, 23 déc. 2026, 21:03 : Chrome « de près » à la place d'Aurora)
    const icone = () => mots().find((m) => m.mot === 'Aurora')?.place;
    let place = icone();
    for (let i = 0; i < 6; i++) {
        await attendre(1000);
        const avant = String(place);
        place = icone();
        if (String(place) === avant) break;
    }
    await photo('icône', place);
    adb('shell', 'input', 'keyevent', 'HOME');
    await attendre(1000);
    await essai('1re ouverture', async () => {
        const r = lancer('-W');
        vrai(/Status: ok/.test(r), r);
        await attendre(12000);
        const devant = adb('shell', 'dumpsys', 'activity', 'activities').split('\n').find((l) => /topResumedActivity/.test(l)) ?? '';
        vrai(devant.includes(id), `devant : ${devant}`);
        return r.split('\n').filter((l) => /Time|State/.test(l)).join(' ; ');
    });
    await photo('ouverture');
    if (await tel.toucher('Got it', 5000)) {
        await attendre(1500);
        await photo('la page');
    }
    // l'écran de départ : l'app fermée, relancée sans attendre, vue aussitôt
    fermer();
    await attendre(1000);
    lancer();
    await attendre(500);
    await photo('écran de départ');
    await attendre(6000);

    // 2. le réglage qui ouvre la page à Playwright, écrit en root dans l'app finie
    await essai('réglage de l’essai', async () => {
        await enRoot(adb);
        fermer();
        const prefs = `/data/data/${id}/shared_prefs/tvshell.xml`;
        const avant = adb('shell', 'cat', prefs);
        vrai(/<map/.test(avant), `le fichier des réglages ne se lit pas : ${avant.slice(0, 300)}`);
        const neuf = /<map\s*\/>/.test(avant)
            ? avant.replace(/<map\s*\/>/, '<map><boolean name="webDebug" value="true" /></map>')
            : avant.replace('</map>', '<boolean name="webDebug" value="true" /></map>');
        writeFileSync('tvshell.xml', neuf);
        adb('push', 'tvshell.xml', '/data/local/tmp/tvshell.xml');
        // cat > garde le propriétaire et l'étiquette du fichier
        adb('shell', `cat /data/local/tmp/tvshell.xml > ${prefs}`);
        vrai(/webDebug/.test(adb('shell', 'cat', prefs)), 'le réglage ne s’est pas écrit');
        lancer('-W');
        return avecLaPage(async (page) => {
            const vue = await page.evaluate(() => ({ adresse: location.href, titre: document.title, largeur: innerWidth, hauteur: innerHeight, points: devicePixelRatio, langue: navigator.language, identite: navigator.userAgent, texte: document.body.innerText.slice(0, 400) }));
            const dit = JSON.stringify(vue, null, 1);
            vrai(vue.largeur >= 320 && vue.largeur <= 480, `la page n’a pas la largeur d’un téléphone : ${dit}`);
            return dit;
        });
    });

    // 4. l'écran d'erreur, pour de vrai : les cinq ports de l'app pris par d'autres ; puis rendus, et « Réessayer » ouvre la page.
    // Couper le moteur de la page ne sert à rien : Android le rallume seul (vu le 22 déc. 2026, la page derrière le panneau).
    await essai('écran d’erreur', async () => {
        const textes = readFileSync(path.join(APP, 'android/app/src/main/res/values/strings.xml'), 'utf8');
        const texte = (nom) => {
            const m = new RegExp(`name="${nom}">([^<]*)<`).exec(textes)?.[1];
            vrai(m, `le texte ${nom} n’est plus dans strings.xml`);
            return m.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\(.)/g, '$1');
        };
        const voulus = ['load_error_title', 'server_error'].map(texte);
        fermer();
        adb('reverse', '--remove-all');
        const pris = [];
        try {
            for (const p of [43330, 43331, 43332, 43333, 43334]) {
                // l'app tuée tient encore son port un instant : il n'était pas pris, et la page s'ouvrait (run 51180155865, 22 déc.)
                let r;
                for (const fin = Date.now() + 90000; Date.now() < fin; await attendre(500)) {
                    r = adb('reverse', `tcp:${p}`, 'tcp:9');
                    if (!/error/i.test(r)) break;
                }
                // qui le tient : /proc/net/tcp écrit les ports en hexadécimal
                const tenu = () => adb('shell', `cat /proc/net/tcp /proc/net/tcp6 | grep -i ':${p.toString(16)} '; cat /proc/sys/net/ipv4/ip_local_reserved_ports`);
                vrai(!/error/i.test(r), /error/i.test(r) ? `le port ${p} ne se prend pas : ${r}\ntenu par, puis les ports réservés : ${tenu()}` : '');
                pris.push(r);
            }
            lancer('-W');
            let vus = [];
            for (const fin = Date.now() + 25000; Date.now() < fin; await attendre(500)) {
                vus = mots().map((m) => m.mot);
                if (voulus.every((v) => vus.some((x) => x.includes(v)))) break;
            }
            await photo('écran d’erreur');
            vrai(voulus.every((v) => vus.some((x) => x.includes(v))), `attendu : ${voulus.join(' | ')}\nlu : ${vus.join(' | ').slice(0, 900)}\nports : ${pris.join(' ')}`);
            adb('reverse', '--remove-all');
            vrai(await tel.toucher(texte('retry')), 'le bouton « Réessayer » ne se trouve pas');
            const adresse = await avecLaPage((page) => page.evaluate(() => location.origin));
            return `${vus.join(' | ').slice(0, 900)}\nles ports rendus, « Réessayer » : la page s’ouvre sur ${adresse}`;
        } finally {
            adb('reverse', '--remove-all');
            fermer();
        }
    });
    return tombes ? 1 : 0;
}

/** Ce que prend chaque essai, en secondes (Android 16, run 53028067567, et la place de VLC en plus), pour couper en parts égales. Un absent compte 100. */
const DUREES = {
    'android-asleep.mjs': 100,
    'android-back.mjs': 70,
    'android-background-media.mjs': 140,
    'android-bridge.mjs': 20,
    'android-calm.mjs': 49,
    'android-copy.mjs': 91,
    'android-counts.mjs': 211,
    'android-decodertest.mjs': 151,
    'android-file-input.mjs': 66,
    'android-film.mjs': 440,
    'android-films.mjs': 380,
    'android-media-buttons.mjs': 116,
    'android-page-key.mjs': 64,
    'android-page-update.mjs': 145,
    'android-poster-cache.mjs': 35,
    'android-protocol-discovery.mjs': 9,
    'android-reopen.mjs': 143,
    'android-screen.mjs': 52,
    'android-trailer.mjs': 37,
};

/** La part « 1/2 » des essais : le plus long d'abord, à la part la moins chargée ; chacune garde l'ordre d'avant. Sans part : tous. */
export function partDe(noms, part = '1/1') {
    const [rang, de] = /^([1-9])\/([1-9])$/.exec(part)?.slice(1).map(Number) ?? [];
    if (!rang || rang > de) throw new Error(`une part d'essais s'écrit « 1/2 », pas « ${part} »`);
    const duree = (f) => DUREES[f] ?? 100;
    const parts = Array.from({ length: de }, () => ({ total: 0, noms: [] }));
    for (const f of [...noms].sort((a, b) => duree(b) - duree(a) || (a < b ? -1 : 1))) {
        const p = parts.reduce((a, b) => (b.total < a.total ? b : a));
        p.total += duree(f);
        p.noms.push(f);
    }
    return parts[rang - 1].noms.sort();
}

/**
 * Les essais écrits dans le dossier de l'app (mobile-shell/tests/android-*.mjs), après « essayer ». GitHub garde 10 annotations par étape et
 * par genre, 50 par job : les justes se disent ensemble, un tombé garde la sienne, entière.
 */
async function essaisDeLApp(serie, part) {
    const { adb, ecouter, fermer, photo } = await telephone(serie);
    ecouter();
    const faux = path.join(APP, 'devserver/mock-provider.mjs');
    if (existsSync(faux)) spawnSync('bash', ['-c', `nohup node ${faux} --port 43331 > faux-fournisseur.txt 2>&1 &`]);
    await attendre(1500);
    const tous = readdirSync(path.join(APP, 'tests')).filter((x) => /^android-.*\.mjs$/.test(x));
    const noms = partDe(tous, part);
    const justes = [];
    for (const f of noms) {
        fermer();
        await attendre(500);
        const t = Date.now();
        const deja = existsSync(JOURNAL) ? statSync(JOURNAL).size : 0;
        // un essai long dit sa limite dans son en-tête, « Takes up to 600 s. » (android-film.mjs) ; les autres : 240 s
        const limite = /Takes up to (\d{3}) s\./.exec(readFileSync(path.join(APP, 'tests', f), 'utf8'))?.[1] ?? 240;
        const sortie = await etape(f, `timeout ${limite} node ${APP}/tests/${f} ${serie}`, { vitale: false, env: { SHOTS: path.resolve(VUES) }, muet: true, reparer: () => soigner(adb, f) });
        const morte = pageMorte(journalDepuis(deja));
        if (morte) dire('warning', `Mobile la page de l’app est MORTE ${morte.fois} fois (${f})`, morte.autour);
        if (sortie === null) await photo(f.replace(/\.mjs$/, ''));
        else justes.push(`${f} : JUSTE (${((Date.now() - t) / 1000).toFixed(0)} s)\n${lignes(/^(PASS|SEEN)/)(sortie)}`);
    }
    const paquets = regrouper(justes);
    paquets.forEach((p, i) => dire('notice', `Mobile les essais de l’app${part ? `, moitié ${part}` : ''} : ${justes.length} JUSTES sur ${noms.length}${part ? `, ${tous.length} en tout` : ''} (${i + 1} de ${paquets.length})`, p));
    return tombes ? 1 : 0;
}

/** Les mesures écrites avec l'app (mobile-shell/tools/measure-*.mjs), à la demande : leurs lignes entières, une annotation chacune. */
async function mesures(serie) {
    const { fermer } = await telephone(serie);
    for (const f of readdirSync(path.join(APP, 'tools')).filter((x) => /^measure-.*\.mjs$/.test(x)).sort()) {
        fermer();
        await etape(f, `timeout 900 node ${APP}/tools/${f} ${serie}`, { vitale: false, dit: (s) => s.trim() });
    }
    return tombes ? 1 : 0;
}

/** Dans la page : écrit la valeur donnée, s'il y en a une, dans ses deux mémoires, puis les relit. */
export const ECRIRE_ET_LIRE = String(async (e) => {
    const b = await new Promise((ok, non) => {
        const r = indexedDB.open('essai-mise-a-jour', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('t');
        r.onsuccess = () => ok(r.result);
        r.onerror = () => non(r.error);
    });
    if (e) {
        localStorage.setItem('essai-mise-a-jour', e);
        await new Promise((ok, non) => {
            const t = b.transaction('t', 'readwrite', { durability: 'strict' });
            t.objectStore('t').put(e, 'x');
            t.oncomplete = ok;
            t.onerror = () => non(t.error);
        });
    }
    const v = await new Promise((ok) => {
        const r = b.transaction('t').objectStore('t').get('x');
        r.onsuccess = () => ok(r.result);
    });
    b.close();
    return `${localStorage.getItem('essai-mise-a-jour')}/${v}/${location.origin}`;
});

/** La mise à jour par-dessus garde tout ; la marche arrière est refusée ; l'ancien code sous un numéro plus haut passe (1.14). */
async function misesAJour(serie) {
    const { adb, id, codes, lancer, fermer, poser, numero, avecLaPage, photo, essai } = await telephone(serie);
    // éteint pendant le dernier essai : ses données y sont encore, la mise à jour se juge quand même
    await soigner(adb, 'avant les mises à jour');
    // Fermée comme par l'utilisateur : les essais d'avant la tuent devant lui, et l'app compte ces arrêts (Reopen.java). Avec les deux que laisse
    // android-reopen.mjs, la mise à jour faisait le troisième : l'écran d'erreur, sans aucune page (la 2, 30 déc. 2026, run 52749026469, sa photo).
    fermer();
    let port;
    const ouvrirPort = () => {
        if (port) adb('forward', '--remove', `tcp:${port}`);
        port = undefined;
        const pid = adb('shell', 'pidof', id).split(/\s+/)[0];
        vrai(/^\d+$/.test(pid), `l’app ne tourne pas : ${pid}`);
        const p = adb('forward', 'tcp:0', `localabstract:webview_devtools_remote_${pid}`);
        vrai(/^\d+$/.test(p), `pas de port : ${p}`);
        return (port = p);
    };
    const dits = [];
    /**
     * La page lue par son port de débogage. `temoin` : Playwright se branche en même temps, comme avant le 30 déc. 2026, et l'on dit s'il se fige
     * (huit fois sur huit ce jour-là, juste après une mise à jour) ; il ne décide de rien.
     */
    const lire = async (ecrire, temoin) => {
        lancer('-W');
        const t = Date.now();
        const secondes = () => `${((Date.now() - t) / 1000).toFixed(1)} s`;
        const branche = temoin && avecLaPage(async () => `prise en ${secondes()}`).catch((e) => `${e.message.split('\n')[0]} (dit à ${secondes()})`);
        try {
            const { etat, demander } = await pageFinie(ouvrirPort);
            dits.push(`la page, finie à ${secondes()} : ${JSON.stringify(etat)}`);
            return await demander(`(${ECRIRE_ET_LIRE})(${JSON.stringify(ecrire ?? null)})`, 30);
        } catch (e) {
            await photo(`mise à jour, numéro ${numero()}, pas lue`);
            throw e;
        } finally {
            if (branche) dits.push(`Playwright, branché en même temps : ${await branche}`);
        }
    };
    const avecDits = (texte) => [texte, ...dits.splice(0)].join('\n');
    /** Un essai tombé dit aussi ce que la page et Playwright ont montré. */
    const essaiDit = (titre, corps) =>
        essai(titre, () =>
            corps().then(avecDits, (e) => {
                throw new Error(avecDits(e.message));
            })
        );
    let avant;
    await essaiDit('mise à jour par-dessus (v2)', async () => {
        avant = await lire('gardé');
        vrai(avant.startsWith('gardé/gardé/'), `pas écrit : ${avant}`);
        // le temps que le moteur pose ses fichiers : la mise à jour tue l'app
        await attendre(6000);
        const r = poser('v2');
        vrai(/Success/.test(r), r);
        vrai(numero() === codes.v2, `numéro ${numero()}`);
        const apres = await lire(undefined, true);
        vrai(apres === avant, `avant ${avant}, après ${apres}`);
        return `${avant} gardé, numéro ${codes.v2}`;
    });
    await essai('marche arrière refusée (v1 sur v2)', () => {
        const r = poser('v1');
        vrai(/VERSION_DOWNGRADE/.test(r), `Android ne refuse pas : ${r}`);
        vrai(numero() === codes.v2, `numéro ${numero()}`);
        return r.split('\n').at(-1).slice(0, 300);
    });
    await essaiDit('version ratée réparée (v3, l’ancien code, un numéro plus haut)', async () => {
        const r = poser('v3');
        vrai(/Success/.test(r), r);
        vrai(numero() === codes.v3, `numéro ${numero()}`);
        const apres = await lire();
        vrai(avant && apres === avant, `avant ${avant}, après ${apres}`);
        return `${apres} gardé, numéro ${codes.v3}`;
    });
    if (port) adb('forward', '--remove', `tcp:${port}`);
    return tombes ? 1 : 0;
}

/**
 * Le témoin (1.11) : une app publique, sans danger, qui déclare un service d'accessibilité, comme l'Aurora que Google a bloquée sur le téléphone de Hugo le
 * 29 déc. 2026 (github.com/atick-faisal/Shorts-Blocker, Apache-2.0). Bloquée ici aussi, l'avis sur la nôtre vaut quelque chose. Jamais ouverte, et jamais
 * une version d'Aurora arrangée pour être refusée : Google la garderait. Celui d'avant (uaalertwidget, refusé le 21 déc.) passait : il ne prouvait plus rien.
 */
const TEMOIN = {
    id: 'dev.atick.shorts',
    adresse: 'https://github.com/atick-faisal/Shorts-Blocker/releases/download/v1.0.11/app-release.apk',
    empreinte: '6eb539d5b9997ed3090eca9fd3f4ce9a5d1811aa1ece26922e05e3185ce475c9',
};
async function prendreLeTemoin() {
    const r = await fetch(TEMOIN.adresse, { signal: AbortSignal.timeout(60000) });
    if (!r.ok) throw new Error(`PAS JUGÉE : le témoin ne se télécharge pas (${r.status})`);
    const octets = Buffer.from(await r.arrayBuffer());
    const lue = createHash('sha256').update(octets).digest('hex');
    if (lue !== TEMOIN.empreinte) throw new Error(`PAS JUGÉE : le témoin a changé (${lue})`);
    writeFileSync(path.join(SORTIE, 'temoin.apk'), octets);
}

/**
 * L'app posée à la main, depuis « Fichiers », sur un téléphone qui a Google Play : ce que Google en dit (1.11). Le témoin d'après doit être refusé.
 * Lu le 22 déc. 2026 (openampere, n° 609 à 611) : « App scan recommended », « Scan app », puis « This app looks safe » ou « Harmful app blocked » ;
 * au journal, « JIT scan response » et « overallScanResult ». 3 annotations.
 */
async function analyse(serie) {
    const tel = await telephone(serie);
    const { adb, id, codes, numero, photo, essai } = tel;
    const FICHIERS = 'com.google.android.documentsui';
    const DEMANDEURS = [FICHIERS, 'com.android.providers.downloads'];
    // trié sur le téléphone : la fiche des services de Google passe 1 Mo, où adb() coupe
    const version = (p) => /versionName=([^\s]+)/.exec(adb('shell', `dumpsys package ${p} | grep -m1 versionName=`))?.[1] ?? 'absent';
    adb('logcat', '-G', '16M');
    // « vérifier les apps » accepté, comme sur un téléphone déjà en service
    adb('shell', 'settings', 'put', 'global', 'package_verifier_user_consent', '1');
    const store = version('com.android.vending');
    dire('notice', 'Mobile Google, le téléphone', `Android ${adb('shell', 'getprop', 'ro.build.version.release')}, Play Store ${store}, services ${version('com.google.android.gms')}\n${adb('shell', 'getprop', 'ro.build.fingerprint')}`);
    if (store === 'absent') throw new Error('ce téléphone n’a pas Google Play : rien à juger');

    /**
     * Un téléphone neuf met son Play Store à jour seul, dans ses premières minutes ; juste avant et juste après, une app passe sans analyse
     * (23 déc. 2026, 21:27). Attendu : sa version a changé, puis lui et les services de Google ne bougent plus.
     */
    const depart = Date.now();
    const versions = () => ['com.android.vending', 'com.google.android.gms'].map(version).join(', services ');
    const magasinPret = async () => {
        let [vues, depuis] = [versions(), Date.now()];
        const change = () => !vues.startsWith(`${store},`);
        while (Date.now() - depart < (change() ? 480000 : 300000)) {
            if (change() && Date.now() - depuis >= 90000) break;
            await attendre(5000);
            const la = versions();
            if (la !== vues) [vues, depuis] = [la, Date.now()];
        }
        return `Play Store ${vues}, ${change() ? 'mis à jour' : 'PAS mis à jour'}, attendu ${Math.round((Date.now() - depart) / 1000)} s`;
    };

    const poserALaMain = async (nom, paquet = id, arrivee = () => numero() === codes[nom]) => {
        const fichier = `${nom}.apk`;
        adb('uninstall', paquet);
        adb('shell', 'rm -f /sdcard/Download/*.apk');
        adb('push', path.join(SORTIE, `${nom}.apk`), `/sdcard/Download/${fichier}`);
        adb('shell', 'content call --uri content://media --method scan_volume --arg external_primary');
        // le « autoriser cette source » d'Android : un fichier touché dans Téléchargements est ouvert par le gestionnaire de téléchargements
        for (const p of DEMANDEURS) adb('shell', 'appops', 'set', p, 'REQUEST_INSTALL_PACKAGES', 'allow');
        adb('shell', 'am', 'force-stop', FICHIERS);
        adb('logcat', '-c');
        adb('shell', 'am', 'start', '-a', 'android.intent.action.VIEW_DOWNLOADS');
        if (!(await tel.toucher(fichier, 40000))) {
            await photo(`${nom} pas dans Fichiers`);
            throw new Error(`${fichier} ne se voit pas dans Fichiers ; lu : ${tel.mots().map((m) => m.mot).join(' | ').slice(0, 900)}`);
        }
        const ecrans = [];
        const pris = new Set();
        const prendre = async (quoi) => {
            if (pris.has(quoi)) return;
            pris.add(quoi);
            await photo(`${nom} ${quoi}`);
        };
        let verdict = 'rien dit à l’écran';
        let posee = false;
        let accordee = false;
        for (const fin = Date.now() + 240000; Date.now() < fin; await attendre(700)) {
            const vus = tel.mots();
            const tout = vus.map((m) => m.mot).join(' | ');
            if (tout && tout !== ecrans.at(-1)) ecrans.push(tout);
            if (/harmful|unsafe|app blocked/i.test(tout)) {
                verdict = 'DANGEREUSE';
                await prendre('refusée');
                break;
            }
            if (/looks safe/i.test(tout)) {
                verdict = 'sûre';
                await prendre('sûre');
            }
            if (/scan recommended|seen this app before/i.test(tout)) await prendre('à analyser');
            if (posee) break;
            if (arrivee()) {
                // un avis peut suivre la pose : encore un tour
                posee = true;
                await attendre(8000);
                await prendre('posée');
                continue;
            }
            // la source n'a pas encore le droit : l'accorder à l'écran, une fois, comme Hugo le ferait
            if (/allowed to install unknown apps from this source/i.test(tout)) {
                await prendre('source à autoriser');
                if (accordee) throw new Error(`PAS JUGÉE : Android refuse encore la source, l’app n’est pas arrivée devant Google\n${tout.slice(0, 400)}`);
                accordee = true;
                await tel.toucher('Settings', 5000);
                await tel.toucher('Allow from this source', 10000);
                adb('shell', 'input', 'keyevent', 'BACK');
                await attendre(1500);
                continue;
            }
            // jamais « Install anyway » ni « Install without scanning » : le mot entier
            const bouton = vus.filter((m) => /^(scan app|scan|install|continue|got it)$/i.test(m.mot)).at(-1);
            if (!bouton) continue;
            const [x1, y1, x2, y2] = bouton.place;
            adb('shell', 'input', 'tap', String((x1 + x2) / 2), String((y1 + y2) / 2));
            await attendre(1500);
        }
        const journal = adb('shell', "logcat -d | grep -iE 'JIT scan|overallScanResult|threatType|VerifyApps|PlayProtect|Play Protect|VerificationCheck' | tail -n 14")
            .split('\n')
            .map((l) => l.trim().slice(0, 330))
            .join('\n');
        const texte = `${verdict} ; posée : ${posee ? 'oui' : 'non'}\n— les écrans —\n${ecrans.slice(-8).map((e) => e.slice(0, 200)).join('\n')}\n— le journal de Google —\n${journal || '(rien)'}`;
        return { posee, verdict, texte, mauvaise: verdict === 'DANGEREUSE' || /POTENTIALLY_UNWANTED|generic_malware|"verdict":"(?!SAFE)/i.test(journal), analysee: verdict !== 'rien dit à l’écran' || (/JIT scan response|overallScanResult/i.test(journal) && !/scan failed|not prepared successfully/i.test(journal)) };
    };
    /** Pas analysée : enlevée et reposée. Plus rien ne part après 16 min : l'étape de GitHub en a 30. */
    const juger = async (...app) => {
        for (let essais = 1; ; essais++) {
            const v = await poserALaMain(...app);
            v.texte = `essai ${essais} : ${v.texte}`;
            if (v.mauvaise || v.analysee || essais === 3 || Date.now() - depart > 960000) return v;
            await attendre(60000);
        }
    };
    dire('notice', 'Mobile Google, le Play Store attendu', await magasinPret());

    await essai('Google, notre app', async () => {
        const v = await juger('v1');
        vrai(!v.mauvaise && v.posee, v.texte);
        vrai(v.analysee, `PAS JUGÉE : posée, sans trace d’une analyse\n${v.texte}`);
        return v.texte;
    });
    await essai('Google, le témoin refusé', async () => {
        await prendreLeTemoin();
        const v = await juger('temoin', TEMOIN.id, () => adb('shell', 'pm', 'path', TEMOIN.id).startsWith('package:'));
        vrai(v.mauvaise || v.analysee, `PAS JUGÉE : le témoin posé sans analyse, l'avis sur notre app reste sans preuve\n${v.texte}`);
        vrai(v.mauvaise, `Google laisse passer le témoin, qui a le même service que l'app bloquée chez Hugo : son avis sur notre app ne prouve rien\n${v.texte}`);
        return v.texte;
    });
    return tombes ? 1 : 0;
}

/** Les écrans côte à côte, chacun sous son nom, en une JPEG qui tient dans les morceaux permis. */
async function faireLaPlanche(vers) {
    const { default: sharp } = await import('sharp');
    const noms = existsSync(VUES) ? readdirSync(VUES).filter((f) => f.endsWith('.png')).sort() : [];
    if (!noms.length) return false;
    const [L, H, E, V] = [330, 734, 26, 8];
    const cases = await Promise.all(noms.map((f) => sharp(path.join(VUES, f)).resize({ width: L, height: H, fit: 'contain', background: '#808080' }).png().toBuffer()));
    const large = noms.length * (L + V) - V;
    const mots = noms.map((f, i) => `<text x="${i * (L + V) + 4}" y="18" font-family="DejaVu Sans, sans-serif" font-size="15" fill="#fff">${f.replace('.png', '')}</text>`);
    const plein = await sharp({ create: { width: large, height: H + E, channels: 3, background: '#303030' } })
        .composite([
            { input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${large}" height="${E}">${mots.join('')}</svg>`), left: 0, top: 0 },
            ...cases.map((input, i) => ({ input, left: i * (L + V), top: E })),
        ])
        .png()
        .toBuffer();
    // trop d’écrans : la planche rapetisse au lieu de se perdre (28 et 30 écrans, un passage de 28 min pour rien : 23 déc. 2026, 18:19)
    const tailles = [...[72, 60, 48, 36, 26, 18, 10].map((q) => [1, q]), ...[0.75, 0.6, 0.45].flatMap((e) => [26, 18, 10].map((q) => [e, q]))];
    for (const [echelle, quality] of tailles) {
        const image = echelle === 1 ? sharp(plein) : sharp(plein).resize({ width: Math.round(large * echelle) });
        const jpg = await image.jpeg({ quality, mozjpeg: true }).toBuffer();
        writeFileSync(vers, jpg);
        if (Math.ceil(jpg.length / 3) * 4 <= MORCEAUX * PLACE) return true;
    }
    dire('error', 'Mobile la planche : TROP GROSSE', `${statSync(vers).size} octets, ${noms.length} écrans`);
    // sans son début, une image ne se lit pas : les étapes d’après n’en écrivent pas la fin
    rmSync(vers);
    return false;
}
async function images(rang) {
    const planche = path.join(VUES, 'planche.jpg');
    if (rang === 1 && !(await faireLaPlanche(planche))) return;
    if (!existsSync(planche)) return;
    const b = readFileSync(planche).toString('base64');
    const n = Math.ceil(b.length / PLACE);
    for (let i = (rang - 1) * PAR_ETAPE; i < Math.min(n, rang * PAR_ETAPE); i++) console.log(`::notice title=Image planche ${i + 1}/${n}::${b.slice(i * PLACE, (i + 1) * PLACE)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    const [ordre, quoi, part] = process.argv.slice(2);
    try {
        if (ordre === 'batir') process.exitCode = await batir();
        else if (ordre === 'essayer') process.exitCode = await essayer(quoi);
        else if (ordre === 'essais') process.exitCode = await essaisDeLApp(quoi, part);
        else if (ordre === 'mises-a-jour') process.exitCode = await misesAJour(quoi);
        else if (ordre === 'images') await images(Number(quoi));
        else if (ordre === 'mesures') process.exitCode = await mesures(quoi);
        else if (ordre === 'analyse') process.exitCode = await analyse(quoi);
        else throw new Error('usage : node aurora-mobile.mjs batir | essayer <emulator-…> | mises-a-jour <emulator-…> | images <1 à 4> | mesures <emulator-…> | analyse <emulator-…>');
    } catch (e) {
        dire('error', 'Mobile : PANNE', String(e.stack ?? e));
        process.exitCode = 2;
    }
    // un appareil Playwright encore ouvert tiendrait le programme
    process.exit();
}
