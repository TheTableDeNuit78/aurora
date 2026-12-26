// THROWAWAY (window 8, 26 Dec 2026), never on master. On Hugo's PC the whole
// window changes painter when the star of a tile joins it: from six stroked
// concave paths on, Chromium paints a layer with multisampling, and the
// graphics card gets seven programs ready at once (150 to 190 ms, one picture).
// Here the six strokes are put on a tile by hand. Two apps: as today, and with
// Chromium's own switch that leaves multisampling out.
import { mkdirSync } from 'node:fs';
import type { APIRequestContext, Page } from '@playwright/test';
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
import {
    ajouter,
    CARD,
    court,
    neufs,
    type Programme,
    serrer,
    type TraceEvent,
} from './f8-formes-affiches.support';
import { ecrire, milieu, pause } from './f8-mesures.support';
import {
    guide,
    logos,
    memeImage,
    mesurer,
    rendre,
    rouler,
    type Suivi,
    suivre,
    survoler,
    TUILE,
} from './f8-tuiles-remontee.support';

const FACONS = {
    'comme aujourd’hui': [],
    'sans multi-échantillonnage': ['--gpu-rasterization-msaa-sample-count=0'],
} as const satisfies Readonly<Record<string, readonly string[]>>;
type Nom = keyof typeof FACONS;
const NOMS = Object.keys(FACONS) as Nom[];
const TOURS = 4;

/** Six more stroked concave paths in the window's own layer, or none. */
const tracer = (page: Page, oui: boolean) =>
    page.evaluate(
        ([tuile, poser]) => {
            document.getElementById('f8-traits')?.remove();
            if (!poser) return;
            const NS = 'http://www.w3.org/2000/svg';
            const dessin = document.createElementNS(NS, 'svg');
            dessin.id = 'f8-traits';
            dessin.setAttribute('viewBox', '0 0 8 8');
            dessin.style.cssText =
                'position:absolute;right:0;bottom:0;width:8px;height:8px;pointer-events:none';
            for (let n = 0; n < 6; n++) {
                const trait = document.createElementNS(NS, 'path');
                trait.setAttribute('d', 'M1 1H7L4 4L7 7H1');
                trait.setAttribute('fill', 'none');
                // Nearly nothing: the pictures are compared.
                trait.setAttribute('stroke', '#ffffff02');
                dessin.append(trait);
            }
            const cible = document.querySelector(tuile);
            if (!cible) throw new Error('no tile');
            cible.append(dessin);
        },
        [TUILE, oui] as const
    );

async function basculer(page: Page, oui: boolean): Promise<Suivi> {
    await suivre(page);
    await tracer(page, oui);
    await pause(900);
    return rendre(page, 1, 1);
}

/** Which painter drew, how much of the window, and for how long. */
function peintures(events: readonly TraceEvent[]) {
    const ops = new Map<string, number>();
    const couches = new Map<string, number>();
    let carte = 0;
    for (const { args, dur, name, ph } of events) {
        if (ph !== 'X') continue;
        if (/^\w+Op$/.test(name)) ops.set(name, (ops.get(name) ?? 0) + 1);
        if (/^RasterDecoderImpl::Do(Begin|End)?RasterCHROMIUM$/.test(name))
            carte += (dur ?? 0) / 1000;
        const tuile = args?.['tileData'] as { layerId?: number } | undefined;
        if (name === 'RasterTask' && tuile)
            couches.set(
                String(tuile.layerId),
                (couches.get(String(tuile.layerId)) ?? 0) + 1
            );
    }
    const dire = (m: Map<string, number>) =>
        [...m]
            .sort(([, a], [, b]) => b - a)
            .slice(0, 8)
            .map(([quoi, n]) => `${quoi} ${n}`)
            .join(', ') || 'rien';
    return {
        carte,
        dit: `${dire(ops)} ; carreaux par couche : ${dire(couches)}`,
        fondus: ops.get('FillRRectOp') ?? 0,
    };
}

/** The whole page, without what moves with the time. */
const photo = async (page: Page) => {
    await page.mouse.move(1, 1);
    await pause(900);
    return page.screenshot({ animations: 'allow' });
};

export async function jouer(
    dataDir: string,
    request: APIRequestContext,
    machine: number
): Promise<void> {
    test.setTimeout(19 * 60_000);
    const depuis = Date.now();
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

    const lignes: string[] = [];
    const textes = new Map<string, Programme>();
    const demandes = new Map<string, number[]>();
    const longues = new Map<string, number[]>();
    const temps = new Map<string, number[]>();
    const fondus = new Map<string, number[]>();
    const photos = new Map<string, Buffer>();
    const mettre = (m: Map<string, number[]>, cle: string, n: number) =>
        m.set(cle, [...(m.get(cle) ?? []), n]);
    let plusLong = 0;
    let tours = 0;
    for (let tour = 0; tour < TOURS; tour++) {
        const debutDuTour = Date.now();
        if (debutDuTour - depuis + plusLong > 17 * 60_000) break;
        for (const nom of NOMS.map(
            (_, n) => NOMS[(n + tour + machine) % NOMS.length]
        )) {
            const dossier = test
                .info()
                .outputPath(`programmes-${tour}-${NOMS.indexOf(nom)}`);
            mkdirSync(dossier, { recursive: true });
            const app = await launchElectronApp(dataDir, {
                args: [...CARD, ...FACONS[nom]],
                env: { ANGLE_SHADER_DUMP_PATH: dossier },
            });
            const page = app.mainWindow;
            try {
                await logos(page);
                await page.setViewportSize({ width: 1264, height: 681 });
                const vus = new Set<string>();
                const noter = (geste: string, faits: readonly Programme[]) => {
                    const dessins = faits.filter(({ sommets }) => !sommets);
                    for (const fait of dessins) textes.set(fait.cle, fait);
                    mettre(demandes, `${geste} | ${nom}`, dessins.length);
                    return dessins
                        .map(
                            ({ cle, texte }) =>
                                `${court(cle)}${/arccoord/.test(texte) ? ' (six tracés)' : /uinnerRect/.test(texte) ? ' (découpe)' : ''}`
                        )
                        .join(', ');
                };
                await page.locator('[data-test-id="bar-tab-live"]').click();
                await expect(
                    page.locator('app-grid-list .channel-tile-live-dot').first()
                ).toBeVisible({ timeout: 30_000 });
                await ajouter(
                    page,
                    `${TUILE} .channel-tile-bar-fill{visibility:hidden} ${TUILE} .channel-tile-live-dot{animation:none!important}`
                );
                // The six drawings of Films are made at rest meanwhile.
                await pause(6000);
                lignes.push(
                    `== ${nom}, tour ${tour + 1}`,
                    `ouvrir : ${noter('ouvrir', neufs(dossier, vus)) || 'aucun programme'}`
                );
                const cdp = await app.electronApp.context().newCDPSession(page);
                for (const [geste, faire] of [
                    ['bas', () => rouler(page, 1)],
                    ['haut', () => rouler(page, -1)],
                    ['souris', () => survoler(page)],
                    ['bascule', () => basculer(page, true)],
                    ['retour', () => basculer(page, false)],
                    ['rebascule', () => basculer(page, true)],
                ] as const) {
                    if (tour === 0 && geste === 'bascule')
                        photos.set(
                            `${nom}, avant la bascule`,
                            await photo(page)
                        );
                    const lu = await mesurer(cdp, dossier, vus, faire);
                    await page.mouse.move(1, 1);
                    await pause(700);
                    const dits = noter(geste, [
                        ...lu.neufs,
                        ...neufs(dossier, vus),
                    ]);
                    const { images } = lu.suivi;
                    const pire = Math.max(
                        0,
                        ...images.slice(1).map((t, n) => t - images[n])
                    );
                    const { carte, dit, fondus: n } = peintures(lu.events);
                    mettre(longues, `${geste} | ${nom}`, pire);
                    mettre(temps, `${geste} | ${nom}`, carte);
                    mettre(fondus, `${geste} | ${nom}`, n);
                    lignes.push(
                        `${geste} : la plus longue ${pire.toFixed(0)} ms ; la carte ${carte.toFixed(0)} ms ; programmes : ${dits || 'aucun'} ; ${dit}`
                    );
                }
                if (tour === 0)
                    photos.set(`${nom}, après la bascule`, await photo(page));
                expect(vus.size, 'ANGLE wrote its programs').toBeGreaterThan(5);
            } finally {
                await closeElectronAppAndConfirmExit(app);
            }
        }
        tours++;
        plusLong = Math.max(plusLong, Date.now() - debutDuTour);
    }
    const temoin = photos.get('comme aujourd’hui, avant la bascule');
    const images: string[] = [];
    for (const [nom, png] of photos)
        if (temoin && png !== temoin)
            images.push(
                `LA PAGE, ${nom} contre aujourd'hui avant la bascule : ${await memeImage(temoin, png)}`
            );
    const table = (titre: string, m: Map<string, number[]>) => [
        titre,
        ...[...m].map(
            ([cle, n]) =>
                `${cle} : ${milieu(n).toFixed(0)} (${n.map((x) => x.toFixed(0)).join(', ')})`
        ),
    ];
    const resume = [
        `LA BASCULE, l'app relancée à chaque façon ; ${tours} tours sur ${TOURS}, ${Math.round(plusLong / 1000)} s le plus long`,
        ...images,
        ...table('LES PROGRAMMES DEMANDÉS, au milieu :', demandes),
        ...table(
            'LES FillRRectOp (le peintre « six tracés »), au milieu :',
            fondus
        ),
        ...table('LA PLUS LONGUE IMAGE (ms de cette machine) :', longues),
        ...table('LE TEMPS DE LA CARTE (ms de cette machine) :', temps),
    ];
    console.log([...resume, ...lignes].join('\n'));
    await ecrire(test.info().outputPath('tuiles.png'), [...resume, ...lignes]);
    const dits = [...textes.values()].map(
        ({ cle, texte }) => `### ${court(cle)}\n${serrer(texte)}`
    );
    console.log(dits.join('\n'));
    await ecrire(test.info().outputPath('textes.png'), dits);
}
