import type { Page, Request, TestInfo } from '@playwright/test';

/**
 * 3R-E2E-DEMARRAGE-BLOQUE-DIRE-POURQUOI-F5 (20 déc. 2026) — un essai tombé
 * pendant que l'app est encore sur son écran de démarrage dit ce qui ne répond
 * pas. Six pages d'un passage y sont restées, l'une 100 s, pendant qu'une
 * autre charge tournait à côté ; aucune sur quinze passages joués seuls. Sa
 * deuxième étape attend deux choses : le code de l'écran, un fichier à part,
 * et les réglages, lus dans la base du navigateur. Rien ne gardait laquelle :
 * l'attente de `startup-wait.ts` ne parle qu'après 30 s, la limite même d'un
 * essai.
 *
 * Un fichier refusé se dit déjà (`lost-stylesheets.ts`) ; celui qui ne répond
 * jamais ne lève aucun événement : il reste ici, avec son âge.
 */

/** La base où `@ngx-pwa/local-storage` range les réglages de l'app. */
const BASE_DES_REGLAGES = 'ngStorage';
/** Au-delà, la base ne répond pas : elle s'ouvre en quelques ms. */
const DELAI_DE_LA_BASE = 2_000;
/** Une page figée ne répond à rien : la fin de l'essai ne l'attend pas plus. */
const DELAI_DE_LA_PAGE = 5_000;

/**
 * Suit les scripts de l'app que `page` attend encore ; la fonction rendue les
 * dit, les plus vieux d'abord. Un script en https n'est pas à elle (une
 * bande-annonce incrustée).
 */
export function suivreLesScripts(page: Page): () => string[] {
    const enRoute = new Map<Request, number>();
    page.on('request', (requete) => {
        if (
            requete.resourceType() === 'script' &&
            !requete.url().startsWith('https:')
        ) {
            enRoute.set(requete, Date.now());
        }
    });
    page.on('requestfinished', (requete) => enRoute.delete(requete));
    page.on('requestfailed', (requete) => enRoute.delete(requete));
    return () =>
        [...enRoute].map(
            ([requete, depart]) =>
                `${requete.url()} (${((Date.now() - depart) / 1000).toFixed(1)} s)`
        );
}

/**
 * Dans la page : rien quand l'app est démarrée (ou n'est pas là), sinon les
 * étapes qui tournent encore et ce que répond la base des réglages.
 */
async function lireLeDemarrage({
    base,
    delai,
}: {
    base: string;
    delai: number;
}): Promise<{ etapes: string[]; reglages: string } | null> {
    const statut = document.querySelector(
        'app-startup-status section[role="status"]'
    );
    if (!statut) {
        return null;
    }
    const etapes = [...statut.querySelectorAll('li:not(.startup-done)')].map(
        (etape) => etape.textContent?.trim() ?? ''
    );
    const reglages = await new Promise<string>((dire) => {
        setTimeout(() => dire(`sans réponse après ${delai / 1000} s`), delai);
        const demande = indexedDB.open(base);
        demande.onerror = () => dire(`refusée (${demande.error?.name})`);
        demande.onsuccess = () => {
            const ouverte = demande.result;
            const magasin = ouverte.objectStoreNames.item(0);
            if (!magasin) {
                ouverte.close();
                dire('vide');
                return;
            }
            const lecture = ouverte
                .transaction(magasin)
                .objectStore(magasin)
                .count();
            lecture.onsuccess = () => dire('lue');
            lecture.onerror = () => dire(`refusée (${lecture.error?.name})`);
            // Elle se ferme une fois la lecture finie.
            ouverte.close();
        };
    });
    return { etapes, reglages };
}

/**
 * À la fin d'un essai tombé : l'annotation « demarrage-bloque », et sa ligne
 * dans la sortie. Elle ne fait jamais tomber un essai.
 */
export async function direLeDemarrageBloque(
    page: Page,
    testInfo: TestInfo,
    scriptsEnRoute: () => string[]
): Promise<void> {
    if (testInfo.status === testInfo.expectedStatus || page.isClosed()) {
        return;
    }
    // Lus avant la page : la lire prend jusqu'à 5 s.
    const scripts = scriptsEnRoute();
    let minuterie: ReturnType<typeof setTimeout> | undefined;
    const demarrage = await Promise.race([
        page
            .evaluate(lireLeDemarrage, {
                base: BASE_DES_REGLAGES,
                delai: DELAI_DE_LA_BASE,
            })
            // Une page partie entre-temps : rien à dire d'elle.
            .catch(() => null),
        new Promise<'figee'>((dire) => {
            minuterie = setTimeout(() => dire('figee'), DELAI_DE_LA_PAGE);
        }),
    ]);
    clearTimeout(minuterie);
    if (!demarrage) {
        return;
    }
    const attendus = scripts.length
        ? `scripts sans réponse : ${scripts.join(', ')}`
        : 'aucun script attendu';
    const description =
        demarrage === 'figee'
            ? `la page ne répond plus ; ${attendus}`
            : `« ${demarrage.etapes.join(' », « ')} » tourne encore ; ${attendus} ; base des réglages ${demarrage.reglages}`;
    testInfo.annotations.push({ type: 'demarrage-bloque', description });
    console.warn(`DÉMARRAGE BLOQUÉ : ${description}`);
}
