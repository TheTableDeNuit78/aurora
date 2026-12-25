import {
    closeElectronApp,
    createMutableTextServer,
    expect,
    test,
    xtreamMockServer,
} from './electron-test-fixtures';
import {
    ecrire,
    IDLE,
    milieu,
    pause,
    preparer,
    profil,
} from './f8-mesures.support';
import { relever } from './f8-selecteurs.support';

// UNE MESURE JETABLE, jamais commitée (la 8, 25 déc. 2026) : le programme
// d'une chaîne ouverte à la place d'une autre, le guide importé sur ce PC, le
// fournisseur à 100 ms. Six variantes à tour de rôle, dans la même app.
const VARIANTES = [
    'comme avant',
    'survol',
    'dock frise',
    'survol dock',
    'survol frise',
    'survol dock frise',
];
const TOURS = 9;
const BLOCS = '.epg-timeline__block';
const DUREE = 900;

interface Vu {
    reponse: number;
    fini: number;
    vides: number;
    images: number[];
}

/** Dans la page : le bouton appuyé 120 ms (ou non), le clic, chaque image. */
function jouer(d: {
    sur: string;
    blocs: string;
    variante: string;
    duree: number;
}): Promise<Vu> {
    const cible = document.querySelectorAll<HTMLElement>(d.sur)[1];
    if (!cible) throw new Error(`pas de cible : ${d.sur}`);
    (globalThis as { __f8?: string }).__f8 = d.variante;
    const texte = () =>
        Array.from(document.querySelectorAll(d.blocs))
            .map((e) => e.textContent?.trim())
            .join('|');
    return new Promise((fini) => {
        const avant = texte();
        let dernier = avant;
        const r: Vu = { reponse: -1, fini: -1, vides: 0, images: [] };
        let debut = 0;
        let derniere = 0;
        const image = () => {
            const t = performance.now() - debut;
            r.images.push(t - derniere);
            derniere = t;
            const lu = texte();
            if (!lu) r.vides += 1;
            if (lu && lu !== avant && r.reponse < 0) r.reponse = t;
            if (lu !== dernier) {
                dernier = lu;
                r.fini = t;
            }
            if (t < d.duree) requestAnimationFrame(image);
            else fini(r);
        };
        if (d.variante.includes('survol'))
            cible.dispatchEvent(
                new PointerEvent('pointerdown', {
                    bubbles: true,
                    button: 0,
                    isPrimary: true,
                    pointerType: 'mouse',
                })
            );
        setTimeout(
            () =>
                requestAnimationFrame(() => {
                    debut = performance.now();
                    performance.mark('f5-clic');
                    cible.click();
                    requestAnimationFrame(image);
                }),
            120
        );
    });
}

type Tour = Awaited<ReturnType<typeof relever>>;
function lire(tour: Tour, a: number): Record<string, number> {
    const dedans = tour.filter(({ ts }) => ts >= 0 && ts < a);
    const somme = (nom: RegExp) =>
        dedans
            .filter(({ name }) => nom.test(name))
            .reduce((t, e) => t + (e.dur ?? 0), 0) / 1000;
    return {
        'les styles': somme(/^UpdateLayoutTree$/),
        'éléments restylés': dedans
            .filter(({ name }) => name === 'UpdateLayoutTree')
            .reduce((t, e) => t + (e.args.elementCount ?? 0), 0),
        'les mises en page': somme(/^Layout$/),
        peindre: somme(/^(PrePaint|Paint|Layerize|Commit)$/),
        'la page occupée': somme(/^RunTask$/),
    };
}

/** Trois jours d'émissions de 45 minutes pour chaque chaîne, dès hier. */
function guide(chaines: { epg_channel_id: string }[]): string {
    const date = (ms: number) =>
        new Date(ms).toISOString().replace(/\D/g, '').slice(0, 14);
    const pas = 45 * 60_000;
    const debut = Math.floor(Date.now() / pas) * pas - 86_400_000;
    const lignes = ['<?xml version="1.0" encoding="UTF-8"?>', '<tv>'];
    for (const { epg_channel_id: id } of chaines)
        lignes.push(
            `<channel id="${id}"><display-name>${id}</display-name></channel>`
        );
    for (const { epg_channel_id: id } of chaines)
        for (let i = 0; i < 96; i++)
            lignes.push(
                `<programme start="${date(debut + i * pas)} +0000" stop="${date(debut + (i + 1) * pas)} +0000" channel="${id}"><title>Le magazine ${id} numéro ${i}</title><desc>Une émission du guide de ce PC, sur deux lignes au moins, comme les vraies.</desc></programme>`
            );
    return [...lignes, '</tv>'].join('\n');
}

test('@electron @aurora le programme d’une autre chaîne, six variantes (la 8, une mesure)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(900_000);
    const reponse = await request.get(
        `${xtreamMockServer}/player_api.php?username=user1&password=pass1&action=get_live_streams`
    );
    const chaines = (await reponse.json()) as { epg_channel_id: string }[];
    const xmltv = await createMutableTextServer(guide(chaines), {
        contentType: 'application/xml; charset=utf-8',
        resourcePath: '/guide.xml',
    });
    const { app, page, serveur } = await preparer(dataDir, request);
    const lignes: string[] = [];
    try {
        const importe = await page.evaluate(
            (url) => window.electron.forceFetchEpg(url),
            xmltv.resourceUrl
        );
        lignes.push(`guide : ${JSON.stringify(importe).slice(0, 200)}`);
        // Chaque bout du guide est lu par l'app, comme au clic.
        for (const { epg_channel_id: id } of [chaines[0], ...chaines.slice(-1)])
            await expect
                .poll(
                    () =>
                        page.evaluate(
                            async (nom) =>
                                (await window.electron.getChannelPrograms(nom))
                                    .length,
                            id
                        ),
                    { timeout: 60_000 }
                )
                .toBe(96);
        lignes.push(`${chaines.length} chaînes ont un guide sur ce PC`);
        await pause(4000);
        const cdp = await app.electronApp.context().newCDPSession(page);
        const demande = (variante: string) => ({
            sur: IDLE,
            blocs: BLOCS,
            variante,
            duree: DUREE,
        });
        const mesurer = async (variante: string) => {
            let vu = {} as Vu;
            const tour = await relever(
                cdp,
                [
                    'devtools.timeline',
                    'blink.user_timing',
                    'disabled-by-default-devtools.timeline',
                ],
                DUREE,
                async () => {
                    vu = await page.evaluate(jouer, demande(variante));
                }
            );
            return {
                'la réponse est là': vu.reponse,
                'plus rien ne change': vu.fini,
                'images sans programme': vu.vides,
                "la plus longue attente d'une image": Math.max(...vu.images),
                ...Object.fromEntries(
                    Object.entries(lire(tour, vu.reponse)).map(([k, v]) => [
                        `  jusqu'à la réponse, ${k}`,
                        v,
                    ])
                ),
            } as Record<string, number>;
        };

        // La première chaîne ouverte après l'import, hors mesure.
        await page.locator(IDLE).nth(1).click();
        await expect(page.locator(BLOCS).first()).toBeVisible();
        const releves = VARIANTES.map(() => [] as Record<string, number>[]);
        for (let t = 0; t < TOURS + 1; t++)
            for (let k = 0; k < VARIANTES.length; k++) {
                const v = (k + t) % VARIANTES.length;
                await pause(2200);
                const m = await mesurer(VARIANTES[v]);
                if (t > 0) releves[v].push(m);
            }
        lignes.push(`milieu de ${TOURS} : ${VARIANTES.join(' | ')}`);
        for (const quoi of Object.keys(releves[0][0]))
            lignes.push(
                `${releves
                    .map((l) => {
                        const n = l.map((r) => r[quoi]);
                        return `${milieu(n).toFixed(1)} (${Math.min(...n).toFixed(0)} à ${Math.max(...n).toFixed(0)})`.padEnd(
                            20
                        );
                    })
                    .join('')} ${quoi}`
            );
        for (const variante of ['comme avant', 'survol dock frise'])
            lignes.push(
                ...(await profil(
                    cdp,
                    `le programme d'une autre chaîne, ${variante}`,
                    420,
                    () => page.evaluate(jouer, demande(variante)),
                    () => pause(2200)
                ))
            );
        expect(lignes.length).toBeGreaterThan(12);
    } finally {
        console.log(lignes.join('\n'));
        await ecrire(test.info().outputPath('changer-programme.png'), lignes);
        await closeElectronApp(app);
        serveur.fermer();
        await xmltv.close();
    }
});
