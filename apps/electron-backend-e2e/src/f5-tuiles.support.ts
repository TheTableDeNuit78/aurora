import type { APIRequestContext, Page, TestInfo } from '@playwright/test';
import { createServer, request as forwardRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
    addXtreamPortal,
    clickCategoryByNameExact,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import { ecrire, milieu, pause } from './f5-mesures.support';

// UNE MESURE JETABLE, jamais commitée (la 8, puis la 5, 25 déc. 2026) : une
// catégorie de Direct ouverte, sans guide sur ce PC. Quand la dernière
// émission arrive sur les tuiles, le fournisseur demandé dans l'ordre de
// l'écran (0, l'ancien code) ou les noms de guide d'abord (1, le code d'à
// présent). Le même exe : seul l'ordre change (`__f8ordre`).
/** e : un nom de guide et une émission ; n : un nom, rien à dire ; - : rien. */
export interface Motif {
    q: number;
    motif: string;
    avant: number;
    apres: number;
}
const ORDRES = [
    "0, dans l'ordre de l'écran (avant)",
    "1, les noms de guide d'abord (à présent)",
];
const TOURS = 5;
/** Vingt demandes, 0,2 s entre deux, et de la marge. */
const DUREE = 5500;
/** Le premier octet du vrai fournisseur (la 5, 24 déc. 2026). */
const REPONSE = 55;
const TUILES = 'app-grid-list.live-all-items-grid mat-card.grid-card--tile';
const MOTS =
    'Abricot Banane Cerise Datte Endive Figue Groseille Haricot Igname Jujube Kiwi Litchi Mangue Navet Olive Poire Quinoa Radis Salade Tomate'.split(
        ' '
    );
const SUITES = ['Rouge', 'Vert', 'Bleu'];
/** Une seule chaîne : d'où part chaque clic. Ses demandes ne comptent pas. */
const REPOS = 'Motif Gris';
const AU_REPOS = 'x';

/** Le faux fournisseur : ses chaînes et leur guide ; le reste, l'habituel. */
async function fournisseur(motifs: Motif[]) {
    const categories = motifs.map((_, i) => ({
        category_id: String(9101 + i),
        category_name: `Motif ${SUITES[i]}`,
        parent_id: 0,
    }));
    categories.push({
        category_id: '9199',
        category_name: REPOS,
        parent_id: 0,
    });
    const lettres = new Map<number, string>();
    const chaines = [...motifs, { motif: AU_REPOS }].flatMap(({ motif }, i) =>
        [...motif].map((lettre, k) => {
            const id = 910_000 + i * 100 + k;
            lettres.set(id, lettre);
            return {
                num: i * 100 + k + 1,
                name: `${MOTS[k]} ${SUITES[i] ?? 'Gris'}`,
                stream_type: 'live',
                stream_id: id,
                stream_icon: '',
                epg_channel_id: /[en]/.test(lettre) ? `guide-${id}.mesure` : '',
                added: String(1_700_000_000 + id),
                category_id: categories[i].category_id,
                custom_sid: '',
                direct_source: '',
                tv_archive: 0,
                tv_archive_duration: 0,
            };
        })
    );
    const demandes: string[] = [];
    const emission = (id: number) => {
        const debut = Math.floor(Date.now() / 1000) - 1800;
        const heure = (s: number) =>
            new Date(s * 1000).toISOString().replace('T', ' ').slice(0, 19);
        return {
            id: String(id),
            epg_id: '1',
            title: Buffer.from(`Emission ${id}`).toString('base64'),
            lang: 'fr',
            start: heure(debut),
            end: heure(debut + 10_800),
            description: '',
            channel_id: `guide-${id}.mesure`,
            start_timestamp: String(debut),
            stop_timestamp: String(debut + 10_800),
        };
    };
    const amont = new URL(xtreamMockServer);
    const serveur = createServer((demande, reponse) => {
        const adresse = new URL(demande.url ?? '/', 'http://ici');
        const action = adresse.searchParams.get('action');
        const dire = (contenu: unknown, attente = 0) =>
            setTimeout(
                () =>
                    reponse
                        .writeHead(200, {
                            'Access-Control-Allow-Origin': '*',
                            'Cache-Control': 'no-store',
                            'Content-Type': 'application/json',
                        })
                        .end(JSON.stringify(contenu)),
                attente
            );
        if (adresse.pathname.endsWith('/xmltv.php')) {
            reponse
                .writeHead(200, { 'Content-Type': 'application/xml' })
                .end('<?xml version="1.0" encoding="UTF-8"?><tv></tv>');
            return;
        }
        if (action === 'get_live_categories') return void dire(categories);
        if (action === 'get_live_streams') {
            const de = adresse.searchParams.get('category_id');
            return void dire(
                chaines.filter((c) => !de || c.category_id === de)
            );
        }
        if (action === 'get_short_epg') {
            const id = Number(adresse.searchParams.get('stream_id'));
            const lettre = lettres.get(id) ?? '?';
            if (lettre !== AU_REPOS) demandes.push(lettre);
            return void dire(
                { epg_listings: lettre === 'e' ? [emission(id)] : [] },
                REPONSE
            );
        }
        const suite = forwardRequest(
            {
                headers: { ...demande.headers, host: amont.host },
                hostname: amont.hostname,
                method: demande.method,
                path: demande.url,
                port: amont.port,
            },
            (r) => {
                reponse.writeHead(r.statusCode ?? 502, r.headers);
                r.pipe(reponse);
            }
        );
        suite.on('error', () => reponse.destroy());
        demande.pipe(suite);
    });
    await new Promise<void>((r) => serveur.listen(0, '127.0.0.1', r));
    return {
        categories,
        demandes,
        origine: `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`,
        fermer: () => {
            serveur.closeAllConnections();
            serveur.close();
        },
    };
}

/** Les noms de guide d'abord, comme `askedFirst` le fait des tuiles vides. */
const nomsDAbord = (motif: string) =>
    motif.replace(/-/g, '') + motif.replace(/[^-]/g, '');
/** Le rang de la dernière émission demandée. */
const rang = (suite: string) => suite.lastIndexOf('e') + 1;

interface Vu {
    /** Les tuiles à l'écran, à la fin. */
    tuiles: number;
    /** Leurs lettres, dans l'ordre de l'écran (« e » : elle dit une émission). */
    ecran: string;
    /** À chaque image où ce compte change : le temps et le compte. */
    pas: [number, number][];
}

/** Dans la page : le clic sur la catégorie, puis le compte à chaque image. */
function ouvrir({
    sur,
    duree,
    nom,
}: {
    sur: string;
    duree: number;
    nom: string;
}): Promise<Vu> {
    const categorie = [
        ...document.querySelectorAll<HTMLElement>(
            'app-workspace-context-panel .category-item'
        ),
    ].find(
        (ligne) =>
            ligne.querySelector('.nav-item-label')?.textContent?.trim() === nom
    );
    if (!categorie) throw new Error(`pas de catégorie ${nom}`);
    return new Promise((fini) => {
        requestAnimationFrame(() => {
            const debut = performance.now();
            const pas: [number, number][] = [];
            let avant = 0;
            categorie.click();
            const image = () => {
                const tuiles = [...document.querySelectorAll(sur)];
                const dites = tuiles.map(
                    (t) => !!t.querySelector('.channel-tile-now-title')
                );
                const compte = dites.filter(Boolean).length;
                const ms = performance.now() - debut;
                if (compte !== avant) pas.push([ms, compte]);
                avant = compte;
                if (ms < duree) {
                    requestAnimationFrame(image);
                    return;
                }
                fini({
                    tuiles: tuiles.length,
                    ecran: dites.map((d) => (d ? 'e' : '.')).join(''),
                    pas,
                });
            };
            requestAnimationFrame(image);
        });
    });
}

async function auRepos(page: Page): Promise<void> {
    await clickCategoryByNameExact(page, REPOS);
    await expect(page.locator(TUILES)).toHaveCount(1);
    // Une demande partie juste avant finit d'arriver.
    await pause(900);
}

export async function mesurerLesTuiles(
    motifs: Motif[],
    dataDir: string,
    request: APIRequestContext,
    info: TestInfo
): Promise<void> {
    await resetMockServers(request, ['xtream']);
    const serveur = await fournisseur(motifs);
    const lignes: string[] = [
        `LES TUILES VIDES DE DIRECT (milieu de ${TOURS}, en ms, depuis le clic sur la catégorie)`,
    ];
    const app = await launchElectronApp(dataDir, { env: { TZ: 'UTC' } });
    try {
        const page = app.mainWindow;
        await page.setViewportSize({ width: 1600, height: 900 });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await addXtreamPortal(page, {
            username: 'user1',
            password: 'pass1',
            serverUrl: serveur.origine,
        });
        await waitForXtreamWorkspaceReady(page);
        const regler = (ordre: number) =>
            page.evaluate((n) => {
                const ici = globalThis as {
                    __f8ordre?: number;
                    __f8oublier?: () => void;
                    __f5tuiles?: () => void;
                };
                if (!ici.__f8oublier || !ici.__f5tuiles)
                    throw new Error("rien n'oublie les réponses");
                ici.__f8oublier();
                // Direct reste ouvert : la page garde ce que ses tuiles ont dit.
                ici.__f5tuiles();
                ici.__f8ordre = n;
            }, ordre);

        await page.getByTestId('bar-tab-live').click();
        for (const [i, { q, motif, avant, apres }] of motifs.entries()) {
            await clickCategoryByNameExact(
                page,
                serveur.categories[i].category_name
            );
            await expect(page.locator(TUILES)).toHaveCount(motif.length);
            await pause(1500);
            await auRepos(page);

            const par = ORDRES.map((): { der: number; pre: number }[] => []);
            const suites = ORDRES.map((): string[] => []);
            const ecrans = new Set<string>();
            // Une passe pour rien, puis les deux ordres tour à tour.
            for (let t = -1; t < TOURS; t++)
                for (const k of t % 2 ? [1, 0] : [0, 1]) {
                    await regler(k);
                    serveur.demandes.length = 0;
                    const vu = await page.evaluate(ouvrir, {
                        sur: TUILES,
                        duree: DUREE,
                        nom: serveur.categories[i].category_name,
                    });
                    const suite = serveur.demandes.join('');
                    await auRepos(page);
                    if (t < 0) continue;
                    par[k].push({
                        pre: vu.pas[0]?.[0] ?? -1,
                        der: vu.pas.at(-1)?.[0] ?? -1,
                    });
                    suites[k].push(suite);
                    ecrans.add(`${vu.tuiles} tuiles, ${vu.ecran}`);
                }

            lignes.push(
                `=== à ${q * 100} % : ${motif} ; la dernière émission au rang ${avant}, puis ${apres} : ${(avant - apres) * 200} ms de moins attendues`,
                `  l'écran, à la fin : ${[...ecrans].join(' | ')}`
            );
            ORDRES.forEach((nom, k) => {
                const der = par[k].map((p) => p.der);
                const pre = par[k].map((p) => p.pre);
                lignes.push(
                    `  ${nom}`,
                    `    ${milieu(der).toFixed(0).padStart(5)} (${Math.min(...der).toFixed(0)} à ${Math.max(...der).toFixed(0)}) la dernière émission`,
                    `    ${milieu(pre).toFixed(0).padStart(5)} (${Math.min(...pre).toFixed(0)} à ${Math.max(...pre).toFixed(0)}) la première`,
                    `    demandé : ${[...new Set(suites[k])].join(' | ')}`
                );
            });

            // La mesure se tient : toute la catégorie à l'écran, les mêmes
            // demandes, et l'ordre qu'on croit.
            expect(ecrans.size, [...ecrans].join(' | ')).toBe(1);
            expect([...ecrans][0]).toMatch(new RegExp(`^${motif.length} tuiles`));
            expect([rang(motif), rang(nomsDAbord(motif))]).toEqual([
                avant,
                apres,
            ]);
            for (const suite of suites[0]) expect(suite).toBe(motif);
            for (const suite of suites[1])
                expect(suite).toBe(nomsDAbord(motif));
        }
    } finally {
        console.log(lignes.join('\n'));
        await ecrire(info.outputPath('tuiles.png'), lignes);
        await closeElectronApp(app);
        serveur.fermer();
    }
}
