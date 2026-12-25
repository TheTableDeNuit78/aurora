import type { Page } from '@playwright/test';
import {
    closeElectronApp,
    expect,
    launchElectronApp,
    test,
} from './electron-test-fixtures';
import { openAddPlaylist, openDownloads } from './workspace-bar.helpers';

/**
 * L'intro « Allumage » dans la vraie fenêtre d'Electron, celle que Hugo voit (Hugo, 17 nov. 2026 à 04:03). Les autres
 * essais la coupent (`e2e-no-intro.preload.cjs`, posé par `e2e-main-loader.cjs`) ; `IPTVNATOR_E2E_INTRO=play` la laisse
 * jouer, avec un témoin (`e2e-intro-witness.preload.cjs`) qui note son passage avant même que l'essai tienne la fenêtre.
 */

const INTRO = '[data-test-id="startup-intro"]';

const temoin = (page: Page) =>
    page.evaluate(() => {
        const lire = (cle: string) => {
            const v = sessionStorage.getItem(`aurora:e2e-intro:${cle}`);
            return v === null ? null : Number(v);
        };
        return {
            vue: lire('seen'),
            depart: lire('start'),
            tempsAuDepart: lire('time-at-start'),
            partie: lire('gone'),
            /** « Aurora », l'écran d'attente de index.html, ôté. */
            attenteOtee: lire('splash-gone'),
            // navigator.webdriver vu par le témoin avant les scripts de la page (1 = vrai).
            automatisation: lire('webdriver'),
        };
    });

/** Les frères de l'intro gardent-ils une trace d'elle (origine, will-change, animation) ? */
const restes = (page: Page): Promise<string[]> =>
    page.evaluate(() =>
        [...document.body.children]
            .filter((e) => !e.classList.contains('aurora-intro'))
            .flatMap((e) => {
                const s = (e as HTMLElement).style;
                const n = e.getAnimations().length;
                return s.transformOrigin || s.willChange || n
                    ? [
                          `${e.tagName}: ${s.transformOrigin}|${s.willChange}|${n}`,
                      ]
                    : [];
            })
    );

// L'app est prête quand sa barre l'est : sa roue y est toujours (« ⋯ », lui,
// se cache quand il n'a rien à montrer).
const roue = (page: Page) => page.locator('[data-test-id="bar-settings"]');

test('@electron @intro elle joue dans la vraie fenêtre, part de zéro, puis rend l’app telle qu’elle était', async ({
    dataDir,
}) => {
    const app = await launchElectronApp(dataDir, {
        env: { IPTVNATOR_E2E_INTRO: 'play' },
    });
    const page = app.mainWindow;
    try {
        // Le témoin tourne avant la page : sans lui, l'intro serait coupée (automatisation).
        await expect
            .poll(async () => (await temoin(page)).automatisation, {
                timeout: 15000,
            })
            .not.toBeNull();
        await expect
            .poll(async () => (await temoin(page)).partie, { timeout: 15000 })
            .not.toBeNull();
        const t = await temoin(page);
        console.log(
            `intro Electron : ${JSON.stringify({
                ...t,
                dureeMs: Math.round(Number(t.partie) - Number(t.vue)),
            })}`
        );
        expect(t.vue).not.toBeNull();
        expect(t.depart).not.toBeNull();
        // « Aurora » reste jusqu'au voile de l'intro : ôtée avant, l'Accueil encore vide se voyait entre les deux.
        expect(t.attenteOtee).not.toBeNull();
        expect(Number(t.attenteOtee)).toBeGreaterThanOrEqual(Number(t.vue));
        // D764 : l'intro repart de zéro quand elle s'allume, pas de l'instant de sa chauffe (1 640 ms).
        expect(t.tempsAuDepart).toBeLessThanOrEqual(1);
        // Bornée par son code : police 700 ms, chauffe 700 ms, puis 1,8 s + 0,78 s ; une seconde de plus pour un PC chargé.
        expect(Number(t.partie) - Number(t.vue)).toBeLessThan(
            700 + 700 + 2580 + 1000
        );
        await expect(page.locator(INTRO)).toHaveCount(0);
        expect(await restes(page)).toEqual([]);
        await openAddPlaylist(page);
        await expect(
            page.getByRole('radiogroup', { name: 'Connection method' })
        ).toBeVisible();
    } finally {
        await closeElectronApp(app);
    }
});

/**
 * Choix C60 (Hugo, 18 nov. 2026 à 12:55 : « Pour le choix C60, pour aucune touche, coupe l'intro ou quoi. Et F5 pour
 * rafraîchir la page, mais pas l'intro. » ; 12:57 : « Oui pour les clic »). Les touches passent par le processus principal
 * (`sendInputEvent`), comme une vraie touche : avant, F5 ne faisait rien l'app prête, et coupait l'intro (mesuré le 18 nov.
 * à 04:45, `notes/mesures-hooks/t5-aurora-f5.e2e.ts`).
 */
type App = Awaited<ReturnType<typeof launchElectronApp>>;
const MARQUE = 'data-e2e-avant-f5';

async function touche(app: App, keyCode: string) {
    await app.electronApp.evaluate(({ BrowserWindow }, code) => {
        const [win] = BrowserWindow.getAllWindows();
        win.webContents.sendInputEvent({ type: 'keyDown', keyCode: code });
        win.webContents.sendInputEvent({ type: 'keyUp', keyCode: code });
    }, keyCode);
}

async function clic(app: App) {
    await app.electronApp.evaluate(({ BrowserWindow }) => {
        const [win] = BrowserWindow.getAllWindows();
        const [w, h] = win.getContentSize();
        const at = { x: Math.round(w / 2), y: Math.round(h / 2) };
        win.webContents.sendInputEvent({
            type: 'mouseDown',
            ...at,
            button: 'left',
            clickCount: 1,
        });
        win.webContents.sendInputEvent({
            type: 'mouseUp',
            ...at,
            button: 'left',
            clickCount: 1,
        });
    });
}

/** Le document d'avant est-il encore là (la marque posée par l'essai) ? */
const memeDocument = (page: Page) =>
    page
        .evaluate((m) => document.documentElement.hasAttribute(m), MARQUE)
        .catch(() => false);

test('@electron @intro coupée dans les autres essais : l’interrupteur est sur « off », rien ne paraît, et F5 recharge l’écran où l’on est, sans l’intro', async ({
    dataDir,
}) => {
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await expect(roue(page)).toBeVisible({ timeout: 30000 });
        // Coupée d'abord (c'était son propre essai, du même départ).
        expect(
            await page.evaluate(() => sessionStorage.getItem('aurora:intro'))
        ).toBe('off');
        await expect(page.locator(INTRO)).toHaveCount(0);

        await openDownloads(page);
        await page.waitForURL(/\/downloads/);
        await page.evaluate(
            (m) => document.documentElement.setAttribute(m, ''),
            MARQUE
        );

        await touche(app, 'F5');

        // Un nouveau document : la page s'est rechargée…
        await expect
            .poll(() => memeDocument(page), { timeout: 15000 })
            .toBe(false);
        // …sur le même écran, l'app prête, sans intro (un rechargement n'est pas un lancement : `intro-gate.ts`).
        await expect(roue(page)).toBeVisible({ timeout: 30000 });
        await expect(page).toHaveURL(/\/downloads/);
        await expect(page.locator(INTRO)).toHaveCount(0);
    } finally {
        await closeElectronApp(app);
    }
});

test('@electron @intro ni F5, ni une touche, ni un clic ne coupent l’intro', async ({
    dataDir,
}) => {
    const app = await launchElectronApp(dataDir, {
        env: { IPTVNATOR_E2E_INTRO: 'play' },
    });
    const page = app.mainWindow;
    try {
        await expect
            .poll(async () => (await temoin(page)).depart, { timeout: 15000 })
            .not.toBeNull();
        await page.evaluate(
            (m) => document.documentElement.setAttribute(m, ''),
            MARQUE
        );
        // Les gestes arrivent pendant l'intro, sinon l'essai ne prouve rien.
        await expect(page.locator(INTRO)).toHaveCount(1);

        await touche(app, 'F5');
        await touche(app, 'Escape');
        await touche(app, 'Return');
        await clic(app);
        await touche(app, 'Space');

        await expect
            .poll(async () => (await temoin(page)).partie, { timeout: 15000 })
            .not.toBeNull();
        const t = await temoin(page);
        console.log(
            `intro, gestes pendant : ${JSON.stringify({
                ...t,
                jouee: Math.round(Number(t.partie) - Number(t.depart)),
            })}`
        );
        // Jouée jusqu'au bout : 1,8 s puis 0,78 s depuis son départ (coupée, elle partait 0,4 s après le geste).
        expect(Number(t.partie) - Number(t.depart)).toBeGreaterThanOrEqual(
            2400
        );
        // F5 n'a rien rechargé pendant elle.
        expect(await memeDocument(page)).toBe(true);
        await expect(page.locator(INTRO)).toHaveCount(0);
        expect(await restes(page)).toEqual([]);
    } finally {
        await closeElectronApp(app);
    }
});
