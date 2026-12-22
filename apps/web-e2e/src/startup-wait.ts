import type { Page, TestInfo } from '@playwright/test';

/**
 * 3R-E2E-DEMARRAGE-CACHE-45-ESSAIS-F1 — après chaque navigation vers l'app
 * (`goto`, `reload`, `goBack`, `goForward`), attendre la fin de son écran de
 * démarrage. L'app cache tout tant que ses sources se chargent
 * (app-startup-status.component.ts, « Préparation de la bibliothèque ») :
 * 0,9 à 2,1 s seule, mais plus que les 5 s d'un `expect` sous la charge d'un
 * passage — 58 des 758 échecs gardés (45 essais) montraient cet écran, et la
 * même cause avait déjà été corrigée fichier par fichier depuis le 20 nov.
 * 2026 (server-settings, player-settings-panel, xtream-favorites-restore…).
 *
 * L'attente ne fait jamais tomber un essai : au-delà de 30 s, une annotation
 * « demarrage-long » et l'essai continue (ses propres `expect` disent
 * l'échec). Une app en échec de démarrage (`role="alert"`) ne s'attend pas.
 * Un essai qui doit agir PENDANT le démarrage s'en retire :
 * `sansAttenteDuDemarrage(page)`.
 */
const DELAI_DU_DEMARRAGE = 30_000;

const sansAttente = new WeakSet<Page>();

/** Les navigations de `page` ne l'attendent plus (un essai du démarrage). */
export function sansAttenteDuDemarrage(page: Page): void {
    sansAttente.add(page);
}

/**
 * Vrai quand la page n'est pas l'app (pas d'`app-root`), ou que l'app est
 * démarrée : son écran de démarrage rendu sans sa section « status » (prête,
 * ou en échec : `role="alert"`).
 */
function demarree(): boolean {
    if (!document.querySelector('app-root')) {
        return true;
    }
    const statut = document.querySelector('app-startup-status');
    return (
        statut !== null &&
        statut.querySelector('section[role="status"]') === null
    );
}

export async function attendreLeDemarrage(
    page: Page,
    testInfo: TestInfo,
    delai = DELAI_DU_DEMARRAGE
): Promise<void> {
    if (sansAttente.has(page) || page.isClosed()) {
        return;
    }
    const base = testInfo.project.use.baseURL;
    let origine: string;
    try {
        origine = new URL(page.url()).origin;
    } catch {
        return;
    }
    if (!base || origine !== new URL(base).origin) {
        return;
    }
    const fin = Date.now() + delai;
    while (Date.now() < fin) {
        try {
            await page.waitForFunction(demarree, undefined, {
                polling: 100,
                timeout: Math.max(1, fin - Date.now()),
            });
            return;
        } catch (erreur) {
            if (page.isClosed()) {
                return;
            }
            // Une redirection de l'app détruit le contexte de la page :
            // l'attente reprend sur la page neuve.
            if (
                /Execution context was destroyed|navigat/i.test(String(erreur))
            ) {
                continue;
            }
            break;
        }
    }
    testInfo.annotations.push({
        type: 'demarrage-long',
        description: `écran de démarrage encore là après ${delai / 1000} s : ${page.url()}`,
    });
}

/** Chaque navigation de `page` attend ensuite la fin du démarrage de l'app. */
export function attendreApresNavigation(page: Page, testInfo: TestInfo): void {
    for (const nom of ['goto', 'reload', 'goBack', 'goForward'] as const) {
        const naviguer = page[nom].bind(page) as (
            ...args: unknown[]
        ) => Promise<unknown>;
        (page as unknown as Record<string, unknown>)[nom] = async (
            ...args: unknown[]
        ) => {
            const reponse = await naviguer(...args);
            await attendreLeDemarrage(page, testInfo);
            return reponse;
        };
    }
}
