// THROWAWAY (window 8, 26 Dec 2026), never on master. With Chromium's switch
// that leaves multisampling out, the page of Direct is no longer the same to
// the dot, before anything changes painter (4010 dots, 146 of 255 at most).
// Where, and how does it look? Three launches: as today, with the switch, and
// as today again, the witness. Each is seen at 100 % and at 150 %.
import type { APIRequestContext, Page } from '@playwright/test';
import sharp = require('sharp');
import {
    addXtreamPortal,
    closeElectronAppAndConfirmExit,
    createMutableTextServer,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import { ajouter, CARD } from './f8-formes-affiches.support';
import { ecrire, pause } from './f8-mesures.support';
import { guide, logos, TUILE } from './f8-tuiles-remontee.support';

const REGLAGE = '--gpu-rasterization-msaa-sample-count=0';
const LANCEMENTS = [
    // The first one after the account is added has its list a row lower.
    ['d’avance', []],
    ['aujourd’hui', []],
    ['le réglage', [REGLAGE]],
    ['aujourd’hui encore', []],
] as const satisfies readonly (readonly [string, readonly string[]])[];
type Nom = (typeof LANCEMENTS)[number][0];
const ECHELLES = [
    [1, 'page-1.png'],
    [1.5, 'page-15.png'],
] as const;
const [LARGE, HAUT] = [1264, 681];

interface Zone {
    readonly bas: number;
    readonly droite: number;
    readonly gauche: number;
    readonly haut: number;
    readonly pire: number;
    /** Its strongest dot: a wide place may change nothing in its middle. */
    readonly pireEn: readonly [x: number, y: number];
    readonly points: number;
    readonly somme: number;
}

const unir = (a: Zone, b: Zone): Zone => ({
    bas: Math.max(a.bas, b.bas),
    droite: Math.max(a.droite, b.droite),
    gauche: Math.min(a.gauche, b.gauche),
    haut: Math.min(a.haut, b.haut),
    pire: Math.max(a.pire, b.pire),
    pireEn: a.pire >= b.pire ? a.pireEn : b.pireEn,
    points: a.points + b.points,
    somme: a.somme + b.somme,
});

/** Where two pictures of the page differ, the strongest place first. */
async function comparer(une: Buffer, autre: Buffer) {
    const [a, b] = await Promise.all(
        [une, autre].map((png) =>
            sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
        )
    );
    const { channels, height, width } = a.info;
    expect([b.info.width, b.info.height]).toEqual([width, height]);
    const PAS = 16;
    const cols = Math.ceil(width / PAS);
    const cases = new Map<number, Zone>();
    const seuils = new Map([1, 7, 33, 101].map((s) => [s, 0]));
    for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
            const i = (y * width + x) * channels;
            let d = 0;
            for (let c = 0; c < channels; c++)
                d = Math.max(d, Math.abs(a.data[i + c] - b.data[i + c]));
            if (!d) continue;
            for (const [s, n] of seuils) if (d >= s) seuils.set(s, n + 1);
            // What today's own change of painter does (6 at most) is not a place.
            if (d < 7) continue;
            const ou = Math.floor(y / PAS) * cols + Math.floor(x / PAS);
            const ici: Zone = {
                bas: y,
                droite: x,
                gauche: x,
                haut: y,
                pire: d,
                pireEn: [x, y],
                points: 1,
                somme: d,
            };
            const la = cases.get(ou);
            cases.set(ou, la ? unir(la, ici) : ici);
        }
    const zones: Zone[] = [];
    const vues = new Set<number>();
    for (const [depart, premiere] of cases) {
        if (vues.has(depart)) continue;
        vues.add(depart);
        const pile = [depart];
        let zone = premiere;
        while (pile.length) {
            const une = pile.pop() as number;
            for (const dy of [-1, 0, 1])
                for (const dx of [-1, 0, 1]) {
                    const col = (une % cols) + dx;
                    const la = une + dy * cols + dx;
                    const voisine = cases.get(la);
                    if (col < 0 || col >= cols || !voisine || vues.has(la))
                        continue;
                    vues.add(la);
                    pile.push(la);
                    zone = unir(zone, voisine);
                }
        }
        zones.push(zone);
    }
    return {
        dit: [...seuils]
            .map(([s, n]) => `${n} points à ${s} ou plus`)
            .join(', '),
        height,
        width,
        zones: zones.sort((p, q) => q.somme - p.somme),
    };
}

const centre = ({ pireEn }: Zone) => pireEn;

/** Fifteen places, today on the left, the switch on its right, four times larger. */
async function montrer(
    chemin: string,
    paire: readonly Buffer[],
    { height, width, zones }: Awaited<ReturnType<typeof comparer>>
) {
    const [W, H, FOIS, ECART, PAIRES, RANGS] = [48, 36, 4, 8, 3, 5];
    const morceaux: { input: Buffer; left: number; top: number }[] = [];
    for (const [n, zone] of zones.slice(0, PAIRES * RANGS).entries()) {
        const [x, y] = centre(zone);
        const cadre = {
            height: H,
            left: Math.round(Math.min(Math.max(0, x - W / 2), width - W)),
            top: Math.round(Math.min(Math.max(0, y - H / 2), height - H)),
            width: W,
        };
        for (const [m, png] of paire.entries())
            morceaux.push({
                input: await sharp(png)
                    .extract(cadre)
                    .resize(W * FOIS, H * FOIS, { kernel: 'nearest' })
                    .png()
                    .toBuffer(),
                left: ((n % PAIRES) * 2 + m) * (W * FOIS + ECART),
                top: Math.floor(n / PAIRES) * (H * FOIS + ECART),
            });
    }
    await sharp({
        create: {
            background: '#c0c',
            channels: 3,
            height: RANGS * (H * FOIS + ECART),
            width: PAIRES * 2 * (W * FOIS + ECART),
        },
    })
        .composite(morceaux)
        .png()
        .toFile(chemin);
}

/** What the page has there, the thing itself then its two parents. */
const nommer = (page: Page, places: readonly (readonly [number, number])[]) =>
    page.evaluate(
        (points) =>
            points.map(([x, y]) => {
                const noms: string[] = [];
                let un = document.elementFromPoint(x, y);
                for (let n = 0; un && n < 3; n++, un = un.parentElement)
                    noms.push(
                        `${un.tagName.toLowerCase()}${un.getAttribute('data-test-id') ? `[${un.getAttribute('data-test-id')}]` : ''}.${(un.getAttribute('class') ?? '').split(/\s+/).slice(0, 2).join('.')}`
                    );
                return noms.join(' < ');
            }),
        places.map(([x, y]) => [x, y])
    );

export async function jouer(
    dataDir: string,
    request: APIRequestContext
): Promise<void> {
    test.setTimeout(12 * 60_000);
    await resetMockServers(request, ['xtream']);
    const premiere = await launchElectronApp(dataDir, { args: CARD });
    await addXtreamPortal(premiere.mainWindow);
    await waitForXtreamWorkspaceReady(premiere.mainWindow);
    const reponse = await request.get(
        `${xtreamMockServer}/player_api.php?username=user1&password=pass1&action=get_live_streams`
    );
    const xmltv = await createMutableTextServer(
        guide((await reponse.json()) as { epg_channel_id: string }[]),
        {
            contentType: 'application/xml; charset=utf-8',
            resourcePath: '/guide.xml',
        }
    );
    await premiere.mainWindow.evaluate(
        (url) => window.electron.forceFetchEpg(url),
        xmltv.resourceUrl
    );
    await xmltv.close();
    await closeElectronAppAndConfirmExit(premiere);

    const photos = new Map<string, Buffer>();
    const lignes: string[] = [];
    for (const [nom, args] of LANCEMENTS) {
        const app = await launchElectronApp(dataDir, {
            args: [...CARD, ...args],
        });
        const page = app.mainWindow;
        try {
            await logos(page);
            await page.setViewportSize({ width: LARGE, height: HAUT });
            await page.locator('[data-test-id="bar-tab-live"]').click();
            await expect(
                page.locator('app-grid-list .channel-tile-live-dot').first()
            ).toBeVisible({ timeout: 30_000 });
            await ajouter(
                page,
                `${TUILE} .channel-tile-bar-fill{visibility:hidden} ${TUILE} .channel-tile-live-dot{animation:none!important}`
            );
            await pause(6000);
            await page.mouse.move(1, 1);
            const cdp = await app.electronApp.context().newCDPSession(page);
            for (const [echelle] of ECHELLES) {
                await cdp.send('Emulation.setDeviceMetricsOverride', {
                    deviceScaleFactor: echelle,
                    height: HAUT,
                    mobile: false,
                    width: LARGE,
                });
                await pause(2000);
                const { data } = await cdp.send('Page.captureScreenshot', {
                    format: 'png',
                });
                photos.set(`${nom} ${echelle}`, Buffer.from(data, 'base64'));
            }
            // The last launch, as today, names every place: all look alike.
            if (nom !== 'aujourd’hui encore') continue;
            const photo = (qui: Nom, echelle: number) =>
                photos.get(`${qui} ${echelle}`) as Buffer;
            await sharp({
                create: {
                    background: '#c0c',
                    channels: 3,
                    height: HAUT * 2 + 8,
                    width: LARGE,
                },
            })
                .composite([
                    { input: photo('d’avance', 1), left: 0, top: 0 },
                    { input: photo('aujourd’hui', 1), left: 0, top: HAUT + 8 },
                ])
                .png()
                .toFile(test.info().outputPath('page-avance.png'));
            for (const [echelle, fichier] of ECHELLES) {
                const avant = photo('aujourd’hui', echelle);
                const temoin = await comparer(
                    avant,
                    photo('aujourd’hui encore', echelle)
                );
                const change = await comparer(
                    avant,
                    photo('le réglage', echelle)
                );
                const dits = await nommer(
                    page,
                    change.zones.slice(0, 40).map((zone) => {
                        const [x, y] = centre(zone);
                        return [x / echelle, y / echelle] as const;
                    })
                );
                lignes.push(
                    `== à ${echelle * 100} % (${change.width} × ${change.height})`,
                    `LE TÉMOIN, aujourd'hui deux fois : ${temoin.dit} ; ${temoin.zones.length} places`,
                    ...temoin.zones
                        .slice(0, 6)
                        .map(
                            (z) =>
                                `  ${z.gauche},${z.haut} à ${z.droite},${z.bas} : ${z.points} points, ${z.pire} au plus`
                        ),
                    `LE RÉGLAGE contre aujourd'hui : ${change.dit} ; ${change.zones.length} places`,
                    ...change.zones
                        .slice(0, 40)
                        .map(
                            (z, n) =>
                                `  ${n + 1}. ${z.gauche},${z.haut} à ${z.droite},${z.bas} : ${z.points} points, ${z.pire} au plus ; ${dits[n]}`
                        )
                );
                await montrer(
                    test.info().outputPath(fichier),
                    [avant, photo('le réglage', echelle)],
                    change
                );
            }
        } finally {
            await closeElectronAppAndConfirmExit(app);
        }
    }
    console.log(lignes.join('\n'));
    await ecrire(test.info().outputPath('page-texte.png'), lignes);
    expect(photos.size).toBe(LANCEMENTS.length * ECHELLES.length);
}
