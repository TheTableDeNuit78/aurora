// THROWAWAY (window 8, 26 Dec 2026), never on master: where the time goes when the phone's server
// starts, and what V8's code cache would give back (5-REGLAGES-DEMARRER-SERVEUR-314MS-F8).
import {
    existsSync,
    mkdirSync,
    readdirSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type { ElectronApplication } from '@playwright/test';
import {
    closeElectronApp,
    expect,
    launchElectronApp,
    test,
} from './electron-test-fixtures';
import { ecrire, milieu } from './f8-mesures.support';

const TOURS = 13;
const DEPARTS = 6;
/**
 * Le plancher ; l'app d'aujourd'hui ; le cache par la variable de Node ; le cache ouvert par une petite entrée, comme
 * `main.entry.ts` ; le code gardé APRÈS « prêt », avec les fonctions compilées pendant le démarrage (`vm.Script`).
 */
const FACONS = ['vide', 'tel quel', 'variable', 'entree', 'apres'] as const;
type Facon = (typeof FACONS)[number];

interface Heures {
    debut: number;
    lire?: number;
    sqlite?: [number, number];
    lu?: number;
    ecoute?: number;
    pret: number;
}
interface Depart {
    rate?: string;
    recu?: number;
    heures?: Heures;
    cache?: string;
    garde?: number;
    arret?: number;
}

/** Le processus lancé à la place du serveur : il note ses heures, puis charge le vrai `main.cjs`. */
const ENVELOPPE = `'use strict';
const h = () => performance.timeOrigin + performance.now();
const heures = { debut: h() };
const port = process.parentPort;
const facon = process.env.F8_FACON;
const dire = port.postMessage.bind(port);
if (facon === 'vide') {
    port.on('message', () => process.exit(0));
    heures.pret = h();
    dire({ ready: true, heures, cache: '' });
    dire({ garde: 0 });
} else {
    const Module = require('node:module');
    const net = require('node:net');
    let cache = '';
    let garder = () => {
        if (process.env.F8_GARDER && Module.flushCompileCache) Module.flushCompileCache();
    };
    const chargerApres = (fichier, dossier) => {
        const fs = require('node:fs');
        const path = require('node:path');
        const vm = require('node:vm');
        const garde = path.join(dossier, 'serveur.blob');
        const texte = Module.wrap(fs.readFileSync(fichier, 'utf8'));
        const cachedData = fs.existsSync(garde) ? fs.readFileSync(garde) : undefined;
        const script = new vm.Script(texte, {
            filename: fichier,
            cachedData,
            importModuleDynamically: vm.constants && vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
        });
        const pris = cachedData && !script.cachedDataRejected;
        cache = 'le code gardé ' + (pris ? 'pris' : cachedData ? 'REFUSÉ' : 'absent');
        garder = () => {
            if (pris) return;
            fs.mkdirSync(dossier, { recursive: true });
            fs.writeFileSync(garde, script.createCachedData());
        };
        const la = new Module(fichier, null);
        la.filename = fichier;
        la.paths = Module._nodeModulePaths(path.dirname(fichier));
        script
            .runInThisContext()
            .call(la.exports, la.exports, Module.createRequire(fichier), la, fichier, path.dirname(fichier));
    };
    if (facon === 'entree') {
        const r = Module.enableCompileCache(process.env.F8_CACHE);
        cache = 'statut ' + r.status + (r.message ? ' ' + r.message : '') + ', ';
    }
    if (facon !== 'apres')
        cache += 'dossier ' + (Module.getCompileCacheDir ? Module.getCompileCacheDir() : 'inconnu');
    const charger = Module._load;
    Module._load = function (nom, ...reste) {
        if (nom !== 'better-sqlite3') return charger.call(this, nom, ...reste);
        const avant = h();
        const quoi = charger.call(this, nom, ...reste);
        heures.sqlite ??= [avant, h()];
        return quoi;
    };
    const ecouter = net.Server.prototype.listen;
    net.Server.prototype.listen = function (...args) {
        heures.ecoute ??= h();
        return ecouter.apply(this, args);
    };
    port.postMessage = (message) => {
        if (!message || !message.ready) return dire(message);
        heures.pret = h();
        dire({ ready: true, heures, cache });
        setImmediate(() => {
            const avant = h();
            garder();
            dire({ garde: h() - avant });
        });
    };
    heures.lire = h();
    if (facon === 'apres') chargerApres(process.env.F8_SERVEUR, process.env.F8_CACHE);
    else require(process.env.F8_SERVEUR);
    heures.lu = h();
}
`;

function demarrer(
    electronApp: ElectronApplication,
    facon: Facon,
    enveloppe: string,
    donnees: string,
    cache: string
): Promise<Depart> {
    return electronApp.evaluate(
        async ({ app, utilityProcess }, a) => {
            const { join } = process.getBuiltinModule('path');
            const h = () => performance.timeOrigin + performance.now();
            const env: Record<string, string | undefined> = {
                ...process.env,
                IPTVNATOR_STORAGE: 'server',
                IPTVNATOR_DATA_DIR: a.donnees,
                IPTVNATOR_E2E_DATA_DIR: '',
                IPTVNATOR_ACCESS_TOKEN: '123456',
                IPTVNATOR_HOSTED_ASSETS: join(
                    app.getAppPath(),
                    '../hosted-pwa/browser'
                ),
                IPTVNATOR_HOSTED_LAN: '',
                PORT: '0',
                F8_FACON: a.facon,
                F8_SERVEUR: join(app.getAppPath(), '../web-backend/main.cjs'),
                F8_CACHE: a.cache,
                F8_GARDER: a.cache ? '1' : '',
            };
            delete env['NODE_COMPILE_CACHE'];
            if (a.facon === 'variable') env['NODE_COMPILE_CACHE'] = a.cache;
            const clic = h();
            const enfant = utilityProcess.fork(a.enveloppe, [], {
                env,
                stdio: 'ignore',
                serviceName: 'F8 server steps',
            });
            const sorti = new Promise<string>((resolve) =>
                enfant.once('exit', (code) => resolve(`sorti, code ${code}`))
            );
            const rendu = await Promise.race([
                new Promise<Depart>((resolve) => {
                    let pret: Depart = {};
                    enfant.on('message', (message) => {
                        if ('error' in message)
                            resolve({ rate: `erreur ${message.error}` });
                        else if ('ready' in message)
                            pret = {
                                recu: h() - clic,
                                heures: message.heures,
                                cache: message.cache,
                            };
                        else if ('garde' in message)
                            resolve({ ...pret, garde: message.garde });
                    });
                }),
                sorti.then((rate): Depart => ({ rate })),
                new Promise<Depart>((resolve) =>
                    setTimeout(
                        () => resolve({ rate: 'pas prêt en 20 s' }),
                        20_000
                    )
                ),
            ]);
            // Chaque heure compte depuis le clic.
            const heures = (rendu.heures ?? {}) as unknown as Record<
                string,
                number | number[]
            >;
            for (const nom of Object.keys(heures)) {
                const heure = heures[nom];
                heures[nom] = Array.isArray(heure)
                    ? heure.map((x) => x - clic)
                    : heure - clic;
            }
            const arret = h();
            enfant.postMessage('stop');
            const net = await Promise.race([
                sorti.then(() => true),
                new Promise<boolean>((resolve) =>
                    setTimeout(() => resolve(false), 8_000)
                ),
            ]);
            if (!net) enfant.kill();
            return {
                ...rendu,
                arret: h() - arret,
                ...(net ? {} : { rate: rendu.rate ?? 'pas arrêté en 8 s' }),
            };
        },
        { facon, enveloppe, donnees, cache }
    );
}

/** Le vrai geste, sans la page : l'app démarre son serveur, puis l'arrête. */
async function parLApp(
    dossier: string,
    env: Record<string, string>
): Promise<number[]> {
    mkdirSync(dossier, { recursive: true });
    const bureau = await launchElectronApp(dossier, { env });
    const temps: number[] = [];
    try {
        for (let n = 0; n < DEPARTS; n++)
            temps.push(
                await bureau.mainWindow.evaluate(async () => {
                    const { electron } = window as unknown as {
                        electron: {
                            hostedServerControl(
                                commande: unknown
                            ): Promise<{ state: string }>;
                        };
                    };
                    const avant = performance.now();
                    const { state } = await electron.hostedServerControl({
                        start: true,
                    });
                    const ms = performance.now() - avant;
                    await electron.hostedServerControl('stop');
                    return state === 'running' ? ms : -1;
                })
            );
    } finally {
        await closeElectronApp(bureau);
    }
    return temps;
}

function contenu(dossier: string): string {
    if (!existsSync(dossier)) return 'aucun dossier';
    const fichiers = readdirSync(dossier, { recursive: true })
        .map((f) => join(dossier, String(f)))
        .filter((f) => statSync(f).isFile())
        .map((f) => statSync(f).size)
        .sort((a, b) => b - a);
    const total = fichiers.reduce((somme, taille) => somme + taille, 0);
    return `${fichiers.length} fichier(s), ${total} octets, les plus gros ${fichiers.slice(0, 4).join(' ')}`;
}

const rond = (x: number) => x.toFixed(1).replace(/\.0$/, '');
const dit = (l: number[]) =>
    l.length
        ? `${rond(milieu(l))} (${rond(Math.min(...l))} à ${rond(Math.max(...l))})`
        : 'aucun';

export async function jouer(dataDir: string): Promise<void> {
    test.setTimeout(12 * 60_000);
    const enveloppe = test.info().outputPath('enveloppe.cjs');
    writeFileSync(enveloppe, ENVELOPPE);
    const lignes: string[] = [];
    const departs = new Map<Facon, Depart[]>(FACONS.map((f) => [f, []]));
    const cache = (f: Facon) =>
        f === 'vide' || f === 'tel quel' ? '' : join(dataDir, `cache-${f}`);

    mkdirSync(join(dataDir, 'banc'), { recursive: true });
    const bureau = await launchElectronApp(join(dataDir, 'banc'));
    try {
        for (let tour = 0; tour < TOURS; tour++)
            for (let n = 0; n < FACONS.length; n++) {
                const facon = FACONS[(tour + n) % FACONS.length];
                departs
                    .get(facon)!
                    .push(
                        await demarrer(
                            bureau.electronApp,
                            facon,
                            enveloppe,
                            join(dataDir, 'serveur'),
                            cache(facon)
                        )
                    );
            }
    } finally {
        await closeElectronApp(bureau);
    }

    const totaux = new Map<Facon, number>();
    let rates = 0;
    for (const [facon, tous] of departs) {
        // Le premier tour prépare : la base neuve, le cache encore vide.
        const l = tous.slice(1);
        const bons = l.filter((d) => !d.rate && d.recu && d.heures);
        rates += tous.filter((d) => d.rate).length;
        const part = (lire: (h: Heures) => number | undefined) =>
            dit(
                bons
                    .map((d) => lire(d.heures!))
                    .filter((x): x is number => x !== undefined)
            );
        totaux.set(facon, milieu(bons.map((d) => d.recu!)) ?? NaN);
        lignes.push(
            `${facon} : du lancement à « prêt » ${dit(bons.map((d) => d.recu!))} ms, ${bons.length} bons sur ${l.length}`,
            `   le processus ${part((h) => h.debut)}`,
            `   le code lu ${part((h) => (h.lu && h.lire ? h.lu - h.lire : undefined))}, dont better-sqlite3 ${part((h) => (h.sqlite ? h.sqlite[1] - h.sqlite[0] : undefined))}`,
            `   du code lu à l'écoute ${part((h) => (h.ecoute && h.lu ? h.ecoute - h.lu : undefined))}`,
            `   l'écoute ${part((h) => (h.ecoute ? h.pret - h.ecoute : undefined))}`,
            `   garder le code ${dit(bons.map((d) => d.garde ?? 0))} ; l'arrêt ${dit(bons.map((d) => d.arret ?? 0))}`,
            `   chaque tour : ${tous.map((d) => (d.rate ? `RATÉ (${d.rate})` : rond(d.recu!))).join(' ')}`,
            `   le cache : ${bons.at(-1)?.cache || 'aucun'}${cache(facon) ? ` ; ${contenu(cache(facon))}` : ''}`
        );
    }
    const quel = totaux.get('tel quel')!;
    lignes.push(
        `LA RÈGLE (20 ms de gagnées au milieu, aucun démarrage raté) : la variable ${rond(quel - totaux.get('variable')!)} ms, l'entrée ${rond(quel - totaux.get('entree')!)} ms, gardé après ${rond(quel - totaux.get('apres')!)} ms, ${rates} raté(s)`
    );

    // Deux fois chacune, en croix : le 2e lancement « avec » trouve le code gardé par le 1er.
    const variable = { NODE_COMPILE_CACHE: join(dataDir, 'cache-app') };
    for (const [nom, env] of [
        ['sans, 1', {}],
        ['avec, 1', variable],
        ['avec, 2', variable],
        ['sans, 2', {}],
    ] as [string, Record<string, string>][]) {
        const temps = await parLApp(
            join(dataDir, `app-${nom.slice(0, 4)}`),
            env
        );
        lignes.push(
            `par l'app, ${nom} : la 1re fois ${rond(temps[0])}, ensuite ${dit(temps.slice(1))} ms ; ${temps.map(rond).join(' ')}`
        );
        if (temps.some((x) => x < 0)) rates += 1;
    }
    lignes.push(`le cache de l'app : ${contenu(join(dataDir, 'cache-app'))}`);

    console.log(lignes.join('\n'));
    await ecrire(test.info().outputPath('serveur.png'), lignes);
    expect(rates, 'aucun démarrage raté').toBe(0);
}
