// THROWAWAY (window 8, 25 Dec 2026), never on master. Series opened after an
// update of the catalog heard on Favourites: as it is, then without each of the
// two corrections (a069718e0e, aaf948b988), then from Home, nothing changed.
// One app, two switches, one launch per time. Nothing is judged here: the rule
// is in faire.cjs, juger.cjs reads the lines.
import type { APIRequestContext, Page } from '@playwright/test';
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

interface Facon {
    readonly majSurFavoris: boolean;
    readonly sansHors: boolean;
    readonly sansNumero: boolean;
}
const FACONS: Readonly<Record<string, Facon>> = {
    accueil: { majSurFavoris: false, sansHors: false, sansNumero: false },
    corrigee: { majSurFavoris: true, sansHors: false, sansNumero: false },
    'sans-hors': { majSurFavoris: true, sansHors: true, sansNumero: false },
    'sans-numero': { majSurFavoris: true, sansHors: false, sansNumero: true },
};
const NOMS = Object.keys(FACONS);
const TOURS = 12;
const LE_MOINS = 8;
const FIN_MS = 17 * 60_000;
const CARD = [
    '--ignore-gpu-blocklist',
    '--enable-gpu-rasterization',
    '--use-angle=d3d11-warp',
];
const pause = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

interface Lu {
    contenu: number | null;
    apresImage?: number;
    complet: number | null;
    erreur?: string;
}

/** The PC's own probe of a screen, as the night's judge plays it. */
function sonde(): string {
    const texte = readFileSync(
        join(workspaceRoot, 'tools/aurora-speed/measure.cjs'),
        'utf8'
    ).replaceAll('\r\n', '\n');
    const vue = /^function etapeDansLaPage\([\s\S]*?^\}\n/m.exec(texte)?.[0];
    if (!vue) throw new Error('measure.cjs: its probe has changed');
    return vue;
}

/** How many times the three lists were read ahead (or found still true). */
const avances = (page: Page) =>
    page.evaluate(() => performance.getEntriesByName('f8-avance').length);
const attendreAvance = (page: Page, combien: number) =>
    page.waitForFunction(
        (n) => performance.getEntriesByName('f8-avance').length >= n,
        combien,
        { timeout: 40_000 }
    );

async function mesurer(
    profil: string,
    facon: Facon,
    vue: string
): Promise<{ lu: Lu; dit: string }> {
    const app = await launchElectronApp(profil, {
        args: CARD,
        env: { F8_SANS_NUMERO: facon.sansNumero ? '1' : '0' },
    });
    const page = app.mainWindow;
    try {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.evaluate(
            (on) => Object.assign(globalThis, { __f8sansHors: on }),
            facon.sansHors
        );
        // Home reads the three lists ahead: what the update makes stale.
        await attendreAvance(page, 1);
        await pause(2000);
        let dit = 'rien ne change';
        if (facon.majSurFavoris) {
            await page
                .locator('[data-test-id="bar-tab-favorites"]')
                .evaluate((onglet) => (onglet as HTMLElement).click());
            await page
                .locator('.fav-family__title, .fav-empty__title')
                .first()
                .waitFor({ state: 'visible', timeout: 15_000 });
            await pause(3000);
            const lues = await avances(page);
            const numero = await page.evaluate(async () => {
                const app = window.electron as Required<
                    typeof window.electron
                >;
                const avant = await app.dbGetCatalogRevision();
                await app.dbSetAppState(
                    'aurora-mesure-hors-accueil',
                    String(Date.now())
                );
                const apres = await app.dbGetCatalogRevision();
                window.dispatchEvent(
                    new CustomEvent('aurora-xtream-catalog-changed')
                );
                return { avant, apres };
            });
            if (!(Number(numero.apres) > Number(numero.avant)))
                throw new Error(`the number stayed: ${JSON.stringify(numero)}`);
            if (!facon.sansHors) await attendreAvance(page, lues + 1);
            await pause(4000);
            if (facon.sansHors && (await avances(page)) !== lues)
                throw new Error('read ahead away from Home, switched off');
            // « X nouveaux films » and Nouveautés read their titles by number.
            const monte = await page.evaluate(async () => {
                const app = window.electron as Required<
                    typeof window.electron
                >;
                const avant = await app.dbGetCatalogRevision();
                await app.dbGetContentByXtreamIds(
                    [1, 2, 3],
                    'f8-nobody',
                    'movie'
                );
                const apres = await app.dbGetCatalogRevision();
                return Number(apres) > Number(avant);
            });
            if (monte !== facon.sansNumero)
                throw new Error(`the number after a read: ${monte}`);
            await pause(1000);
            dit = `lue ${lues} fois avant, ${await avances(page)} après`;
        }
        const lu = (await page.evaluate(
            `(${vue})(${JSON.stringify({ ecran: 'series', cible: '/series$' })})`
        )) as Lu;
        if (lu.erreur || lu.contenu === null)
            throw new Error(lu.erreur ?? 'Series never came');
        return { lu, dit };
    } finally {
        await closeElectronAppAndConfirmExit(app);
    }
}

export async function jouer(
    machine: number,
    dataDir: string,
    request: APIRequestContext
): Promise<void> {
    test.setTimeout(19 * 60_000);
    const debut = Date.now();
    const secondes = () => Math.round((Date.now() - debut) / 1000);
    const profil = join(dataDir, 'profil');
    const modele = join(dataDir, 'modele');
    const vue = sonde();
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
        for (const nom of ['accueil', 'corrigee'])
            faits.push(
                `${nom}, à chaud : ${(await mesurer(profil, FACONS[nom], vue)).dit}`
            );
        copier(profil, modele);
        faits.push(`prêt à ${secondes()} s`);
        let plusLong = 0;
        for (
            let tour = 0;
            tour < TOURS && Date.now() - debut + plusLong < FIN_MS;
            tour++
        ) {
            const la = Date.now();
            for (const nom of NOMS.map(
                (_, n) => NOMS[(n + tour + machine) % NOMS.length]
            ))
                try {
                    copier(modele, profil);
                    const { lu, dit } = await mesurer(profil, FACONS[nom], vue);
                    lignes
                        .get(nom)
                        ?.push(
                            [
                                tour,
                                lu.contenu,
                                lu.apresImage ?? '-',
                                lu.complet ?? '-',
                            ].join('|')
                        );
                    if (tour === 0) faits.push(`${nom} : ${dit}`);
                } catch (erreur) {
                    rates.push(
                        `${tour} ${nom} : ${(erreur as Error).message.slice(0, 160)}`
                    );
                }
            plusLong = Math.max(plusLong, Date.now() - la);
        }
        faits.push(`fini à ${secondes()} s`);
        const moins = Math.min(...[...lignes.values()].map((l) => l.length));
        if (moins < LE_MOINS) throw new Error(`${moins} times read at least`);
    } finally {
        for (const [nom, l] of lignes)
            announce(`HORS ${machine} ${nom}`, l.join('\n') || 'rien');
        announce(
            `HORS ${machine} machine`,
            [...faits, `rates : ${rates.join(' ; ') || 'aucun'}`].join('\n')
        );
        server.closeAllConnections();
        server.close();
    }
}
