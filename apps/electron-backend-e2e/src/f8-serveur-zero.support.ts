// THROWAWAY (window 8, 26 Dec 2026), never on master: « Démarrer le serveur », the press at once when the mouse
// arrives: does getting ready cost anything then? The same mouse gesture with and without it, in turn, in the same
// app (5-REGLAGES-DEMARRER-SERVEUR-314MS-F8).
import type { Page } from '@playwright/test';
import {
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    test,
} from './electron-test-fixtures';
import { ecrire, milieu, pause } from './f8-mesures.support';

const TOURS = 42;
/**
 * « souris seule » : le geste de souris d'aujourd'hui, sans préparation (la page n'envoie pas « prepare ») ;
 * « prepare » : le même geste, avec ; « sans souris » : le clic du code, le témoin de f8-survol-0637.
 */
const FACONS = ['souris seule', 'prepare', 'sans souris'] as const;
type Facon = (typeof FACONS)[number];
const DEMARRER = '[data-test-id="hosted-server-start"]';
const ARRETER = '[data-test-id="hosted-server-stop"]';

type Fenetre = Window & {
    f8?: { arrivee?: number; clic?: number; pret?: number };
    f8SansPreparer?: boolean;
};
interface Mesure {
    ms: number;
    survol: number;
}

async function guetter(page: Page): Promise<void> {
    await page.evaluate(
        ([demarrer, arreter]) => {
            const w = window as Fenetre;
            const sur = (event: Event) =>
                event.target instanceof Element &&
                !!event.target.closest(demarrer);
            document.addEventListener(
                'pointerover',
                (event) => {
                    if (w.f8 && sur(event)) w.f8.arrivee ??= performance.now();
                },
                true
            );
            document.addEventListener(
                'click',
                (event) => {
                    if (w.f8 && sur(event)) w.f8.clic ??= performance.now();
                },
                true
            );
            new MutationObserver(() => {
                if (w.f8?.clic && document.querySelector(arreter))
                    w.f8.pret ??= performance.now();
            }).observe(document.body, { childList: true, subtree: true });
        },
        [DEMARRER, ARRETER]
    );
}

async function mesurer(page: Page, facon: Facon): Promise<Mesure> {
    const bouton = page.locator(DEMARRER);
    await expect(bouton).toBeVisible();
    const boite = (await bouton.boundingBox())!;
    await page.evaluate((sans) => {
        const w = window as Fenetre;
        w.f8 = {};
        if (sans) w.f8SansPreparer = true;
        else delete w.f8SansPreparer;
    }, facon !== 'prepare');
    if (facon === 'sans souris')
        await bouton.evaluate((el) => (el as HTMLButtonElement).click());
    else {
        await page.mouse.move(
            boite.x + boite.width / 2,
            boite.y + boite.height / 2
        );
        await page.mouse.down();
        await page.mouse.up();
    }
    await expect(page.locator(ARRETER)).toBeVisible({ timeout: 25_000 });
    const { arrivee, clic, pret } = await page.evaluate(
        () => (window as Fenetre).f8!
    );
    // Loin des boutons, puis arrêté sans la souris : le tour suivant repart d'un serveur arrêté, que rien n'a préparé.
    await page.evaluate(() => {
        (window as Fenetre).f8SansPreparer = true;
    });
    await page.mouse.move(4, 300);
    await page
        .locator(ARRETER)
        .evaluate((el) => (el as HTMLButtonElement).click());
    await expect(bouton).toBeVisible({ timeout: 10_000 });
    await pause(400);
    return {
        ms: (pret ?? NaN) - clic!,
        survol: arrivee === undefined ? -1 : clic! - arrivee,
    };
}

const rond = (x: number) => x.toFixed(1).replace(/\.0$/, '');
const dit = (l: number[]) =>
    `${rond(milieu(l))} (${rond(Math.min(...l))} à ${rond(Math.max(...l))})`;

export async function jouer(dataDir: string): Promise<void> {
    test.setTimeout(12 * 60_000);
    const tous = new Map<Facon, Mesure[]>(FACONS.map((f) => [f, []]));
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await openSettings(page);
        await openSettingsSection(page, 'server');
        await guetter(page);
        await page.mouse.move(4, 300);
        await pause(1_500);
        for (let tour = 0; tour < TOURS; tour++)
            for (let n = 0; n < FACONS.length; n++) {
                const facon = FACONS[(tour + n) % FACONS.length];
                tous.get(facon)!.push(await mesurer(page, facon));
            }
    } finally {
        await closeElectronApp(app);
    }
    // Le premier tour prépare : il en reste un nombre impair, le milieu est un vrai tour.
    const ms = (facon: Facon) =>
        tous
            .get(facon)!
            .slice(1)
            .map((m) => m.ms);
    const seule = milieu(ms('souris seule'));
    const ecarts = ms('prepare').map((x, i) => ms('souris seule')[i] - x);
    // Le résumé d'abord : une image trop pleine perd ses dernières lignes.
    const lignes = [
        `${ms('prepare').length} tours comptés ; du clic au bouton « Arrêter », au milieu`,
        ...FACONS.map(
            (facon) =>
                `${facon} : ${dit(ms(facon))} ms ; gagné sur « souris seule » ${rond(seule - milieu(ms(facon)))}`
        ),
        `tour par tour, « prepare » gagne ${dit(ecarts)} ms`,
        `la souris arrivée avant le clic : ${dit(
            tous
                .get('prepare')!
                .slice(1)
                .map((m) => m.survol)
        )} ms avec, ${dit(
            tous
                .get('souris seule')!
                .slice(1)
                .map((m) => m.survol)
        )} sans`,
        ...FACONS.map(
            (facon) =>
                `${facon} : ${tous
                    .get(facon)!
                    .map((m) => Math.round(m.ms))
                    .join(' ')}`
        ),
    ];
    console.log(lignes.join('\n'));
    await ecrire(test.info().outputPath('zero.png'), lignes);
    for (const facon of FACONS)
        for (const m of tous.get(facon)!) expect(m.ms).toBeGreaterThan(0);
}
