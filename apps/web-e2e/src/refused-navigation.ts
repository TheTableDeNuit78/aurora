import type { Browser, Page, TestInfo } from '@playwright/test';
import { execFile } from 'node:child_process';
import { connect } from 'node:net';
import { rethrowFromCaller } from './transport-retries';

/**
 * 3R-E2E-SERVER-STORAGE-62-INSTABLE-F4 (19 déc. 2026) — reprendre un `goto`
 * que le serveur local a refusé, et dire ce que le port répondait alors.
 *
 * Trois chutes en dix jours sur « net::ERR_CONNECTION_REFUSED », dans deux
 * essais, pendant que les voisins chargeaient la même page du même serveur.
 * Chromium essaie ::1, puis 127.0.0.1 où le serveur d'Angular n'écoute pas,
 * et ne rapporte que la dernière erreur : le refus de 127.0.0.1 cache ce que
 * ::1 a répondu. Il n'envoie aussi qu'un SYN sur la boucle locale
 * (`kEnableWindowsTcpLoopbackFastFail`), là où Windows en envoie trois : un
 * refus d'un instant, qu'un autre programme ne verrait pas, fait tomber
 * l'essai. Ce que ::1 répond à cet instant n'est pas connu : d'où le relevé.
 *
 * Un serveur tombé ne se cache pas : deux reprises, puis la première erreur
 * remonte telle quelle. Chaque refus laisse une annotation et une ligne.
 */
export const ATTENTES_AVANT_REPRISE: readonly number[] = [250, 1000];

const REFUS = /net::(ERR_CONNECTION_(?:REFUSED|RESET)) at (\S+)/;

/** La page d'erreur du refus d'avant s'affiche encore : elle coupe la reprise. */
const COUPEE_PAR_LA_PAGE_D_ERREUR =
    /interrupted by another navigation to "chrome-error:/;

const DELAI_D_UNE_SONDE = 2_000;

/** L'essai en cours ; rien hors d'un essai. */
export type Infos = () => TestInfo | undefined;

/**
 * Ce que `hote` répond sur `port`. Windows renvoie ici ses trois SYN : une
 * réponse de 500 ms ou plus dit que le premier a été refusé.
 */
function sonder(hote: string, port: number): Promise<string> {
    const debut = performance.now();
    return new Promise((dire) => {
        const prise = connect({ host: hote, port });
        const finir = (etat: string) => {
            prise.destroy();
            dire(
                `${hote} ${etat} (${Math.round(performance.now() - debut)} ms)`
            );
        };
        prise.setTimeout(DELAI_D_UNE_SONDE, () => finir('muet'));
        prise.once('connect', () => finir('répond'));
        prise.once('error', (erreur: NodeJS.ErrnoException) =>
            finir(erreur.code ?? erreur.message)
        );
    });
}

/**
 * Les connexions de `port` par état, et celles de toute la machine, dans une
 * sortie de `netstat -an` : une file pleine ou des ports épuisés s'y voient.
 */
export function compterLesEtats(sortie: string, port: number): string {
    const duPort = new Map<string, number>();
    let total = 0;
    let enAttente = 0;
    for (const ligne of sortie.split('\n')) {
        const [protocole, locale, distante, etat] = ligne.trim().split(/\s+/);
        if (protocole !== 'TCP' || !etat) {
            continue;
        }
        total++;
        if (etat === 'TIME_WAIT') {
            enAttente++;
        }
        if ([locale, distante].some((bout) => bout.endsWith(`:${port}`))) {
            duPort.set(etat, (duPort.get(etat) ?? 0) + 1);
        }
    }
    const etats = [...duPort].map(([etat, fois]) => `${etat} ${fois}`);
    return `port ${port} : ${etats.join(', ') || 'rien'} ; machine : ${total} connexions, dont ${enAttente} en TIME_WAIT`;
}

function etatsDuPort(port: number): Promise<string> {
    return new Promise((dire) => {
        execFile(
            'netstat',
            ['-an'],
            { timeout: 5_000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
            (erreur, sortie) =>
                dire(
                    erreur
                        ? `netstat : ${erreur.message.split('\n')[0]}`
                        : compterLesEtats(sortie, port)
                )
        );
    });
}

async function direLeRefus(
    raison: string,
    adresse: URL,
    fois: string,
    infos: Infos
): Promise<void> {
    const heure = new Date().toLocaleTimeString('fr-FR');
    const port = Number(adresse.port || 80);
    const releve = await Promise.all([
        sonder('::1', port),
        sonder('127.0.0.1', port),
        etatsDuPort(port),
    ]);
    const description = `${adresse.href} : ${raison}, essai ${fois}, à ${heure} ; ${releve.join(' ; ')}`;
    infos()?.annotations.push({ type: 'navigation-refusee', description });
    console.warn(`NAVIGATION REFUSÉE : ${description}`);
}

/** Chaque `goto` de `page` vers un serveur local se reprend après un refus. */
export function reprendreLesRefus(
    page: Page,
    infos: Infos,
    attentes = ATTENTES_AVANT_REPRISE
): void {
    const aller = page.goto.bind(page);
    page.goto = async (...demande) => {
        let premiere: unknown;
        for (let reprises = 0; ; reprises++) {
            try {
                return await aller(...demande);
            } catch (erreur) {
                const texte = String(erreur);
                const refus = REFUS.exec(texte);
                const adresse = refus && new URL(refus[2]);
                if (
                    adresse &&
                    /^(localhost|127\.0\.0\.1|\[::1\])$/.test(adresse.hostname)
                ) {
                    premiere ??= erreur;
                    await direLeRefus(
                        refus[1],
                        adresse,
                        `${reprises + 1} sur ${attentes.length + 1}`,
                        infos
                    );
                } else if (
                    premiere === undefined ||
                    !COUPEE_PAR_LA_PAGE_D_ERREUR.test(texte)
                ) {
                    rethrowFromCaller(erreur);
                }
                if (reprises >= attentes.length || page.isClosed()) {
                    rethrowFromCaller(premiere);
                }
                await new Promise((suite) =>
                    setTimeout(suite, attentes[reprises])
                );
            }
        }
    };
}

/**
 * Toutes les pages de `browser`, celles des fixtures (Playwright ouvre leur
 * contexte par le même `newContext`) comme celles qu'un essai ouvre lui-même.
 */
export function reprendreLesRefusDuNavigateur(
    browser: Browser,
    infos: Infos
): void {
    const ouvrir = browser.newContext.bind(browser);
    browser.newContext = async (options) => {
        const contexte = await ouvrir(options);
        const ouvrirUnePage = contexte.newPage.bind(contexte);
        contexte.newPage = async () => {
            const page = await ouvrirUnePage();
            reprendreLesRefus(page, infos);
            return page;
        };
        return contexte;
    };
}
