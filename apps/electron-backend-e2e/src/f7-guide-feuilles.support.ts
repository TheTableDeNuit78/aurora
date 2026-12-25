import type { APIRequestContext, Page } from '@playwright/test';
import { closeElectronApp, expect, test } from './electron-test-fixtures';
import {
    changer,
    gesteDuGuide,
    GUIDE,
    IDLE,
    milieu,
    pause,
    preparer,
} from './f5-mesures.support';
import { relever } from './f5-selecteurs.support';

// UNE MESURE JETABLE, jamais commitée (la 7, 25 déc. 2026) : ouvrir le Guide
// TV, le fermer, puis changer de chaîne, ses feuilles de style ajoutées et
// ôtées à chaque fois (l'app d'aujourd'hui), ou gardées. La même app, à tour
// de rôle : la page dit lesquelles sont gardées (__f7Feuilles).
const FACONS = ["aujourd'hui", 'celles du Guide', 'et celles du programme'];
const TOURS = 12;
const FAMILLES = ['devtools.timeline', 'blink.user_timing'];

function dire(titre: string, texte: string): void {
    const net = texte
        .replaceAll('%', '%25')
        .replaceAll('\r', '')
        .replaceAll('\n', '%0A');
    console.log(`\n::notice title=${titre}::${net.slice(0, 3900)}`);
}

/** Chaque feuille ajoutée ou ôtée depuis le dernier appel, par son début. */
function feuillesBougees(): string[] {
    const r = window as unknown as { __f7Bouge?: string[] };
    const nom = (e: Node) =>
        `${(e.textContent ?? '').length} ${(e.textContent ?? '').replace(/\s+/g, ' ').slice(0, 60)}`;
    if (!r.__f7Bouge) {
        const liste: string[] = [];
        r.__f7Bouge = liste;
        new MutationObserver((lots) => {
            for (const lot of lots) {
                for (const e of Array.from(lot.addedNodes))
                    if (e instanceof HTMLStyleElement) liste.push(`+ ${nom(e)}`);
                for (const e of Array.from(lot.removedNodes))
                    if (e instanceof HTMLStyleElement) liste.push(`- ${nom(e)}`);
            }
        }).observe(document.head, { childList: true });
    }
    return r.__f7Bouge.splice(0);
}

type Trace = Awaited<ReturnType<typeof relever>>;
const total = (trace: Trace, noms: RegExp) =>
    trace
        .filter(({ name }) => noms.test(name))
        .reduce((t, { dur }) => t + (dur ?? 0), 0) / 1000;

export async function comparerLesFeuilles(
    machine: number,
    dataDir: string,
    request: APIRequestContext
): Promise<void> {
    test.setTimeout(1_100_000);
    const { app, page, serveur } = await preparer(dataDir, request);
    const temps = new Map<string, number[][]>();
    const noter = (quoi: string, facon: number, ms: number) => {
        const par = temps.get(quoi) ?? FACONS.map(() => []);
        par[facon].push(ms);
        temps.set(quoi, par);
    };
    const bouge = FACONS.map(() => ({ ouvrir: '', fermer: '' }));
    const choisir = (p: Page, facon: number) =>
        p.evaluate((n) => {
            const r = globalThis as { __f7Feuilles?: (which: number) => void };
            if (!r.__f7Feuilles) throw new Error('les feuilles pas gardées');
            r.__f7Feuilles(n);
        }, facon);
    try {
        await page.waitForFunction(
            () => '__f7Feuilles' in globalThis,
            undefined,
            { timeout: 20_000 }
        );
        const cdp = await app.electronApp.context().newCDPSession(page);
        await page.evaluate(feuillesBougees);
        /** Le même bouton ouvre et ferme ; la trace, 250 ms après le clic. */
        const geste = async (quoi: string, facon: number, garder: boolean) => {
            let vu = {} as Awaited<ReturnType<typeof gesteDuGuide>>;
            const trace = await relever(cdp, FAMILLES, 250, async () => {
                vu = await page.evaluate(gesteDuGuide, {
                    sur: GUIDE,
                    duree: 500,
                });
            });
            if (!garder) return;
            const styles = total(trace, /^UpdateLayoutTree$/);
            const places = total(trace, /^Layout$/);
            noter(`${quoi} : styles`, facon, styles);
            noter(`${quoi} : styles et mises en page`, facon, styles + places);
            const premiere =
                quoi === 'ouvrir'
                    ? vu.marques["guide : 1res lignes À L'ÉCRAN"]
                    : vu.images[1];
            if (premiere !== undefined)
                noter(
                    quoi === 'ouvrir'
                        ? 'ouvrir : 1res lignes à l’écran'
                        : 'fermer : la 1re image',
                    facon,
                    premiere
                );
            noter(`${quoi} : l’image la plus longue`, facon, Math.max(...vu.images));
        };
        const tour = async (facon: number, garder: boolean) => {
            await choisir(page, facon);
            await pause(700);
            await page.evaluate(feuillesBougees);
            await geste('ouvrir', facon, garder);
            const ouvert = await page.evaluate(feuillesBougees);
            await expect(page.locator('app-epg-guide')).toHaveCount(1);
            await pause(700);
            await page.evaluate(feuillesBougees);
            await geste('fermer', facon, garder);
            const ferme = await page.evaluate(feuillesBougees);
            await expect(page.locator('app-epg-guide')).toHaveCount(0);
            bouge[facon] = { ouvrir: ouvert.join('\n'), fermer: ferme.join('\n') };
            await pause(700);
        };
        for (const facon of [0, 1, 2]) await tour(facon, false);
        for (let t = 0; t < TOURS; t++)
            for (let k = 0; k < 3; k++)
                await tour((t + k + machine) % 3, true);
        // Le Guide fermé, une chaîne en change une autre : pas plus lent.
        for (let t = 0; t < 6; t++)
            for (let k = 0; k < 3; k++) {
                const facon = (t + k + machine) % 3;
                await choisir(page, facon);
                await pause(1500);
                let vu = {} as Awaited<ReturnType<typeof changer>>;
                const trace = await relever(cdp, FAMILLES, 400, async () => {
                    vu = await page.evaluate(changer, IDLE);
                });
                noter(
                    'changer de chaîne : styles et mises en page',
                    facon,
                    total(trace, /^(UpdateLayoutTree|Layout)$/)
                );
                noter(
                    'changer de chaîne : l’image',
                    facon,
                    vu.marques["L'IMAGE EST LÀ (la mesure de l'exe)"] ?? -1
                );
            }
    } finally {
        for (const [quoi, par] of temps)
            dire(
                `FEUILLES ${machine} ${quoi}`,
                par
                    .map(
                        (l, f) =>
                            `${FACONS[f]} | ${l.length ? milieu(l).toFixed(1) : '-'} | ${l.map((x) => x.toFixed(1)).join(' ')}`
                    )
                    .join('\n')
            );
        if (machine === 1)
            bouge.forEach(({ ouvrir, fermer }, f) =>
                dire(
                    `FEUILLES bougées, ${FACONS[f]}`,
                    `OUVRIR\n${ouvrir || 'aucune'}\nFERMER\n${fermer || 'aucune'}`
                )
            );
        await closeElectronApp(app);
        serveur.fermer();
    }
}
