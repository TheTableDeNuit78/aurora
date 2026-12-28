import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { closeElectronApp, expect, test } from './electron-test-fixtures';
import {
    changer,
    ecrire,
    gesteDuGuide,
    GUIDE,
    IDLE,
    milieu,
    pause,
    preparer,
} from './f5-mesures.support';

// UNE MESURE JETABLE, jamais commitée (la 3, 28 déc. 2026) : ce que le Guide TV
// bâti d'avance, hors de la page, coûte au clic sur une autre chaîne ; puis sa
// 1re ouverture après ces changements, quand il a dû se redessiner au repos.
// Deux côtés à tour de rôle : jamais bâti (le témoin), bâti d'avance.
const TOURS = 6;
const CHAINES = 5;
const COTES = ['temoin', 'bati'] as const;
type Cote = (typeof COTES)[number];
const TITRES: Record<Cote, string> = {
    temoin: 'jamais bâti',
    bati: 'bâti d’avance',
};
type Ligne = Record<string, number>;

test('@electron @aurora une chaîne ouverte pendant que le Guide TV attend, bâti (la 3, une mesure)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(1_700_000);
    const zaps: Record<Cote, Ligne[]> = { temoin: [], bati: [] };
    const ouvertures: Record<Cote, Ligne[]> = { temoin: [], bati: [] };

    async function lancer(cote: Cote, dossier: string): Promise<void> {
        mkdirSync(dossier, { recursive: true });
        const { app, page, serveur } = await preparer(dossier, request, {
            temoin: cote === 'temoin',
            taille: null,
        });
        try {
            const bati = () =>
                page.evaluate(
                    () =>
                        (globalThis as { __f3Bati?: number }).__f3Bati ?? 0
                );
            await pause(3000);
            for (let i = 0; i < CHAINES; i++) {
                const avant = await bati();
                const vu = await page.evaluate(changer, IDLE);
                // Au repos, il se redessine sur elle, ou ce côté ne prouve rien.
                await pause(4000);
                const fois = (await bati()) - avant;
                expect(fois > 0).toBe(cote === 'bati');
                zaps[cote].push({
                    'le clic est traité':
                        vu.marques['page : le clic est traité'] ?? -1,
                    'la 1re image de la page après lui': vu.images[0] ?? -1,
                    'la plus longue image': Math.max(...vu.images),
                    'l’image de la chaîne':
                        vu.marques["L'IMAGE EST LÀ (la mesure de l'exe)"] ?? -1,
                    'redessiné au repos (fois)': fois,
                });
            }
            const vu = await page.evaluate(gesteDuGuide, {
                sur: GUIDE,
                duree: 900,
            });
            ouvertures[cote].push({
                "1res lignes à l'écran":
                    vu.marques["guide : 1res lignes À L'ÉCRAN"] ?? -1,
                "1res émissions à l'écran":
                    vu.marques["guide : 1res émissions À L'ÉCRAN"] ?? -1,
                'tout affiché':
                    vu.marques[
                        "guide : TOUT AFFICHÉ (l'écran ne change plus)"
                    ] ?? -1,
                'la plus longue image': Math.max(...vu.images),
            });
        } finally {
            await closeElectronApp(app);
            serveur.fermer();
        }
    }

    try {
        // Un lancement pour rien : la machine se chauffe.
        await lancer('temoin', join(dataDir, 'pour-rien'));
        zaps.temoin.length = 0;
        ouvertures.temoin.length = 0;
        for (let i = 0; i < TOURS * COTES.length; i++) {
            const tour = Math.floor(i / COTES.length);
            const cote = COTES[(i + tour) % COTES.length];
            await lancer(cote, join(dataDir, `lancement-${i}`));
        }
        expect(ouvertures.bati).toHaveLength(TOURS);
    } finally {
        const dire = (l: Ligne[], quoi: string) => {
            const ms = l.map((t) => t[quoi]);
            return ms.length
                ? `${milieu(ms).toFixed(1)} (${Math.min(...ms).toFixed(1)} à ${Math.max(...ms).toFixed(1)})`
                : '-';
        };
        const tableau = (titre: string, tours: Record<Cote, Ligne[]>) => [
            `${titre} : ${COTES.map((c) => tours[c].length).join(' et ')} fois (milieu, du plus petit au plus grand, en ms)`,
            COTES.map((c) => TITRES[c].padEnd(28)).join(' | '),
            ...Object.keys(tours.temoin[0] ?? {}).map(
                (quoi) =>
                    `${COTES.map((c) => dire(tours[c], quoi).padEnd(28)).join(' | ')} ${quoi}`
            ),
        ];
        const lignes = [
            ...tableau('UNE AUTRE CHAÎNE OUVERTE, LE GUIDE FERMÉ', zaps),
            ...tableau(
                `LA 1RE OUVERTURE DU GUIDE, ${CHAINES} CHAÎNES PLUS TARD`,
                ouvertures
            ),
        ];
        console.log(lignes.join('\n'));
        await ecrire(test.info().outputPath('guide-zap.png'), lignes);
    }
});
