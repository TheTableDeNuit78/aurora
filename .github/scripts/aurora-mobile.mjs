// L'APP MOBILE, CONSTRUITE ET ESSAYÉE SUR GITHUB (la 2, 22 déc. 2026 ; Hugo #316, 22:11 ; APK-MOBILE.md, 1.9 et 1.14).
//
//   node .github/scripts/aurora-mobile.mjs batir              la page, les suites Java, trois versions de l'app (N, N+1, N+2) → dist/mobile/
//   node .github/scripts/aurora-mobile.mjs essayer <série>    sur le téléphone simulé déjà ouvert : l'ouverture, les quatre essais du
//                                                             modèle, la mise à jour par-dessus, la version ratée réparée
//
// L'app essayée est l'app FINIE (assembleRelease), jamais une version de débogage : l'outil qui la rétrécit peut casser une partie. Playwright
// ne pilote sa page que si son réglage « webDebug » est mis : on l'écrit en root, ce que seules les images « google_apis » permettent.
// SA VRAIE CLÉ N'EST JAMAIS ICI : la clé d'essai publique du modèle signe, donnée par les quatre variables de la fabrication.
// Chaque résultat est une annotation (lue sans connexion, lire-run-page.cjs) : 4 096 octets, 10 par étape et par genre.
// Codes : 0 tout juste ; 1 un essai tombé ; 2 une panne (pas construite, pas ouverte).
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as attendre } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const APP = 'mobile-shell';
const SORTIE = 'dist/mobile';
const PLACE = 3800;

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
    const dites = l.filter((x) => /error|FAIL|failed|exception|assert|what went wrong|refus|Error:/i.test(x)).slice(0, 25);
    return [...dites, '— la fin —', ...l.slice(-25)].join('\n');
}

let tombes = 0;
/** Une étape : la commande jouée, son temps, son annotation. Rend sa sortie ; une étape « vitale » ratée arrête tout. */
async function etape(titre, commande, { env = {}, cwd, vitale = true, dit } = {}) {
    const t = Date.now();
    const morceaux = [];
    const status = await new Promise((fini) => {
        const p = spawn('bash', ['-c', `set -o pipefail; ${commande}`], { cwd, env: { ...process.env, ...env } });
        p.stdout.on('data', (d) => morceaux.push(d));
        p.stderr.on('data', (d) => morceaux.push(d));
        p.on('error', (e) => {
            morceaux.push(Buffer.from(String(e)));
            fini(-1);
        });
        p.on('close', (c) => fini(c ?? -1));
    });
    const sortie = Buffer.concat(morceaux).toString('utf8');
    // le groupe s'écrit d'un bloc : deux étapes à la fois ne se mêlent pas
    console.log(`##[group]${titre} : ${commande}`);
    console.log(sortie.slice(-200000));
    console.log('##[endgroup]');
    const s = ((Date.now() - t) / 1000).toFixed(0);
    if (status === 0) {
        dire('notice', `Mobile ${titre} : JUSTE (${s} s)`, dit ? dit(sortie) : commande);
        return sortie;
    }
    tombes++;
    dire('error', `Mobile ${titre} : TOMBÉ (code ${status}, ${s} s)`, cause(sortie));
    if (vitale) process.exit(2);
    return null;
}

/** L'identifiant de l'app, lu dans sa fabrication : jamais recopié ici. */
export function identifiant(racine = '.') {
    const g = readFileSync(path.join(racine, APP, 'android/app/build.gradle'), 'utf8');
    const id = /applicationId\s*=?\s*['"]([^'"]+)['"]/.exec(g)?.[1];
    if (!id) throw new Error("applicationId introuvable dans build.gradle : la fabrication a changé de forme");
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

async function batir() {
    mkdirSync(SORTIE, { recursive: true });
    const javaEssais = readdirSync(path.join(APP, 'tests')).filter((f) => f.endsWith('.test.mjs'));
    // trois choses sans rien de commun : ensemble
    const essaisNode = etape('essais Node', `node --test ${javaEssais.map((f) => `${APP}/tests/${f}`).join(' ')}`, {
        vitale: false,
        dit: (s) => s.split('\n').filter((l) => /^(#|ℹ) (tests|pass|fail|skipped)/.test(l)).join('\n'),
    });
    const page = etape('la page', 'pnpm nx build web --configuration=pwa --skip-nx-cache && test -f dist/apps/web/index.html', {
        env: { NX_TASKS_RUNNER_DYNAMIC_OUTPUT: 'false' },
        dit: (s) => s.split('\n').filter((l) => /Initial total|bundle generation|Successfully ran/i.test(l)).join('\n'),
    });
    const android = path.join(APP, 'android');
    // GitHub rend le script sans son droit de partir si le commit vient de Windows
    const java = etape('les suites Java', 'chmod +x gradlew && ./gradlew :backend:check', {
        cwd: android,
        vitale: false,
        dit: (s) => s.split('\n').filter((l) => /PASS|passed|tests?\b.*\d|BUILD/i.test(l)).slice(-30).join('\n'),
    });
    await Promise.all([essaisNode, page, java]);
    await etape('la page dans l’app', `bash ${APP}/scripts/bundle-pwa.sh dist/apps/web`, { dit: (s) => s.trim().split('\n').at(-1) });
    // la clé (1.6) : pas de clé, une variable oubliée, deux clés à la fois : refusé ; l'essai ôte lui-même les variables
    if (existsSync(path.join(APP, 'tests/release-key.mjs')))
        await etape('la clé', `node ${APP}/tests/release-key.mjs`, { vitale: false, dit: (s) => s.split('\n').filter((l) => /^ok/.test(l)).join('\n') });
    const n = Math.floor(Date.now() / 60000);
    const tailles = [];
    // 1 : la bonne ; 2 : la suivante ; 3 : l'ancien code refait sous un numéro plus haut (1.14)
    for (const [nom, code] of [['v1', n], ['v2', n + 1], ['v3', n + 2]]) {
        await etape(`l’app ${nom}`, './gradlew :app:assembleRelease', {
            cwd: android,
            env: { ...cleDEssai(), TVSHELL_VERSION_CODE: String(code) },
            dit: (s) => s.split('\n').filter((l) => /BUILD|warning:/i.test(l)).slice(0, 12).join('\n'),
        });
        const dossier = path.join(android, 'app/build/outputs/apk/release');
        const apk = readdirSync(dossier).filter((f) => f.endsWith('.apk'));
        if (apk.length !== 1) {
            dire('error', 'Mobile l’app : PANNE', `un seul fichier attendu dans ${dossier}, lu : ${apk.join(', ') || 'aucun'}`);
            process.exit(2);
        }
        const vers = path.join(SORTIE, `${nom}.apk`);
        copyFileSync(path.join(dossier, apk[0]), vers);
        tailles.push(`${nom} : numéro ${code}, ${mo(vers)}`);
    }
    writeFileSync(path.join(SORTIE, 'versions.json'), JSON.stringify({ id: identifiant(), v1: n, v2: n + 1, v3: n + 2 }));
    const outils = `$(ls -d "$ANDROID_HOME"/build-tools/3[5-7].*.0 | sort -V | tail -1)`;
    await etape('ce que l’app déclare', `"${outils}/aapt2" dump badging ${SORTIE}/v1.apk | grep -E "^(package|sdkVersion|targetSdkVersion|minSdkVersion|uses-permission|application-label:|application:|launchable)" ; "${outils}/apksigner" verify --print-certs ${SORTIE}/v1.apk | head -4`, {
        vitale: false,
        dit: (s) => `${tailles.join('\n')}\n${s.trim()}`,
    });
    return tombes ? 1 : 0;
}

/** L'image de l'écran, en annotations : une JPEG de 360 points de large, en morceaux que lire-image.cjs recolle. */
async function photo(adb, nom) {
    const { default: sharp } = await import('sharp');
    const png = spawnSync(adb.bin, ['-s', adb.serie, 'exec-out', 'screencap', '-p'], { maxBuffer: 64 * 1024 * 1024 }).stdout;
    let jpg;
    // au plus 8 morceaux : l'image se réduit jusqu'à tenir
    for (const q of [60, 45, 32, 22, 14]) {
        jpg = await sharp(png).resize({ width: 360 }).jpeg({ quality: q, mozjpeg: true }).toBuffer();
        if (jpg.length * (4 / 3) <= 8 * PLACE) break;
    }
    const b = jpg.toString('base64');
    const n = Math.ceil(b.length / PLACE);
    if (n > 9) return dire('warning', `Mobile image ${nom} : TROP GROSSE`, `${jpg.length} octets`);
    for (let i = 0; i < n; i++) console.log(`::notice title=Image ${nom} ${i + 1}/${n}::${b.slice(i * PLACE, (i + 1) * PLACE)}`);
}

async function essayer(serie) {
    const SDK = process.env.ANDROID_HOME;
    if (!serie?.startsWith('emulator-') || !SDK) throw new Error('un téléphone simulé (emulator-…) et ANDROID_HOME');
    const { _android } = await import('@playwright/test');
    const bin = path.join(SDK, 'platform-tools/adb');
    const adb = (...a) => {
        const r = spawnSync(bin, ['-s', serie, ...a], { encoding: 'utf8', timeout: 180000 });
        return `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
    };
    adb.bin = bin;
    adb.serie = serie;
    const { id, ...codes } = JSON.parse(readFileSync(path.join(SORTIE, 'versions.json'), 'utf8'));
    const poser = (v) => adb('install', '-r', path.join(SORTIE, `${v}.apk`));
    const numero = () => Number(/versionCode=(\d+)/.exec(adb('shell', 'dumpsys', 'package', id))?.[1]);
    const lancer = () => adb('shell', 'am', 'start', '-W', '-n', `${id}/.ui.MainActivity`);
    const appareil = async () => {
        const d = (await _android.devices({ omitDriverInstall: true })).find((x) => x.serial() === serie);
        if (!d) throw new Error('Playwright ne voit pas le téléphone simulé');
        return d;
    };
    const essai = async (titre, corps) => {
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
    };
    const vrai = (c, m) => {
        if (!c) throw new Error(m);
    };
    dire('notice', 'Mobile le téléphone simulé', [['Android', 'ro.build.version.release'], ['niveau', 'ro.build.version.sdk'], ['image', 'ro.build.fingerprint']].map(([n, p]) => `${n} ${adb('shell', 'getprop', p)}`).join('\n') + `\nmoteur de la page ${/versionName=([^\s]+)/.exec(adb('shell', 'dumpsys', 'package', 'com.google.android.webview'))?.[1] ?? 'inconnu'}\nécran ${adb('shell', 'wm', 'size')}`);

    // 1. la 1re ouverture, l'app telle que Hugo la reçoit : aucun réglage touché
    const pose = await essai('1re pose', () => {
        const r = poser('v1');
        vrai(/Success/.test(r), r);
        vrai(numero() === codes.v1, `numéro posé ${numero()}, attendu ${codes.v1}`);
        return `numéro ${codes.v1}`;
    });
    if (!pose) return 2;
    await essai('1re ouverture', async () => {
        const r = lancer();
        vrai(/Status: ok/.test(r), r);
        await attendre(12000);
        const devant = adb('shell', 'dumpsys', 'activity', 'activities').split('\n').find((l) => /topResumedActivity/.test(l)) ?? '';
        vrai(devant.includes(id), `devant : ${devant}`);
        return r.split('\n').filter((l) => /Time|State/.test(l)).join(' ; ');
    });
    await photo(adb, 'ouverture');

    // 2. le réglage qui ouvre la page à Playwright, écrit en root dans l'app finie
    await essai('réglage de l’essai', async () => {
        adb('root');
        adb('wait-for-device');
        await attendre(1500);
        adb('shell', 'am', 'force-stop', id);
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
        lancer();
        const d = await appareil();
        try {
            const page = await (await d.webView({ pkg: id }, { timeout: 40000 })).page();
            await page.waitForFunction(() => !document.getElementById('initial-splash'), null, { timeout: 60000 });
            return JSON.stringify(await page.evaluate(() => ({ adresse: location.href, titre: document.title, largeur: innerWidth, hauteur: innerHeight, points: devicePixelRatio, langue: navigator.language, identite: navigator.userAgent, texte: document.body.innerText.slice(0, 400) })), null, 1);
        } finally {
            await d.close();
        }
    });

    // 3. les quatre essais du modèle, tels qu'écrits dans le dossier de l'app
    const faux = path.join(APP, 'devserver/mock-provider.mjs');
    if (existsSync(faux)) spawnSync('bash', ['-c', `nohup node ${faux} --port 43331 > faux-fournisseur.txt 2>&1 &`]);
    await attendre(1500);
    for (const f of readdirSync(path.join(APP, 'tests')).filter((x) => /^android-.*\.mjs$/.test(x)).sort()) {
        adb('shell', 'am', 'force-stop', id);
        await attendre(500);
        await etape(f, `timeout 240 node ${APP}/tests/${f} ${serie}`, { vitale: false, dit: (s) => s.split('\n').filter((l) => /^PASS/.test(l)).join('\n') });
        if (tombes) await photo(adb, f.replace(/\.mjs$/, ''));
    }

    // 4. la mise à jour par-dessus garde tout ; la marche arrière est refusée ; l'ancien code sous un numéro plus haut passe (1.14)
    const lire = async (ecrire) => {
        lancer();
        const d = await appareil();
        try {
            const page = await (await d.webView({ pkg: id }, { timeout: 40000 })).page();
            await page.waitForFunction(() => !document.getElementById('initial-splash'), null, { timeout: 60000 });
            return await page.evaluate(async (e) => {
                const base = () => new Promise((ok, non) => {
                    const r = indexedDB.open('essai-mise-a-jour', 1);
                    r.onupgradeneeded = () => r.result.createObjectStore('t');
                    r.onsuccess = () => ok(r.result);
                    r.onerror = () => non(r.error);
                });
                const b = await base();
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
            }, ecrire ?? null);
        } finally {
            await d.close();
        }
    };
    let avant;
    await essai('mise à jour par-dessus (v2)', async () => {
        avant = await lire('gardé');
        vrai(avant.startsWith('gardé/gardé/'), `pas écrit : ${avant}`);
        // le temps que le moteur pose ses fichiers : la mise à jour tue l'app
        await attendre(6000);
        const r = poser('v2');
        vrai(/Success/.test(r), r);
        vrai(numero() === codes.v2, `numéro ${numero()}`);
        const apres = await lire();
        vrai(apres === avant, `avant ${avant}, après ${apres}`);
        return `${avant} gardé, numéro ${codes.v2}`;
    });
    await essai('marche arrière refusée (v1 sur v2)', () => {
        const r = poser('v1');
        vrai(/VERSION_DOWNGRADE/.test(r), `Android ne refuse pas : ${r}`);
        vrai(numero() === codes.v2, `numéro ${numero()}`);
        return r.split('\n').at(-1).slice(0, 300);
    });
    await essai('version ratée réparée (v3, l’ancien code, un numéro plus haut)', async () => {
        const r = poser('v3');
        vrai(/Success/.test(r), r);
        vrai(numero() === codes.v3, `numéro ${numero()}`);
        const apres = await lire();
        vrai(apres === avant, `avant ${avant}, après ${apres}`);
        return `${apres} gardé, numéro ${codes.v3}`;
    });
    return tombes ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    const [ordre, serie] = process.argv.slice(2);
    try {
        if (ordre === 'batir') process.exitCode = await batir();
        else if (ordre === 'essayer') process.exitCode = await essayer(serie);
        else throw new Error('usage : node aurora-mobile.mjs batir | essayer <emulator-…>');
    } catch (e) {
        dire('error', 'Mobile : PANNE', String(e.stack ?? e));
        process.exitCode = 2;
    }
    // un appareil Playwright encore ouvert tiendrait le programme
    process.exit();
}
