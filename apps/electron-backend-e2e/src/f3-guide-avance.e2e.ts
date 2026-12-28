import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { closeElectronApp, expect, test } from './electron-test-fixtures';
import {
    ecrire,
    fermerLeGuide,
    gesteDuGuide,
    GUIDE,
    milieu,
    pause,
    preparer,
} from './f5-mesures.support';

// UNE MESURE JETABLE, jamais commitée (la 3, 28 déc. 2026) : la 1re ouverture
// du Guide TV d'un lancement, pendant qu'une chaîne joue. Construit au clic
// (le témoin), ou d'avance, au repos, hors de la page : un lancement sur deux.
const PAIRES = 7;
const MARQUES = {
    'le clic est traité': 'page : le clic est traité',
    "1res lignes à l'écran": "guide : 1res lignes À L'ÉCRAN",
    "1res émissions à l'écran": "guide : 1res émissions À L'ÉCRAN",
    'tout affiché': "guide : TOUT AFFICHÉ (l'écran ne change plus)",
};
interface Construction {
    bati: boolean;
    guides: number;
    pire: number;
    perdues: number;
}
type Ligne = Record<string, number>;

/** Dans la page : ce que la construction a coûté pendant que la chaîne joue. */
function construction(): Construction {
    const r = globalThis as unknown as Partial<Record<string, number>>;
    return {
        bati: !!r['__f3Bati'],
        guides: document.querySelectorAll('app-epg-guide').length,
        pire: r['__f3Pire'] ?? -1,
        perdues: r['__f3Perdues'] ?? -1,
    };
}

test('@electron @aurora le Guide TV construit avant sa 1re ouverture (la 3, une mesure)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(1_700_000);
    const tours: Record<'temoin' | 'avance', Ligne[]> = {
        temoin: [],
        avance: [],
    };
    const lignes: string[] = [];
    try {
        for (let i = 0; i < PAIRES * 2; i++) {
            // Témoin puis d'avance, puis l'inverse : l'ordre ne compte pas.
            const temoin = (i % 2 === 0) === (i % 4 < 2);
            const dossier = join(dataDir, `lancement-${i}`);
            mkdirSync(dossier, { recursive: true });
            const { app, page, serveur } = await preparer(
                dossier,
                request,
                temoin
            );
            try {
                await pause(3000);
                const fait = await page.evaluate(construction);
                expect(fait).toMatchObject({ bati: !temoin, guides: 0 });
                const ligne: Ligne = {
                    'construction : la plus longue image': fait.pire,
                    'construction : images vidéo perdues': fait.perdues,
                };
                for (const fois of ['1re', '2e']) {
                    const vu = await page.evaluate(gesteDuGuide, {
                        sur: GUIDE,
                        duree: 900,
                    });
                    for (const [nom, marque] of Object.entries(MARQUES))
                        ligne[`${fois} fois : ${nom}`] =
                            vu.marques[marque] ?? -1;
                    ligne[`${fois} fois : la plus longue image`] = Math.max(
                        ...vu.images
                    );
                    await fermerLeGuide(page);
                }
                tours[temoin ? 'temoin' : 'avance'].push(ligne);
            } finally {
                await closeElectronApp(app);
                serveur.fermer();
            }
        }
        expect(tours.avance).toHaveLength(PAIRES);
    } finally {
        lignes.push(
            `LA 1RE OUVERTURE DU GUIDE TV, ${tours.temoin.length} et ${tours.avance.length} lancements (milieu, du plus petit au plus grand, en ms)`,
            'construit au clic | construit d’avance'
        );
        const dire = (l: Ligne[], quoi: string) => {
            const ms = l.map((t) => t[quoi]);
            return ms.length
                ? `${milieu(ms).toFixed(1)} (${Math.min(...ms).toFixed(1)} à ${Math.max(...ms).toFixed(1)})`
                : '-';
        };
        for (const quoi of Object.keys(tours.temoin[0] ?? {}))
            lignes.push(
                `${dire(tours.temoin, quoi).padEnd(26)} | ${dire(tours.avance, quoi).padEnd(26)} ${quoi}`
            );
        console.log(lignes.join('\n'));
        await ecrire(test.info().outputPath('guide-avance.png'), lignes);
    }
});
