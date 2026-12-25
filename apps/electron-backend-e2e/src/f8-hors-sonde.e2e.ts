// THROWAWAY (window 8, 25 Dec 2026), never on master. The night's own probe
// (tools/aurora-speed/measure.cjs, MESURE_HORS_ACCUEIL=1), its preparation and
// its reading taken from the file, played in the app: as it is; with the read by
// numbers counted as a change again (before aaf948b988); and that slow app read
// by the probe of before. Nothing is judged here: the rule is in faire.cjs.
import type { Page } from '@playwright/test';
import { cpSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { announce, makeProfile, servePortal } from './ab-gestes';
import {
    closeElectronAppAndConfirmExit,
    launchElectronApp,
    resetMockServers,
    test,
    workspaceRoot,
} from './electron-test-fixtures';

const FACONS = {
    corrigee: { sansNumero: false, vieille: false },
    'sans-numero': { sansNumero: true, vieille: false },
    vieille: { sansNumero: true, vieille: true },
} as const;
type Nom = keyof typeof FACONS;
const NOMS = Object.keys(FACONS) as Nom[];
const TOURS = 8;
const LE_MOINS = 5;
const FIN_MS = 14 * 60_000;
const CARD = [
    '--ignore-gpu-blocklist',
    '--enable-gpu-rasterization',
    '--use-angle=d3d11-warp',
];
const pause = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

interface Prepare {
    avant: number;
    apres: number;
    apresLecture?: number;
}
type Preparer = (page: Page) => Promise<Prepare>;

/** The probe's own functions, cut out of the file the night plays. */
function sonde() {
    const lu = (nom: string) =>
        readFileSync(
            join(workspaceRoot, 'tools/aurora-speed', nom),
            'utf8'
        ).replaceAll('\r\n', '\n');
    const morceau = (texte: string, re: RegExp, quoi: string) => {
        const vu = re.exec(texte);
        if (!vu) throw new Error(`the probe has changed: ${quoi}`);
        return vu;
    };
    const texte = lu('measure.cjs');
    const [vue] = morceau(
        texte,
        /^function etapeDansLaPage\([\s\S]*?^\}\n/m,
        'etapeDansLaPage'
    );
    const [neuve] = morceau(
        texte,
        /^async function changerLeCatalogueHorsAccueil\(page\) \{[\s\S]*?^\}\n/m,
        'changerLeCatalogueHorsAccueil'
    );
    const [, avance] = morceau(texte, /^const AVANCE_MS = (\d+);$/m, 'AVANCE');
    const [, contenu] = morceau(
        lu('measure-pages.cjs'),
        /^ {4}favoris: \{[\s\S]*?contenu: '([^']+)'/m,
        'ECRANS.favoris'
    );
    const vieille = neuve.replace(
        /^ {4}\/\/ La lecture par numéros[\s\S]*?^ {4}await pause\(1000\);\n/m,
        ''
    );
    if (
        !neuve.includes('dbGetContentByXtreamIds') ||
        vieille.includes('dbGetContentByXtreamIds')
    )
        throw new Error('the probe has changed: its read by numbers');
    const faire = (source: string) =>
        new Function(
            'pause',
            'ECRANS',
            'AVANCE_MS',
            `${source}return changerLeCatalogueHorsAccueil;`
        )(pause, { favoris: { contenu } }, Number(avance)) as Preparer;
    return { vue, neuve: faire(neuve), vieille: faire(vieille) };
}

test('@electron @xtream the night’s probe sees Series read again after an update', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(17 * 60_000);
    const debut = Date.now();
    const { vue, neuve, vieille } = sonde();
    const profil = join(dataDir, 'profil');
    const modele = join(dataDir, 'modele');
    const lignes = new Map(NOMS.map((nom) => [nom, [] as string[]]));
    const faits: string[] = [];
    const rates: string[] = [];
    const { origin, server } = await servePortal();
    const copier = (de: string, a: string) => {
        rmSync(a, {
            force: true,
            maxRetries: 40,
            recursive: true,
            retryDelay: 250,
        });
        cpSync(de, a, { recursive: true });
    };
    const mesurer = async (nom: Nom) => {
        const facon = FACONS[nom];
        const app = await launchElectronApp(profil, {
            args: CARD,
            env: { F8_SANS_NUMERO: facon.sansNumero ? '1' : '0' },
        });
        const page = app.mainWindow;
        try {
            await page.emulateMedia({ reducedMotion: 'reduce' });
            await pause(2000);
            const p = await (facon.vieille ? vieille : neuve)(page);
            const lu = (await page.evaluate(
                `(${vue})(${JSON.stringify({ ecran: 'series', cible: '/series$' })})`
            )) as { contenu: number | null; erreur?: string };
            if (lu.erreur || lu.contenu === null)
                throw new Error(lu.erreur ?? 'Series never came');
            return [lu.contenu, p.avant, p.apres, p.apresLecture ?? '-'];
        } finally {
            await closeElectronAppAndConfirmExit(app);
        }
    };
    try {
        await resetMockServers(request, ['xtream']);
        faits.push(
            await makeProfile(
                profil,
                { compte: 'performance', etapes: [] },
                origin
            )
        );
        // Two launches first: the page's code compiled once, kept by all.
        await mesurer('corrigee');
        await mesurer('corrigee');
        copier(profil, modele);
        let plusLong = 0;
        for (
            let tour = 0;
            tour < TOURS && Date.now() - debut + plusLong < FIN_MS;
            tour++
        ) {
            const la = Date.now();
            for (const nom of NOMS.map(
                (_, n) => NOMS[(n + tour) % NOMS.length]
            ))
                try {
                    copier(modele, profil);
                    lignes
                        .get(nom)
                        ?.push([tour, ...(await mesurer(nom))].join('|'));
                } catch (erreur) {
                    rates.push(
                        `${tour} ${nom} : ${(erreur as Error).message.slice(0, 160)}`
                    );
                }
            plusLong = Math.max(plusLong, Date.now() - la);
        }
        faits.push(`fini à ${Math.round((Date.now() - debut) / 1000)} s`);
        const moins = Math.min(...[...lignes.values()].map((l) => l.length));
        if (moins < LE_MOINS) throw new Error(`${moins} times read at least`);
    } finally {
        for (const [nom, l] of lignes)
            announce(`SONDE ${nom}`, l.join('\n') || 'rien');
        announce(
            'SONDE machine',
            [...faits, `rates : ${rates.join(' ; ') || 'aucun'}`].join('\n')
        );
        server.closeAllConnections();
        server.close();
    }
});
