import { writeFileSync } from 'node:fs';
import type { CDPSession, Page } from '@playwright/test';
import { closePlayingDetail } from './dashboard-e2e-flows';
import {
    addXtreamPortal,
    closeElectronApp,
    launchElectronApp,
    openAddPlaylistDialog,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    routePlayableStreams,
    startAndConfirmPlayback,
} from './playable-stream-fixture';

// UNE MESURE JETABLE, jamais commitée (la 4, 24 déc. 2026) : ce que l'app garde
// des pages quittées. La sonde de la 3 (serie-5/accumule), dans l'app de
// l'essai. Chaque écran s'ouvre et se quitte CHAUFFE fois, on compte, puis
// TOURS fois de plus, on recompte.
const CHAUFFE = 3;
const TOURS = 6;
const T = (id: string) => `[data-test-id="${id}"]`;
const onglet = (cle: string) => T(`bar-tab-${cle}`);
const CARTE = 'app-grid-list mat-card:not(.grid-card--tile)';
const FICHE = 'app-content-hero .details__title';
const MENU = '.mat-mdc-menu-panel';
const CHAMP = '#workspace-shell-search-input';

type Compte = Record<string, number>;
interface Releve {
    noeuds: number;
    ecoutes: number;
    memoire: number;
    pieces: Compte;
    autres: Compte;
}
type Pas = (page: Page) => Promise<void>;

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

const vers =
    (cible: string, jusqua: string): Pas =>
    async (page) => {
        const bouton = page.locator(cible).filter({ visible: true });
        if ((await bouton.count()) === 0) {
            await page.locator(T('rail-more')).click({ timeout: 5_000 });
            await page
                .locator(cible.replace('bar-tab-', 'rail-more-tab-'))
                .first()
                .click({ timeout: 5_000 });
        } else {
            await bouton.first().click({ timeout: 10_000 });
        }
        await page
            .locator(jusqua)
            .filter({ visible: true })
            .first()
            .waitFor({ timeout: 15_000 });
        await pause(250);
    };
const touche =
    (nom: string, parti: string): Pas =>
    async (page) => {
        await page.keyboard.press(nom);
        await page
            .locator(parti)
            .first()
            .waitFor({ state: 'hidden', timeout: 10_000 });
        await pause(250);
    };
const ACCUEIL = vers(T('bar-brand'), '.rails-page');
const temoin =
    (fuit: boolean): Pas =>
    async (page) => {
        await page.evaluate((garde) => {
            const e = document.body.appendChild(
                document.createElement('app-temoin-accumule')
            );
            e.remove();
            const g = globalThis as unknown as { __temoin?: Element[] };
            if (garde) (g.__temoin ??= []).push(e);
        }, fuit);
    };

const sansVideo = async (page: Page) => {
    await page.waitForFunction(() => !document.querySelector('video'), null, {
        timeout: 10_000,
    });
    await pause(400);
};
const ouvrirUneChaine: Pas = (page) =>
    startAndConfirmPlayback(
        page,
        () =>
            page
                .locator('.channel-tile-name')
                .filter({ visible: true })
                .first()
                .click({ timeout: 10_000 }),
        1
    );
/** Un pas en arrière dans Direct : la chaîne s'arrête, les tuiles reviennent. */
const quitterLaChaine: Pas = async (page) => {
    await page.keyboard.press('Alt+ArrowLeft');
    await sansVideo(page);
    await page
        .locator('.channel-tile-name')
        .filter({ visible: true })
        .first()
        .waitFor({ timeout: 15_000 });
};

/** Son bouton l'ouvre et le ferme ; il attend qu'une chaîne joue. */
const leGuide =
    (ouvert: boolean): Pas =>
    async (page) => {
        await page.locator(T('xtream-epg-guide')).click({ timeout: 15_000 });
        await page
            .locator('app-epg-guide')
            .first()
            .waitFor({
                state: ouvert ? 'visible' : 'detached',
                timeout: 15_000,
            });
        await pause(400);
    };

const BOUCLES: Record<string, { avant?: Pas[]; pas: Pas[] }> = {
    'temoin-propre': { pas: [temoin(false)] },
    'temoin-fuite': { pas: [temoin(true)] },
    reglages: {
        pas: [vers(T('bar-settings'), T('settings-page-header')), ACCUEIL],
    },
    historique: {
        pas: [
            vers(onglet('history'), '.hist-day .hist-row, .hist-empty__title'),
            ACCUEIL,
        ],
    },
    favoris: {
        pas: [
            vers(onglet('favorites'), '.fav-family__title, .fav-empty__title'),
            ACCUEIL,
        ],
    },
    telechargements: {
        pas: [vers(onglet('downloads'), T('downloads-tabs')), ACCUEIL],
    },
    comptes: {
        pas: [
            vers(
                onglet('accounts'),
                `${T('account-poster')} .poster__name, app-source-row`
            ),
            ACCUEIL,
        ],
    },
    films: { pas: [vers(onglet('movies'), CARTE), ACCUEIL] },
    series: { pas: [vers(onglet('series'), CARTE), ACCUEIL] },
    direct: { pas: [vers(onglet('live'), '.channel-tile-name'), ACCUEIL] },
    guide: {
        avant: [vers(onglet('live'), '.channel-tile-name')],
        pas: [ouvrirUneChaine, leGuide(true), leGuide(false), quitterLaChaine],
    },
    recherche: {
        pas: [
            async (page) => {
                const champ = page.locator(CHAMP);
                await champ.focus();
                await champ.fill('harbor');
                await champ.press('Enter');
                await page
                    .locator('app-search-layout .content-card')
                    .first()
                    .waitFor({ timeout: 15_000 });
                await champ.fill('');
                await pause(250);
            },
            ACCUEIL,
        ],
    },
    'fiche-film': {
        avant: [vers(onglet('movies'), CARTE)],
        pas: [vers(CARTE, FICHE), touche('Escape', FICHE)],
    },
    'fiche-serie': {
        avant: [vers(onglet('series'), CARTE)],
        pas: [vers(CARTE, FICHE), touche('Escape', FICHE)],
    },
    menu: {
        avant: [vers(onglet('movies'), CARTE)],
        pas: [
            async (page) => {
                await page
                    .locator(CARTE)
                    .first()
                    .click({ button: 'right', timeout: 10_000 });
                await page.locator(MENU).first().waitFor({ timeout: 10_000 });
                await pause(250);
            },
            touche('Escape', MENU),
        ],
    },
    'ajouter-un-compte': {
        pas: [
            (page) => openAddPlaylistDialog(page),
            touche('Escape', 'mat-dialog-container'),
        ],
    },
    'lire-un-film': {
        avant: [vers(onglet('movies'), CARTE), vers(CARTE, FICHE)],
        pas: [
            async (page) => {
                await startAndConfirmPlayback(
                    page,
                    () =>
                        page
                            .locator('[data-testid="vod-primary-action"]')
                            .filter({ visible: true })
                            .first()
                            .click({ timeout: 10_000 }),
                    1
                );
                await closePlayingDetail(page);
                await sansVideo(page);
            },
        ],
    },
    'ouvrir-une-chaine': {
        avant: [vers(onglet('live'), '.channel-tile-name')],
        pas: [ouvrirUneChaine, quitterLaChaine],
    },
};

function guetterMinuteurs(): void {
    const vivants = new Map<unknown, string>();
    (globalThis as unknown as { __minuteurs: unknown }).__minuteurs = vivants;
    const w = window as unknown as Record<string, (...a: unknown[]) => unknown>;
    const poser = w['setInterval'];
    const oter = w['clearInterval'];
    w['setInterval'] = (...a: unknown[]) => {
        const id = poser.apply(window, a);
        const ou = (new Error().stack ?? '')
            .split('\n')
            .slice(2, 7)
            .map((l) => /([\w-]+\.js:\d+:\d+)/.exec(l)?.[1])
            .filter(Boolean);
        vivants.set(id, `minuteur ${a[1]} ms ${ou.join(' < ')}`);
        return id;
    };
    w['clearInterval'] = (id: unknown) => {
        vivants.delete(id);
        return oter.call(window, id);
    };
}

async function compter(cdp: CDPSession): Promise<Releve> {
    await cdp.send('Runtime.discardConsoleEntries');
    await cdp.send('HeapProfiler.collectGarbage');
    await cdp.send('HeapProfiler.collectGarbage');
    const { nodes, jsEventListeners } = await cdp.send('Memory.getDOMCounters');
    const { usedSize } = await cdp.send('Runtime.getHeapUsage');
    const surTous = async <R>(prototype: string, fonction: string) => {
        const { result } = await cdp.send('Runtime.evaluate', {
            expression: prototype,
            objectGroup: 'accumule',
        });
        const { objects } = await cdp.send('Runtime.queryObjects', {
            prototypeObjectId: result.objectId as string,
            objectGroup: 'accumule',
        });
        const lu = await cdp.send('Runtime.callFunctionOn', {
            objectId: objects.objectId as string,
            functionDeclaration: fonction,
            returnByValue: true,
        });
        if (lu.exceptionDetails)
            throw new Error(
                `compte ${prototype} : ${lu.exceptionDetails.exception?.description ?? lu.exceptionDetails.text}`
            );
        return lu.result.value as R;
    };
    const pieces = await surTous<Compte>(
        'HTMLElement.prototype',
        `function () {
            const par = {};
            for (const e of this) {
                let nom = '';
                try {
                    if (!e.isConnected) nom = e.localName;
                } catch {
                    continue; // un prototype, pas un élément
                }
                if (nom.includes('-')) par[nom] = (par[nom] ?? 0) + 1;
            }
            return par;
        }`
    );
    const autres: Compte = {};
    for (const sorte of [
        'ResizeObserver',
        'IntersectionObserver',
        'MutationObserver',
    ]) {
        autres[sorte] = await surTous<number>(
            `${sorte}.prototype`,
            'function () { return this.length }'
        );
    }
    await cdp.send('Runtime.releaseObjectGroup', { objectGroup: 'accumule' });
    const fenetre = await cdp.send('Runtime.evaluate', {
        expression: `(() => {
            const r = {};
            for (const [ou, cible] of [['window', window], ['document', document], ['body', document.body], ['html', document.documentElement]])
                for (const [sorte, l] of Object.entries(getEventListeners(cible)))
                    r[ou + ' ' + sorte] = l.length;
            for (const m of globalThis.__minuteurs.values()) r[m] = (r[m] ?? 0) + 1;
            return r;
        })()`,
        includeCommandLineAPI: true,
        returnByValue: true,
    });
    if (fenetre.exceptionDetails)
        throw new Error(
            `écoutes : ${fenetre.exceptionDetails.exception?.description ?? fenetre.exceptionDetails.text}`
        );
    return {
        noeuds: nodes,
        ecoutes: jsEventListeners,
        memoire: usedSize,
        pieces,
        autres: { ...autres, ...(fenetre.result.value as Compte) },
    };
}

/** Pour chaque nom, le plus court chemin de la fenêtre à un morceau gardé. */
async function fils(cdp: CDPSession, noms: string[]): Promise<string[]> {
    const morceaux: string[] = [];
    const recevoir = (e: { chunk: string }) => void morceaux.push(e.chunk);
    cdp.on('HeapProfiler.addHeapSnapshotChunk', recevoir);
    await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
    cdp.off('HeapProfiler.addHeapSnapshotChunk', recevoir);
    const s = JSON.parse(morceaux.join(''));
    const nf: string[] = s.snapshot.meta.node_fields;
    const ef: string[] = s.snapshot.meta.edge_fields;
    const typesLiens: string[] = s.snapshot.meta.edge_types[0];
    const [N, E] = [nf.length, ef.length];
    const iNom = nf.indexOf('name');
    const iLiens = nf.indexOf('edge_count');
    const iDetache = nf.indexOf('detachedness');
    const total = s.nodes.length / N;
    const debut = new Uint32Array(total + 1);
    for (let i = 0; i < total; i++)
        debut[i + 1] = debut[i] + s.nodes[i * N + iLiens];
    const nom = (i: number): string => s.strings[s.nodes[i * N + iNom]];
    const pere = new Int32Array(total).fill(-1);
    const lien = new Int32Array(total).fill(-1);
    const vu = new Uint8Array(total);
    const file: number[] = [];
    const parcourir = () => {
        for (let t = 0; t < file.length; t++) {
            const i = file[t];
            for (let e = debut[i]; e < debut[i + 1]; e++) {
                const type = typesLiens[s.edges[e * E]];
                if (type === 'weak') continue;
                const n = s.edges[e * E + 1];
                if (
                    type === 'internal' &&
                    /WeakMap|weak/i.test(String(s.strings[n] ?? ''))
                )
                    continue;
                const j = s.edges[e * E + 2] / N;
                if (vu[j]) continue;
                vu[j] = 1;
                pere[j] = i;
                lien[j] = e;
                file.push(j);
            }
        }
    };
    // La fenêtre d'abord, comme l'outil de Chrome ; puis le reste du moteur.
    for (let i = 0; i < total; i++)
        if (/^Window( |$)/.test(nom(i)) && !vu[i]) {
            vu[i] = 1;
            file.push(i);
        }
    parcourir();
    if (!vu[0]) {
        vu[0] = 1;
        file.push(0);
        parcourir();
    }
    const dire = (i: number): string => {
        const pas: string[] = [];
        for (let j = i, k = 0; j >= 0 && k < 40; j = pere[j], k++) {
            const e = lien[j];
            const type = e < 0 ? '' : typesLiens[s.edges[e * E]];
            const n = e < 0 ? '' : s.edges[e * E + 1];
            const par =
                type === 'element' || type === 'hidden'
                    ? `[${n}]`
                    : `.${s.strings[n as number] ?? ''}`;
            pas.unshift(`${e < 0 ? '' : par + ' → '}${nom(j).slice(0, 60)}`);
        }
        return pas.join('  ');
    };
    const out: string[] = [];
    for (const cherche of noms) {
        const re = new RegExp(`^(Detached )?<?${cherche}[ >]?`);
        const ceux: number[] = [];
        for (let i = 0; i < total; i++)
            if (
                vu[i] &&
                re.test(nom(i)) &&
                (nom(i).startsWith('Detached') ||
                    s.nodes[i * N + iDetache] === 2)
            )
                ceux.push(i);
        out.push(`${cherche} : ${ceux.length} tenu(s)`);
        // Le premier, le milieu et le dernier : une réserve n'a pas qu'un fil.
        for (const i of new Set([
            ceux[0],
            ceux[ceux.length >> 1],
            ceux[ceux.length - 1],
        ]))
            if (i !== undefined) out.push(`   ${dire(i)}`);
    }
    return out;
}

const monte = (a: Compte, z: Compte) =>
    Object.keys(z)
        .map((nom) => [nom, (z[nom] - (a[nom] ?? 0)) / TOURS] as const)
        .filter(([, parTour]) => parTour >= 0.8)
        .sort((x, y) => y[1] - x[1]);

test('@electron @aurora ce que garde chaque page quittée (la 4, une mesure)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(900_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    const lignes: string[] = [];
    const fuites: string[] = [];
    const ratees: string[] = [];
    const temoins: Record<string, string> = {};
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        await routePlayableStreams(page);
        await addXtreamPortal(page, {
            username: 'marketing',
            password: 'marketing',
        });
        await waitForXtreamWorkspaceReady(page);
        await page.evaluate(guetterMinuteurs);
        await ACCUEIL(page);
        const cdp = await app.electronApp.context().newCDPSession(page);
        for (const [nom, { avant = [], pas }] of Object.entries(BOUCLES)) {
            const debut = Date.now();
            try {
                for (const p of avant) await p(page);
                for (let i = 0; i < CHAUFFE; i++)
                    for (const p of pas) await p(page);
                const a = await compter(cdp);
                for (let i = 0; i < TOURS; i++)
                    for (const p of pas) await p(page);
                const z = await compter(cdp);
                const pieces = monte(a.pieces, z.pieces);
                const autres = monte(a.autres, z.autres);
                const par = (n: number) => Math.round(n / TOURS);
                const dire = (l: (readonly [string, number])[]) =>
                    l.map(([n, x]) => `${n} +${x.toFixed(1)}`).join(', ') ||
                    'rien';
                lignes.push(
                    `${nom.padEnd(20)} éléments ${par(z.noeuds - a.noeuds)} | écoutes ${par(z.ecoutes - a.ecoutes)} | ${par((z.memoire - a.memoire) / 1000)} Ko | total ${z.noeuds} él., ${Math.round(z.memoire / 1e6)} Mo | ${Math.round((Date.now() - debut) / 1000)} s`,
                    `    morceaux : ${dire(pieces)}`,
                    `    autres : ${dire(autres)}`
                );
                if (nom.startsWith('temoin')) temoins[nom] = dire(pieces);
                if (pieces.length && !nom.startsWith('temoin')) {
                    fuites.push(`${nom} : ${dire(pieces)}`);
                    lignes.push(
                        ...(
                            await fils(
                                cdp,
                                pieces.slice(0, 3).map(([n]) => n)
                            )
                        ).map((l) => `    ${l}`)
                    );
                }
            } catch (e) {
                ratees.push(nom);
                lignes.push(
                    `${nom.padEnd(20)} RATÉE — ${String((e as Error).message)
                        .split('\n')
                        .slice(0, 3)
                        .join(' ')
                        .slice(0, 260)}`
                );
                await page
                    .screenshot({
                        path: test.info().outputPath(`ratee-${nom}.png`),
                    })
                    .catch(() => undefined);
            }
            await page.keyboard.press('Escape');
            await pause(300);
            await ACCUEIL(page).catch(() => undefined);
        }
        const texte = lignes.join('\n');
        console.log(texte);
        writeFileSync(test.info().outputPath('accumule.txt'), texte);
        await page.setViewportSize({
            width: 1900,
            height: Math.min(4000, 60 + lignes.length * 34),
        });
        await page.evaluate((dit) => {
            const pre = document.createElement('pre');
            pre.textContent = dit;
            pre.style.cssText =
                'position:fixed;inset:0;margin:0;padding:12px;z-index:2147483647;background:#fff;color:#000;font:14px/1.2 Consolas,monospace;white-space:pre-wrap;overflow:hidden';
            document.documentElement.append(pre);
        }, texte);
        await page.screenshot({
            path: test.info().outputPath('accumule.png'),
        });
    } finally {
        await closeElectronApp(app);
    }
    if (
        temoins['temoin-propre'] !== 'rien' ||
        temoins['temoin-fuite'] !== 'app-temoin-accumule +1.0'
    )
        throw new Error(`LES TÉMOINS MENTENT : ${JSON.stringify(temoins)}`);
    if (ratees.length)
        throw new Error(
            `RATÉES : ${ratees.join(', ')} ; GARDÉ : ${fuites.join(' ; ') || 'rien'}`
        );
    if (fuites.length) throw new Error(`GARDÉ : ${fuites.join(' ; ')}`);
});
