// THROWAWAY (window 8, 26 Dec 2026), never on master: « Démarrer le serveur », clicked without a hover (as
// before) and after a hover of 0 to 400 ms, in the same app (5-REGLAGES-DEMARRER-SERVEUR-314MS-F8).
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

const TOURS = 11;
/** -1 : le clic seul, sans survol ni appui, comme avant ; sinon, le temps de la souris sur le bouton avant l'appui. */
const FACONS = [-1, 0, 100, 200, 400] as const;
const DEMARRER = '[data-test-id="hosted-server-start"]';
const ARRETER = '[data-test-id="hosted-server-stop"]';

interface Releve {
    arrivee?: number;
    clic?: number;
    pret?: number;
}
type Fenetre = Window & { f8?: Releve };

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

async function mesurer(
    page: Page,
    facon: number
): Promise<{ ms: number; survol: number }> {
    const bouton = page.locator(DEMARRER);
    await expect(bouton).toBeVisible();
    const boite = (await bouton.boundingBox())!;
    await page.evaluate(() => {
        (window as Fenetre).f8 = {};
    });
    if (facon < 0)
        await bouton.evaluate((el) => (el as HTMLButtonElement).click());
    else {
        await page.mouse.move(
            boite.x + boite.width / 2,
            boite.y + boite.height / 2
        );
        if (facon) await pause(facon);
        await page.mouse.down();
        await page.mouse.up();
    }
    await expect(page.locator(ARRETER)).toBeVisible({ timeout: 25_000 });
    const { arrivee, clic, pret } = await page.evaluate(
        () => (window as Fenetre).f8!
    );
    // Loin des boutons, puis arrêté sans la souris : le tour suivant repart d'un serveur arrêté, que rien n'a préparé.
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
    const lignes: string[] = [];
    const tous = new Map<number, { ms: number; survol: number }[]>();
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
                const m = await mesurer(page, facon);
                tous.set(facon, [...(tous.get(facon) ?? []), m]);
            }
        // Ce que coûte un aller-retour avec le programme principal, sans rien démarrer.
        const allers = await page.evaluate(async () => {
            const { electron } = window as unknown as {
                electron: {
                    hostedServerControl(c: string): Promise<unknown>;
                };
            };
            const temps: number[] = [];
            for (let n = 0; n < 12; n++) {
                const avant = performance.now();
                await electron.hostedServerControl('status');
                temps.push(performance.now() - avant);
            }
            return temps;
        });
        lignes.push(`un aller-retour « status » : ${dit(allers)} ms`);
    } finally {
        await closeElectronApp(app);
    }
    // Le premier tour prépare.
    const l = (facon: number) => tous.get(facon)!.slice(1);
    const sans = milieu(l(-1).map((m) => m.ms));
    for (const facon of FACONS) {
        const ms = l(facon).map((m) => m.ms);
        lignes.push(
            `${facon < 0 ? 'sans survol' : `survol de ${facon} ms (vrai : ${dit(l(facon).map((m) => m.survol))})`} : du clic au bouton « Arrêter » ${dit(ms)} ms ; gagné ${rond(sans - milieu(ms))}`,
            `   chaque tour : ${tous
                .get(facon)!
                .map((m) => rond(m.ms))
                .join(' ')}`
        );
    }
    console.log(lignes.join('\n'));
    await ecrire(test.info().outputPath('survol.png'), lignes);
    for (const facon of FACONS)
        for (const { ms } of tous.get(facon)!) expect(ms).toBeGreaterThan(0);
}
