import type { Page, Request, TestInfo } from '@playwright/test';

/**
 * 3R-E2E-SETTINGS-437-FOND-TRANSPARENT-INSTABLE-F4 (19 déc. 2026) — dire
 * quand une feuille de style de la page n'arrive pas. `settings.e2e.ts:437`
 * est tombé une fois, sous la charge d'un passage, sur un fond transparent :
 * les styles des composants, portés par leur code, étaient là, pas la couleur
 * que pose `styles.css`. Une page sans sa feuille passe pour un défaut de
 * l'app ; l'essai porte maintenant l'annotation, et sa sortie une ligne.
 *
 * 3O-C530-E-ROUGES-STATIQUE-16DEC-F2 (19 déc. 2026) — un script perdu se dit
 * aussi. `aurora-telephone-films.e2e.ts:880` est tombé une fois, sur l'app
 * construite, devant l'attente « Aurora » : la page était arrivée, Angular n'a
 * jamais démarré, et rien ne gardait pourquoi. Sans son script principal,
 * aucun code de l'app ne tourne : elle ne peut rien dire elle-même.
 *
 * Une requête coupée parce que la page s'en va (`net::ERR_ABORTED`) n'est pas
 * un fichier perdu ; un script en https non plus : l'app n'en charge aucun
 * (`script-src 'self'`), il vient d'une page incrustée (une bande-annonce).
 */
export function direLesFichiersPerdus(page: Page, testInfo: TestInfo): void {
    const dire = (requete: Request, raison: string) => {
        const perdu = fichierDeLApp(requete);
        if (!perdu) {
            return;
        }
        const description = `${requete.url()} : ${raison}`;
        testInfo.annotations.push({ type: perdu.type, description });
        console.warn(`${perdu.ligne} : ${description}`);
    };
    page.on('requestfailed', (requete) => {
        const raison = requete.failure()?.errorText ?? 'sans raison';
        if (raison !== 'net::ERR_ABORTED') {
            dire(requete, raison);
        }
    });
    page.on('response', (reponse) => {
        if (reponse.status() >= 400) {
            dire(reponse.request(), `code ${reponse.status()}`);
        }
    });
}

/** Comment se dit la perte de cette requête ; rien pour une autre sorte. */
function fichierDeLApp(
    requete: Request
): { type: string; ligne: string } | undefined {
    switch (requete.resourceType()) {
        case 'stylesheet':
            return {
                type: 'feuille-de-style-perdue',
                ligne: 'FEUILLE DE STYLE PERDUE',
            };
        case 'script':
            return requete.url().startsWith('https:')
                ? undefined
                : { type: 'script-perdu', ligne: 'SCRIPT PERDU' };
        default:
            return undefined;
    }
}
