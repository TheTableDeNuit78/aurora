import type { APIRequestContext, TestInfo } from '@playwright/test';
import { closeElectronApp, expect } from './electron-test-fixtures';
import {
    ecrire,
    fermerLeGuide,
    GUIDE,
    IDLE,
    pause,
    preparer,
} from './f5-mesures.support';
import { compteurs } from './f5-trace.support';

// UNE MESURE JETABLE, jamais commitée (la 5, 25 déc. 2026) : quels nombres se
// tiennent d'un passage à l'autre et d'une machine de GitHub à l'autre, et
// lesquels voient une vraie lenteur. La règle, écrite avant :
// notes/fenetre-1-24dec/freins-2512/familles/f5.md, « L'essai à faire ».
const COMPTES = [
    'LayoutCount',
    'RecalcStyleCount',
    'Nodes',
    'LayoutDuration',
    'RecalcStyleDuration',
    'ScriptDuration',
    'V8CompileDuration',
    'TaskDuration',
    'ThreadTime',
    'ProcessTime',
];
const LENTEURS = ['rien', '30 mises en page forcées', '30 ms de calcul'];
const PASSAGES = 10;

interface Demande {
    sur: string;
    rang: number;
    guide: boolean;
    lenteur: number;
    duree: number;
}

/** Un clic, puis `duree` ms ; rien dans la page ne demande une taille. */
function geste({
    sur,
    rang,
    guide,
    lenteur,
    duree,
}: Demande): Promise<number> {
    const cible = document.querySelectorAll<HTMLElement>(sur)[rang];
    const liste = document.querySelector<HTMLElement>(
        'app-live-stream-layout .sidebar'
    );
    const video = () =>
        document.querySelector<HTMLVideoElement>('app-web-player-view video');
    const ancienne = video();
    const source = ancienne?.currentSrc;
    const pret = () => {
        if (guide) return !!document.querySelector('.epg-guide-row__block');
        const v = video();
        return (
            !!v &&
            (v !== ancienne || v.currentSrc !== source) &&
            v.readyState >= 2 &&
            v.currentTime > 0
        );
    };
    return new Promise((fini) => {
        requestAnimationFrame(() => {
            const debut = performance.now();
            let vu = -1;
            cible.click();
            if (lenteur === 1 && liste) {
                let somme = 0;
                for (let i = 1; i <= 30; i++) {
                    liste.style.paddingTop = `${i % 2}px`;
                    somme += liste.offsetHeight;
                }
                liste.style.paddingTop = '';
                liste.dataset['f5'] = `${somme}`;
            }
            if (lenteur === 2) while (performance.now() - debut < 30);
            const image = () => {
                const t = performance.now() - debut;
                if (vu < 0 && pret()) vu = t;
                if (t < duree) requestAnimationFrame(image);
                else fini(vu);
            };
            requestAnimationFrame(image);
        });
    });
}

export async function compterLesGestes(
    dataDir: string,
    request: APIRequestContext,
    info: TestInfo
): Promise<void> {
    const { app, page, serveur } = await preparer(dataDir, request);
    const lignes: string[] = [];
    try {
        const cdp = await app.electronApp.context().newCDPSession(page);
        await cdp.send('Performance.enable');
        const programmes = () =>
            app.electronApp.evaluate(({ app: a }) => {
                const s: Record<string, number> = {};
                for (const { type, cpu } of a.getAppMetrics())
                    s[`processeur ${type}`] =
                        (s[`processeur ${type}`] ?? 0) +
                        (cpu.cumulativeCPUUsage ?? 0);
                return s;
            });
        for (const guide of [true, false]) {
            const par = LENTEURS.map((): Record<string, number>[] => []);
            for (let i = 0; i <= PASSAGES; i++)
                for (const k of [0, 1, 2]) {
                    const lenteur = (k + i) % 3;
                    await pause(1500);
                    const cpuAvant = await programmes();
                    const avant = await compteurs(cdp);
                    const horloge = await page.evaluate(geste, {
                        sur: guide ? GUIDE : IDLE,
                        rang: guide ? 0 : 1,
                        guide,
                        lenteur,
                        duree: guide ? 1200 : 1800,
                    });
                    const apres = await compteurs(cdp);
                    const cpu = await programmes();
                    if (guide) await fermerLeGuide(page);
                    // Le premier tour chauffe.
                    if (!i) continue;
                    const r: Record<string, number> = { horloge };
                    for (const n of COMPTES)
                        r[n] =
                            (apres[n] - avant[n]) *
                            (/Duration|Time/.test(n) ? 1000 : 1);
                    for (const n of Object.keys(cpu))
                        r[n] = (cpu[n] - (cpuAvant[n] ?? 0)) * 1000;
                    par[lenteur].push(r);
                }
            for (const [v, l] of par.entries()) {
                lignes.push(
                    `=== ${guide ? 'OUVRIR LE GUIDE TV' : 'CHANGER DE CHAÎNE'} ; ${LENTEURS[v]}`
                );
                for (const n of Object.keys(l[0]))
                    lignes.push(
                        `${n} : ${l
                            .map((r) =>
                                /Count|Nodes/.test(n)
                                    ? `${r[n]}`
                                    : (r[n] ?? 0).toFixed(1)
                            )
                            .join(' ')}`
                    );
            }
        }
        expect(lignes.length).toBeGreaterThan(60);
    } finally {
        console.log(lignes.join('\n'));
        await ecrire(info.outputPath('comptes.png'), lignes);
        await closeElectronApp(app);
        serveur.fermer();
    }
}
